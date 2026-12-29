import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const browser = await chromium.launch({ headless: true });

async function pageAt(iso) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date(iso) });
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  return { context, page, errors };
}
async function state(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
async function waitState(page, predicate) {
  await page.waitForFunction(({ key, expression }) => {
    try {
      const s = JSON.parse(localStorage.getItem(key));
      return Function('s', 'return (' + expression + ')')(s);
    } catch { return false; }
  }, { key: stateKey, expression: predicate }, { timeout: 12000 });
}
async function start(page, duration = 0) {
  await page.locator('#new-session-btn').click();
  if (duration > 0) await page.locator(`[data-pick-dur="${duration}"]`).click();
  await page.locator('#confirm-start-btn').click();
  await waitState(page, 's.sessions.length === 1');
  return (await state(page)).sessions[0];
}
async function details(page, id) {
  const header = page.locator(`[data-toggle-card="${id}"]`);
  if (await page.locator(`[data-details-for="${id}"]`).count() === 0) await header.click();
  const panel = page.locator(`[data-details-for="${id}"]`);
  await panel.waitFor({ state: 'visible' });
  return panel;
}
async function addDrink(page, panel) {
  await panel.locator('[data-act="open-drink"]').click();
  await page.locator('#dm-qty-inc').click();
  await page.locator('#dm-add-to-cart-btn').click();
  await page.locator('#dm-confirm-btn').click();
  await waitState(page, 's.sessions[0].drinks.length > 0');
}

try {
  // Reproduce the reported 100 EGP/hour minute-by-minute billing path through checkout.
  {
    const { context, page, errors } = await pageAt('2026-12-29T08:00:00');
    const session = await start(page, 60);
    assert.equal(session.segments[0].rate, 100, 'reproduction requires 100 EGP/hour');
    assert.equal(session.planned, 60, 'reproduction uses a 60-minute booked session');
    const expected = new Map([
      [30,50],[31,50],[32,50],[33,55],[34,60],[35,60],[36,65],[37,65],[38,70],
      [39,70],[40,75],[41,75],[42,75],[43,75],[44,75],[45,75],[46,75],[47,75],
      [48,80],[49,85],[50,85],[51,90],[52,90],[53,95],[54,95],[55,100],
      [56,100],[57,100],[58,100],[59,100],[60,100]
    ]);
    for (let minute = 1; minute <= 60; minute++) {
      await page.clock.fastForward(60000);
      if (expected.has(minute)) {
        const shown = await page.locator(`[data-sid="${session.id}"] [data-r="live-total"]`).innerText();
        const amount = Number(shown.replace(/[^0-9.]/g, ''));
        assert.equal(amount, expected.get(minute), `minute ${minute}: visible play total must match the approved 100 EGP schedule`);
        const current = (await state(page)).sessions[0];
        assert.equal(current.planned, 60, `minute ${minute}: booked duration must not unexpectedly change`);
        assert.equal(current.customEndAt, null, `minute ${minute}: automatic pricing must not create a manual end time`);
      }
    }
    const panel = await details(page, session.id);
    await panel.locator('[data-act="open-checkout"]').click();
    await page.locator('#co-finish-btn').waitFor({ state: 'visible' });
    await page.locator('#co-finish-btn').click();
    await waitState(page, 's.sessions.length === 0 && s.history.length === 1');
    const invoice = (await state(page)).history[0];
    assert.equal(invoice.grand, 100, '60-minute invoice must close at exactly 100 EGP, never jump above the hourly cap');
    assert.equal(invoice.playTotal, 100);
    assert.equal(invoice.overtimeCost, 0);
    assert.equal(invoice.totalMin, 60);
    assert.deepEqual(errors, []);
    console.log('PASS 100 EGP/hour browser reproduction: every minute 30–60, quarter freeze/grace windows, 100 EGP final invoice, no overtime jump.');
    await context.close();
  }

  // A manually chosen end time must survive save and a full page reload as a fixed end.
  {
    const { context, page, errors } = await pageAt('2026-12-29T09:15:00');
    const session = await start(page, 0);
    await page.locator(`[data-card-tbox="${session.id}:end"]`).dblclick({ delay: 90 });
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    await page.locator('#ct-m-slot').click();
    await page.locator('[data-ctk="4"]').click();
    await page.locator('[data-ctk="5"]').click();
    const selected = await page.locator('.quick-numpad-head').innerText();
    assert.match(selected, /:45\s+AM/, 'manual picker must show the selected 10:45 AM target');
    await page.locator('#ct-ok-btn').click();
    await waitState(page, 's.sessions[0].customEndAt !== null && s.sessions[0].planned > 0');
    const saved = (await state(page)).sessions[0];
    const selectedEnd = saved.customEndAt;
    assert.equal(new Date(selectedEnd).getHours(), 10);
    assert.equal(new Date(selectedEnd).getMinutes(), 45);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true);
    const restored = (await state(page)).sessions[0];
    assert.equal(restored.customEndAt, selectedEnd, 'fixed end timestamp must persist exactly after reload');
    assert.ok(restored.planned > 0, 'saved fixed duration must not revert to open time');
    assert.equal(restored.planned, 90, '09:15 to 10:45 must remain 90 minutes');
    assert.deepEqual(errors, []);
    console.log('PASS manually selected 10:45 AM end time survives save and reload without reverting to open-ended.');
    await context.close();
  }

  // Open-ended play cannot be marked prepaid; the only permitted prepaid component is drinks.
  {
    const { context, page, errors } = await pageAt('2026-12-29T11:00:00');
    const session = await start(page, 0);
    // New-session default is 60 minutes; explicitly switch it to true open-ended mode.
    await page.locator(`[data-card-plan="${session.id}"]`).dblclick({ delay: 90 });
    await page.locator('#do-ok-btn').waitFor({ state: 'visible' });
    await page.locator('[data-dur-only="0"]').click();
    await page.locator('#do-ok-btn').click();
    await waitState(page, 's.sessions[0].planned === 0 && s.sessions[0].customEndAt === null');
    let panel = await details(page, session.id);
    await addDrink(page, panel);
    panel = await details(page, session.id);
    await panel.locator('[data-act="toggle-paid"]').click();
    try {
      await page.locator('#otp-drinks-btn').waitFor({ state: 'visible', timeout: 2500 });
    } catch (error) {
      console.log('DEBUG open-time prepaid state:', JSON.stringify(await state(page)));
      console.log('DEBUG open-time prepaid visible body:', (await page.locator('body').innerText()).slice(-5000));
      console.log('DEBUG open-time prepaid modal DOM:', await page.locator('[role="dialog"], .modal, .modal-box, [id*="modal"]').evaluateAll(nodes => nodes.map(n => ({id:n.id, cls:n.className, text:n.innerText?.slice(0,1200)}))));
      throw error;
    }
    await page.locator('#otp-no-btn').waitFor({ state: 'visible' });
    await page.locator('#otp-drinks-btn').click();
    await waitState(page, 's.sessions[0].prepaid === true && s.sessions[0].prepaidPlayAmount === 0 && s.sessions[0].prepaidPlayCoverage === 0 && s.sessions[0].prepaidDrinksAmount > 0');
    let saved = (await state(page)).sessions[0];
    assert.equal(saved.planned, 0);
    assert.equal(saved.customEndAt, null);
    assert.equal(saved.prepaidPlayAmount, 0);
    assert.equal(saved.prepaidPlayCoverage, 0);
    assert.ok(saved.prepaidDrinksAmount > 0);
    await page.clock.fastForward(15 * 60000);
    await page.waitForTimeout(100);
    saved = (await state(page)).sessions[0];
    assert.equal(saved.planned, 0, 'open play remains open after drinks-only payment');
    assert.equal(saved.prepaidPlayAmount, 0, 'no prepaid play money may be created');
    assert.ok(Number((await page.locator(`[data-sid="${session.id}"] [data-r="live-total"]`).innerText()).replace(/[^0-9.]/g, '')) > 0,
      'play charges continue to accrue from actual usage');
    assert.deepEqual(errors, []);
    console.log('PASS open-ended session asks for drinks-only payment, keeps prepaid play at zero, and continues live play billing.');
    await context.close();
  }

  console.log('All targeted pricing, manual-end, and open-time-prepaid browser regressions passed.');
} finally {
  await browser.close();
}
