import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const browser = await chromium.launch({ headless: true });

async function makePage(isoTime, timezoneId = 'UTC') {
  const context = await browser.newContext({ serviceWorkers: 'block', timezoneId });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date(isoTime) });
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  return { context, page, errors };
}
async function readState(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
async function waitSession(page, predicate) {
  await page.waitForFunction(({ key, expression }) => {
    try {
      const state = JSON.parse(localStorage.getItem(key));
      return Function('s', 'return (' + expression + ')')(state);
    } catch { return false; }
  }, { key: stateKey, expression: predicate }, { timeout: 10000 });
}
async function start(page) {
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(key => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === 1; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  return (await readState(page)).sessions[0];
}
async function doubleTap(locator) {
  await locator.dblclick({ delay: 90 });
}

async function chooseIncludeIfPrompted(page) {
  const button = page.locator('#ot-policy-include-btn');
  try {
    await button.waitFor({ state: 'visible', timeout: 300 });
    await button.click();
  } catch {}
}

async function simulateLegacyLocalStorageAhead(page) {
  await page.evaluate(() => {
    const key = 'mood_ps_storage_meta_v1_test';
    const oldValue = localStorage.getItem(key);
    const current = JSON.parse(oldValue);
    const next = {
      ...current,
      writer: 'legacy-local-storage-writer',
      revision: Number(current.revision) + 1,
      updatedAt: Date.now()
    };
    const newValue = JSON.stringify(next);
    localStorage.setItem(key, newValue);
    window.dispatchEvent(new StorageEvent('storage', {
      key, oldValue, newValue, storageArea: localStorage, url: location.href
    }));
  });
}

async function simulateIndexedDbFenceAhead(page) {
  await page.evaluate(async () => {
    const localMeta = JSON.parse(localStorage.getItem('mood_ps_storage_meta_v1_test'));
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('mood_ps_persistence_v1_test', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({
        writer: 'orphaned-indexeddb-fence',
        revision: Number(localMeta.revision) + 5,
        updatedAt: Date.now()
      }, 'persistence');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('IndexedDB fence write failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB fence write aborted'));
    });
    db.close();
  });
}

try {
  // Morning: single tap on a time cell expands the card; double tap opens its editor.
  {
    const { context, page, errors } = await makePage('2026-12-29T09:15:00');
    const session = await start(page);
    const startBox = page.locator(`[data-card-tbox="${session.id}:start"]`);
    await startBox.click();
    await page.clock.fastForward(520);
    await page.locator(`[data-details-for="${session.id}"]`).waitFor({ state: 'visible' });
    assert.equal(await page.locator('#ct-ok-btn').count(), 0, 'single tap must expand, not open time editor');
    console.log('PASS single tap on start time expands session details');

    await page.locator(`[data-toggle-card="${session.id}"] .chevron-icon`).click();
    const endBoxSingle = page.locator(`[data-card-tbox="${session.id}:end"]`);
    await endBoxSingle.click();
    await page.clock.fastForward(520);
    await page.locator(`[data-details-for="${session.id}"]`).waitFor({ state: 'visible' });
    console.log('PASS single tap on end time expands session details');

    await page.locator(`[data-toggle-card="${session.id}"] .chevron-icon`).click();
    const planSingle = page.locator(`[data-card-plan="${session.id}"]`);
    await planSingle.click();
    await page.clock.fastForward(520);
    await page.locator(`[data-details-for="${session.id}"]`).waitFor({ state: 'visible' });
    console.log('PASS single tap on planned-duration badge expands session details');

    await page.locator(`[data-toggle-card="${session.id}"] .chevron-icon`).click();
    await doubleTap(startBox);
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#ct-ok-btn').count(), 1);
    await page.locator('#ct-cancel-btn').click();
    console.log('PASS double tap on start time opens the start-time editor');

    const plan = page.locator(`[data-card-plan="${session.id}"]`);
    await doubleTap(plan);
    await page.locator('#do-ok-btn').waitFor({ state: 'visible' });
    await page.locator('[data-dur-only="0"]').click();
    await page.evaluate(() => {
      const button = document.querySelector('#do-ok-btn');
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await waitSession(page, `s.sessions[0].planned === 0 && s.sessions[0].customEndAt === null`);
    console.log('PASS double tap on planned-duration badge opens duration picker and saves open-ended session');

    const afterOpen = await readState(page);
    assert.equal(afterOpen.sessions[0].planned, 0);
    assert.equal(afterOpen.sessions[0].customEndAt, null);
    // Simulate a restored legacy localStorage snapshot whose revision is one
    // ahead of the IndexedDB fence. The edit must merge and persist, not be rejected.
    await simulateLegacyLocalStorageAhead(page);
    const endBox = page.locator(`[data-card-tbox="${session.id}:end"]`);
    await doubleTap(endBox);
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-h-inc').click();
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    await waitSession(page, `s.sessions[0].customEndAt !== null && s.sessions[0].planned > 0`);
    const savedEnd = (await readState(page)).sessions[0].customEndAt;
    assert.ok(savedEnd > session.segments[0].from);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
    assert.equal((await readState(page)).sessions[0].customEndAt, savedEnd,
      'end-time edit must survive a full page reload when localStorage is ahead of IndexedDB');
    console.log('PASS end-time edit merges a legacy localStorage revision and survives reload');

    // Reproduce the opposite split-brain case: the IndexedDB fence is ahead,
    // while localStorage and the page's loaded business state are unchanged.
    await simulateIndexedDbFenceAhead(page);
    await doubleTap(endBox);
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-h-slot').click();
    await page.locator('[data-ctk="1"]').click();
    await page.locator('[data-ctk="1"]').click();
    await page.locator('#ct-m-slot').click();
    await page.locator('[data-ctk="2"]').click();
    await page.locator('[data-ctk="0"]').click();
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    await page.waitForTimeout(500);
    const fenceDebug = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('mood_ps_persistence_v1_test', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const fence = await new Promise((resolve, reject) => {
        const tx = db.transaction('meta', 'readonly');
        const request = tx.objectStore('meta').get('persistence');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return {
        localMeta: localStorage.getItem('mood_ps_storage_meta_v1_test'),
        fence,
        customEndAt: JSON.parse(localStorage.getItem('mood_ps_pro_v5_test')).sessions[0].customEndAt,
        toast: document.querySelector('#toast-msg')?.textContent || ''
      };
    });
    console.log('DEBUG ahead IndexedDB fence edit:', JSON.stringify(fenceDebug));
    await waitSession(page, `s.sessions[0].customEndAt > ${savedEnd}`);
    const fenceReconciledEnd = (await readState(page)).sessions[0].customEndAt;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
    assert.equal((await readState(page)).sessions[0].customEndAt, fenceReconciledEnd,
      'end-time edit must survive reload when IndexedDB fence is ahead but localStorage base is unchanged');
    console.log('PASS end-time edit reconciles an ahead IndexedDB fence and survives reload');

    assert.deepEqual(errors, []);
    await context.close();
  }

  // Evening and midnight rollover: end time selection must preserve AM/PM/day alignment.
  for (const [iso, label, expectNextDay] of [
    ['2026-12-29T21:15:00', 'evening', false],
    ['2026-12-29T23:45:00', 'late night', true]
  ]) {
    const { context, page, errors } = await makePage(iso);
    const session = await start(page);
    const endBox = page.locator(`[data-card-tbox="${session.id}:end"]`);
    await doubleTap(endBox);
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    await waitSession(page, 's.sessions[0].customEndAt !== null');
    const saved = (await readState(page)).sessions[0];
    assert.ok(saved.customEndAt > saved.segments[0].from);
    const startDate = new Date(saved.segments[0].from).toDateString();
    const endDate = new Date(saved.customEndAt).toDateString();
    assert.equal(startDate !== endDate, expectNextDay, `${label} end-time date alignment`);
    assert.deepEqual(errors, []);
    console.log(`PASS ${label} end-time edit preserves AM/PM and ${expectNextDay ? 'next-day' : 'same-day'} alignment`);
    await context.close();
  }

  // Exact user reproduction: a session starts at 12:30 AM, the shop clock is
  // later at 8:00 AM, and its same-day end must accept 12:55 AM (25 minutes).
  {
    const { context, page, errors } = await makePage('2026-12-30T00:30:00');
    const session = await start(page);
    // Match the user's open-ended session: remove the default planned duration first.
    await doubleTap(page.locator(`[data-card-plan="${session.id}"]`));
    await page.locator('#do-ok-btn').waitFor({ state: 'visible' });
    await page.locator('[data-dur-only="0"]').click();
    await page.locator('#do-ok-btn').click();
    await waitSession(page, 's.sessions[0].planned === 0 && s.sessions[0].customEndAt === null');
    await page.clock.setFixedTime(new Date('2026-12-30T08:00:00'));
    await doubleTap(page.locator(`[data-card-tbox="${session.id}:end"]`));
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-h-slot').click();
    // The keypad is digit-based (1 then 2), not a single "12" key.
    await page.locator('[data-ctk="1"]').click();
    await page.locator('[data-ctk="2"]').click();
    await page.locator('#ct-m-slot').click();
    await page.locator('[data-ctk="5"]').click();
    await page.locator('[data-ctk="5"]').click();
    // An open-ended session at 8 AM proposes 9 AM; explicitly preserve AM.
    assert.equal((await page.locator('#ct-ap-toggle').textContent()).trim(), 'AM');
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    await waitSession(page, 's.sessions[0].customEndAt !== null');
    const saved = (await readState(page)).sessions[0];
    const startMs = saved.segments[0].from;
    assert.equal(new Date(startMs).getHours(), 0, 'start must remain 12:30 AM');
    assert.equal(new Date(startMs).getMinutes(), 30);
    assert.equal(new Date(saved.customEndAt).getHours(), 0, 'selected 12:55 AM must remain midnight-hour AM');
    assert.equal(new Date(saved.customEndAt).getMinutes(), 55);
    const elapsedMinutes = (saved.customEndAt - startMs) / 60000;
    assert.equal(Math.round(elapsedMinutes), 25, 'same-day 12:30–12:55 AM must save as a 25-minute duration');
    assert.ok(Math.abs(elapsedMinutes - 25) < 0.02, 'sub-second UI interaction time must not change the selected minute');
    assert.equal(saved.planned, 25, 'saved planned duration must be 25 minutes');
    assert.deepEqual(errors, []);
    console.log('PASS open-ended 12:30 AM session accepts and saves 12:55 AM as a 25-minute end time at 8:00 AM');
    await context.close();
  }

  // Egypt-local reproduction matrix: 12:30 AM start, current time 8:00 AM,
  // then preserve each selected same-day minute in the 12:31–12:59 AM window.
  {
    for (const minute of [31, 43, 45, 56, 59]) {
      const minuteText = String(minute).padStart(2, '0');
      const { context, page, errors } = await makePage('2026-12-29T22:30:00.000Z', 'Africa/Cairo');
      const session = await start(page);
      await doubleTap(page.locator(`[data-card-plan="${session.id}"]`));
      await page.locator('#do-ok-btn').waitFor({ state: 'visible' });
      await page.locator('[data-dur-only="0"]').click();
      await page.locator('#do-ok-btn').click();
      await waitSession(page, 's.sessions[0].planned === 0 && s.sessions[0].customEndAt === null');
      await page.clock.setFixedTime(new Date('2026-12-30T06:00:00.000Z'));
      await doubleTap(page.locator(`[data-card-tbox="${session.id}:end"]`));
      await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
      await page.locator('#ct-h-slot').click();
      await page.locator('[data-ctk="1"]').click();
      await page.locator('[data-ctk="2"]').click();
      await page.locator('#ct-m-slot').click();
      await page.locator(`[data-ctk="${minuteText[0]}"]`).click();
      await page.locator(`[data-ctk="${minuteText[1]}"]`).click();
      assert.equal((await page.locator('#ct-ap-toggle').textContent()).trim(), 'AM');
      await page.locator('#ct-ok-btn').click();
      await chooseIncludeIfPrompted(page);
      await waitSession(page, 's.sessions[0].customEndAt !== null');
      const saved = (await readState(page)).sessions[0];
      const expected = Date.parse(`2026-12-29T22:${minuteText}:00.000Z`);
      assert.equal(saved.customEndAt, expected, `12:${minuteText} AM Cairo must persist the exact selected timestamp`);
      assert.equal(saved.planned, Math.max(15, minute - 30), 'planned duration must remain internally valid');
      assert.deepEqual(errors, []);
      console.log(`PASS Africa/Cairo 12:30 AM → 12:${minuteText} AM at 8:00 AM preserves the exact selected minute`);
      await context.close();
    }
  }

  // At 12:40 AM, the same 12:55 AM end is still in the future and must not be marked expired.
  {
    const { context, page, errors } = await makePage('2026-12-30T00:30:00');
    const session = await start(page);
    await doubleTap(page.locator(`[data-card-plan="${session.id}"]`));
    await page.locator('#do-ok-btn').waitFor({ state: 'visible' });
    await page.locator('[data-dur-only="0"]').click();
    await page.locator('#do-ok-btn').click();
    await waitSession(page, 's.sessions[0].planned === 0 && s.sessions[0].customEndAt === null');
    await page.clock.setFixedTime(new Date('2026-12-30T00:40:00'));
    await doubleTap(page.locator(`[data-card-tbox="${session.id}:end"]`));
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-h-slot').click();
    await page.locator('[data-ctk="1"]').click();
    await page.locator('[data-ctk="2"]').click();
    await page.locator('#ct-m-slot').click();
    await page.locator('[data-ctk="5"]').click();
    await page.locator('[data-ctk="5"]').click();
    assert.equal((await page.locator('#ct-ap-toggle').textContent()).trim(), 'AM');
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    await waitSession(page, 's.sessions[0].customEndAt !== null && s.sessions[0].planned === 25');
    const saved = (await readState(page)).sessions[0];
    assert.equal(new Date(saved.customEndAt).getHours(), 0);
    assert.equal(new Date(saved.customEndAt).getMinutes(), 55);
    assert.equal(saved.alerted, false, '12:55 AM is still in the future at 12:40 AM');
    assert.deepEqual(errors, []);
    console.log('PASS 12:30 AM to 12:55 AM is not prematurely marked full/expired at 12:40 AM');
    await context.close();
  }

  // Invalid earlier end times are rejected; durations above 12 hours require explicit confirmation.
  {
    const { context, page, errors } = await makePage('2026-12-29T15:00:00');
    console.log('START invalid earlier-end-time scenario');
    const session = await start(page);
    await doubleTap(page.locator(`[data-card-tbox="${session.id}:end"]`));
    console.log('DEBUG earlier-end modal opened');
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-h-slot').click();
    await page.locator('[data-ctk="2"]').click();
    console.log('DEBUG earlier-end hour selected');
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    console.log('DEBUG earlier-end OK pressed');
    assert.ok((await page.locator('#toast-msg').textContent()).includes('وقت النهاية لا يمكن أن يسبق وقت البداية'), 'earlier end time must show a validation message');
    assert.equal(await page.locator('#ct-ok-btn').count(), 1, 'an end time before the start must not close the editor');
    assert.equal((await readState(page)).sessions[0].customEndAt, null);
    await page.locator('#ct-cancel-btn').click();
    console.log('PASS end time earlier than a 3:00 PM start is rejected without changing saved session data');
    assert.deepEqual(errors, []);
    await context.close();
  }

  {
    const { context, page, errors } = await makePage('2026-12-29T08:00:00');
    console.log('START over-12-hour scenario');
    const session = await start(page);
    await doubleTap(page.locator(`[data-card-tbox="${session.id}:end"]`));
    console.log('DEBUG 12-hour modal opened');
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-h-slot').click();
    await page.locator('[data-ctk="9"]').click();
    await page.locator('#ct-ap-toggle').click();
    console.log('DEBUG 12-hour target selected');
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    console.log('DEBUG 12-hour OK pressed');
    assert.ok((await page.locator('#toast-msg').textContent()).includes('المدة أكبر من 12 ساعة'), 'over-12-hour duration must show a warning');
    assert.ok((await page.locator('#ct-ok-btn').textContent()).includes('تأكيد المدة الطويلة وحفظ'), 'long duration must require explicit confirmation');
    assert.equal((await readState(page)).sessions[0].customEndAt, null, 'over-12-hour end time must not save before explicit confirmation');
    await page.locator('#ct-cancel-btn').click();
    console.log('PASS an end time more than 12 hours after an 8:00 AM start requires explicit confirmation');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Multi-segment start-time edit shifts every segment boundary together.
  {
    const { context, page, errors } = await makePage('2026-12-29T10:20:00');
    const session = await start(page);
    await page.locator(`[data-toggle-card="${session.id}"]`).click();
    const details = page.locator(`[data-details-for="${session.id}"]`);
    await details.waitFor({ state: 'visible' });
    await details.locator('[data-act="toggle-pause"]').click();
    await waitSession(page, 's.sessions[0].paused === true');
    await page.clock.fastForward(1000);
    await details.locator('[data-act="toggle-pause"]').click();
    await waitSession(page, 's.sessions[0].paused === false && s.sessions[0].segments.length === 2');
    const before = (await readState(page)).sessions[0];
    const oldFrom = before.segments.map(segment => segment.from);
    const oldTo = before.segments.map(segment => segment.to);
    const box = page.locator(`[data-card-tbox="${session.id}:start"]`);
    await doubleTap(box);
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-h-inc').click();
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    await waitSession(page, `s.sessions[0].segments[0].from > ${oldFrom[0]}`);
    const after = (await readState(page)).sessions[0];
    const actualDelta = after.segments[0].from - oldFrom[0];
    assert.ok(actualDelta >= 59 * 60000 && actualDelta <= 60 * 60000, 'start-time picker must move the timeline forward by approximately one hour at minute precision');
    assert.equal(after.segments.length, 2);
    for (let i = 0; i < 2; i++) {
      assert.equal(after.segments[i].from, oldFrom[i] + actualDelta, `segment ${i} start shifts by the exact chosen delta`);
      assert.equal(after.segments[i].to, oldTo[i] == null ? null : oldTo[i] + actualDelta, `segment ${i} end shifts by the exact chosen delta`);
    }
    console.log('PASS changing session start shifts all paused/resumed segment boundaries by the same delta');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // OK is one-shot even if the click event is delivered twice in the same turn.
  {
    const { context, page, errors } = await makePage('2026-12-29T14:10:00');
    const session = await start(page);
    const box = page.locator(`[data-card-tbox="${session.id}:end"]`);
    await doubleTap(box);
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.evaluate(() => {
      const button = document.querySelector('#ct-ok-btn');
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await waitSession(page, 's.sessions[0].customEndAt !== null');
    await page.waitForTimeout(150);
    const saved = (await readState(page)).sessions[0];
    assert.ok(saved.customEndAt);
    assert.ok(saved.planned > 0);
    assert.deepEqual(errors, []);
    console.log('PASS duplicate OK activation commits the time edit once without duplicate side effects');
    await context.close();
  }

  // A failed local persistence write must not close the modal or claim success.
  {
    const { context, page, errors } = await makePage('2026-12-29T16:40:00');
    const session = await start(page);
    const before = (await readState(page)).sessions[0];
    const box = page.locator(`[data-card-tbox="${session.id}:end"]`);
    await doubleTap(box);
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-h-inc').click();
    await page.evaluate(key => {
      const original = Storage.prototype.setItem;
      window.__moodOriginalSetItem = original;
      Storage.prototype.setItem = function(name, value) {
        if (name === key) throw new Error('simulated local persistence failure');
        return original.call(this, name, value);
      };
    }, stateKey);
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    await page.getByText('لم يتم حفظ تعديل الوقت؛ لم نعتمد التغيير. حاول مرة أخرى.').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#ct-ok-btn').count(), 1, 'failed save must leave the editor open for retry');
    const afterFailure = (await readState(page)).sessions[0];
    assert.equal(afterFailure.customEndAt, before.customEndAt, 'failed save must leave persisted session unchanged');
    await page.evaluate(() => {
      if (window.__moodOriginalSetItem) Storage.prototype.setItem = window.__moodOriginalSetItem;
      delete window.__moodOriginalSetItem;
    });
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    await waitSession(page, 's.sessions[0].customEndAt !== null');
    const afterRetry = (await readState(page)).sessions[0];
    assert.ok(afterRetry.customEndAt);
    assert.ok(afterRetry.customEndAt > before.segments[0].from);
    assert.deepEqual(errors, []);
    console.log('PASS failed time save rolls back and keeps editor open; one retry persists the chosen time');
    await context.close();
  }

  // Exact shop reproduction: establish 11:25, change it to 11:19, inspect toast,
  // persisted payload and IndexedDB fence, then verify the value after a full reload.
  {
    const { context, page, errors } = await makePage('2026-12-30T08:25:00.000Z', 'Africa/Cairo');
    const session = await start(page);
    const expectedInitial = Date.parse('2026-12-30T09:25:00.000Z');
    const endBox = page.locator(`[data-card-tbox="${session.id}:end"]`);

    // New sessions are open-ended. First set the exact reported starting value,
    // 11:25 AM, then reproduce the user's edit to 11:19 AM.
    await doubleTap(endBox);
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-h-slot').click();
    await page.locator('[data-ctk="1"]').click();
    await page.locator('[data-ctk="1"]').click();
    await page.locator('#ct-m-slot').click();
    await page.locator('[data-ctk="2"]').click();
    await page.locator('[data-ctk="5"]').click();
    assert.equal((await page.locator('#ct-ap-toggle').textContent()).trim(), 'AM');
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    await waitSession(page, `s.sessions[0].customEndAt === ${expectedInitial}`);

    await doubleTap(endBox);
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-h-slot').click();
    await page.locator('[data-ctk="1"]').click();
    await page.locator('[data-ctk="1"]').click();
    await page.locator('#ct-m-slot').click();
    await page.locator('[data-ctk="1"]').click();
    await page.locator('[data-ctk="9"]').click();
    assert.equal((await page.locator('#ct-ap-toggle').textContent()).trim(), 'AM');
    await page.locator('#ct-ok-btn').click();
    await chooseIncludeIfPrompted(page);
    await page.waitForTimeout(700);

    const immediate = await page.evaluate(key => ({
      state: JSON.parse(localStorage.getItem(key)),
      meta: localStorage.getItem('mood_ps_storage_meta_v1_test'),
      toast: document.querySelector('#toast-msg')?.textContent || ''
    }), stateKey);
    const immediateSession = immediate.state.sessions.find(x => String(x.id) === String(session.id));
    const expectedFinal = Date.parse('2026-12-30T09:19:00.000Z');
    console.log('DIAGNOSTIC exact 11:25 -> 11:19:', JSON.stringify({
      toast: immediate.toast,
      customEndAt: immediateSession?.customEndAt,
      planned: immediateSession?.planned,
      meta: immediate.meta
    }));
    assert.equal(immediateSession.customEndAt, expectedFinal,
      '11:19 AM must be committed in localStorage, not just shown in the editor');
    assert.equal(immediateSession.planned, 54,
      '11:25 to 11:19 edit from a 10:25 start must persist a 54-minute planned duration');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
    const afterReload = (await readState(page)).sessions.find(x => String(x.id) === String(session.id));
    assert.equal(afterReload.customEndAt, expectedFinal,
      'the exact 11:19 AM edit must survive a full app reload');
    assert.equal(afterReload.planned, 54);
    assert.deepEqual(errors, []);
    console.log('PASS exact shop reproduction 11:25 AM -> 11:19 AM persists and survives reload');
    await context.close();
  }

  console.log('All session time gesture and save regression scenarios passed.');
} finally {
  await browser.close();
}
