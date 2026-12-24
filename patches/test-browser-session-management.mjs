import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const metaKey = 'mood_ps_storage_meta_v1_test';
const dbName = 'mood_ps_persistence_v1_test';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));

async function waitReady() {
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
}
async function state() {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
async function waitState(expr) {
  await page.waitForFunction(({ key, expr }) => {
    try { return Function('s', 'return (' + expr + ')')(JSON.parse(localStorage.getItem(key))); } catch { return false; }
  }, { key: stateKey, expr }, { timeout: 10000 });
}
async function startSession() {
  const before = await state();
  const existingIds = before.sessions.map(item => item.id);
  const expectedCount = before.sessions.length + 1;
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await waitState(`s.sessions.length === ${expectedCount}`);
  const sessions = (await state()).sessions;
  const created = sessions.find(item => !existingIds.includes(item.id));
  if (!created) throw new Error('Newly created session was not found in persisted state');
  return created;
}
async function expand(id) {
  await page.locator(`[data-toggle-card="${id}"]`).click();
  const details = page.locator(`[data-details-for="${id}"]`);
  await details.waitFor({ state: 'visible' });
  return details;
}
async function updatePausedTimeline(id) {
  await page.evaluate(async ({ stateKey, metaKey, dbName, id }) => {
    const data = JSON.parse(localStorage.getItem(stateKey));
    const session = data.sessions.find(x => x.id === id);
    if (!session || !session.paused || !session.segments?.length) throw new Error('Expected paused session');
    const now = Date.now();
    session.segments[0].from = now - 30 * 60000;
    session.segments[0].to = now - 15 * 60000;
    localStorage.setItem(stateKey, JSON.stringify(data));
    const meta = JSON.parse(localStorage.getItem(metaKey));
    const next = { ...meta, revision: Number(meta.revision) + 1, updatedAt: now };
    localStorage.setItem(metaKey, JSON.stringify(next));
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('meta')) req.result.createObjectStore('meta'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(next, 'persistence');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IDB metadata update aborted'));
    });
    db.close();
  }, { stateKey, metaKey, dbName, id });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady();
}

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await waitReady();

  const first = await startSession();
  const second = await startSession();
  assert.notEqual(first.unit, second.unit, 'concurrent sessions must not occupy the same place');
  assert.equal(first.device, 'PS5');
  assert.equal(second.device, 'PS5');
  console.log('PASS concurrent sessions receive distinct free places and valid default devices');

  let details = await expand(first.id);
  await details.locator('[data-act="add-payment"]').click();
  await page.locator('#np-ok-btn').waitFor({ state: 'visible' });
  await page.locator('[data-npk="1"]').click();
  await page.locator('[data-npk="0"]').click();
  await page.locator('#np-ok-btn').click();
  try {
    await waitState(`s.sessions.find(x => String(x.id) === "${first.id}")?.payments?.[0]?.amount === 10`);
  } catch (error) {
    console.log('DEBUG first session after payment keypad:', JSON.stringify((await state()).sessions.find(x => x.id === first.id)));
    console.log('DEBUG numeric modal:', await page.locator('#modal-box-2').innerText().catch(() => 'not open'));
    console.log('DEBUG toast:', await page.locator('#toast-msg').innerText().catch(() => ''));
    throw error;
  }

  await details.locator('[data-act="toggle-mode"]').dblclick();
  await waitState(`s.sessions.find(x => String(x.id) === "${first.id}")?.segments?.length === 2`);
  let current = await state();
  let moved = current.sessions.find(x => x.id === first.id);
  assert.equal(moved.segments[0].mode, 'single');
  assert.equal(moved.segments[1].mode, 'multi');
  assert.equal(moved.segments[0].rate, 100);
  assert.equal(moved.segments[1].rate, 170);
  assert.equal(moved.payments[0].amount, 10);
  console.log('PASS switching single/multi creates a new billing period and retains earlier rate + payments');

  details = page.locator(`[data-details-for="${first.id}"]`);
  await details.waitFor({ state: 'visible' });
  await details.locator('[data-act="toggle-move"]').click();
  assert.equal(await details.locator('[data-move-to="anfield"]').count(), 0, 'occupied room must not be offered as a move target');
  await details.locator('[data-move-to="p1"]').click();
  await waitState(`s.sessions.find(x => String(x.id) === "${first.id}")?.unit === 'p1'`);
  current = await state();
  moved = current.sessions.find(x => x.id === first.id);
  assert.equal(moved.device, 'PS4', 'partition must force PS4');
  assert.equal(moved.segments.length, 3);
  assert.equal(moved.segments[0].unitId, 'santiago');
  assert.equal(moved.segments[1].unitId, 'santiago');
  assert.equal(moved.segments[2].unitId, 'p1');
  assert.equal(moved.segments[2].device, 'PS4');
  assert.equal(moved.segments[2].rate, 55, 'P1 PS4 multi rate must be used for the new period');
  assert.equal(moved.payments[0].amount, 10);
  console.log('PASS moving a multi-mode session to P1 forces PS4, starts the correct new rate period, and preserves old periods');

  await page.locator('#undo-btn').click();
  await waitState(`s.sessions.find(x => String(x.id) === "${first.id}")?.unit === 'santiago'`);
  current = await state();
  moved = current.sessions.find(x => x.id === first.id);
  assert.equal(moved.segments.length, 2);
  assert.equal(moved.payments[0].amount, 10);
  console.log('PASS undo of place transfer restores original place/periods without losing payment');

  // Pause/resume must exclude the paused wall-clock gap from billable play time.
  details = await expand(second.id);
  await details.locator('[data-act="toggle-pause"]').click();
  await waitState(`s.sessions.find(x => String(x.id) === "${second.id}")?.paused === true`);
  await updatePausedTimeline(second.id);
  details = await expand(second.id);
  await details.locator('[data-act="toggle-pause"]').click();
  await waitState(`s.sessions.find(x => String(x.id) === "${second.id}")?.paused === false && s.sessions.find(x => String(x.id) === "${second.id}")?.segments?.length === 2`);
  current = await state();
  const resumed = current.sessions.find(x => x.id === second.id);
  assert.equal(resumed.paused, false);
  assert.equal(resumed.segments[0].to - resumed.segments[0].from, 15 * 60000);
  assert.ok(resumed.segments[1].from >= resumed.segments[0].to);
  console.log('PASS pause/resume excludes the simulated 15-minute paused gap and starts a fresh active segment');

  details = page.locator(`[data-details-for="${second.id}"]`);
  await details.waitFor({ state: 'visible' });
  await details.locator('[data-act="open-checkout"]').click();
  await page.locator('#co-finish-btn').waitFor({ state: 'visible' });
  const grandText = await page.locator('#modal-box-1 .checkout-grand-box b').innerText();
  const grand = Number(grandText.replace(/[^0-9٠-٩]/g, '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))));
  assert.equal(grand, 25, 'only 15 active minutes at 100 EGP/hour should be charged');
  await page.locator('#co-finish-btn').click();
  await waitState(`s.sessions.some(x => String(x.id) === "${second.id}") === false`);
  current = await state();
  const invoice = current.history.find(x => x.sessionNo === second.sessionNo);
  assert.equal(invoice.totalMin, 15);
  assert.equal(invoice.grand, 25);
  console.log('PASS checkout after resume bills active time only, excluding paused duration');

  assert.deepEqual(errors, [], 'session management scenarios should not produce uncaught errors');
  console.log('PASS no uncaught browser runtime errors in session management scenarios');
  console.log('All session management scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
