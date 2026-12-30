import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const browser = await chromium.launch({ headless: true });

async function pageAt(iso) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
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
      const value = JSON.parse(localStorage.getItem(key));
      return Function('s', 'return (' + expression + ')')(value);
    } catch { return false; }
  }, { key: stateKey, expression: predicate }, { timeout: 12000 });
}
async function start(page) {
  const before = await state(page);
  const ids = before.sessions.map(s => s.id);
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').click();
  await waitState(page, 's.sessions.length === ' + (before.sessions.length + 1));
  return (await state(page)).sessions.find(s => !ids.includes(s.id));
}
async function details(page, id) {
  const header = page.locator('[data-toggle-card="' + id + '"]');
  const panel = page.locator('[data-details-for="' + id + '"]');
  if (await panel.count() === 0) await header.click();
  await panel.waitFor({ state: 'visible' });
  return panel;
}
async function amount(page, id) {
  const raw = await page.locator('[data-sid="' + id + '"] [data-r="live-total"]').innerText();
  return Number(raw.replace(/[^0-9.]/g, ''));
}

try {
  // Scenario 1: PS5 -> PS4 must reprice all elapsed minutes, not append a new-rate-only period.
  {
    const { context, page, errors } = await pageAt('2026-12-30T08:00:00');
    const session = await start(page);
    assert.equal(session.device, 'PS5');
    assert.equal(session.segments[0].rate, 100);
    const originalStart = session.segments[0].from;
    const generalRatesBefore = JSON.stringify((await state(page)).rates);
    const historyBefore = JSON.stringify((await state(page)).history || []);
    const paymentsBefore = JSON.stringify(session.payments || []);
    await page.clock.fastForward(30 * 60000);
    const before = await amount(page, session.id);
    assert.equal(before, 50, '30 minutes at 100 EGP/hour should display 50 EGP');
    await page.locator('[data-quick-dev="' + session.id + '"]').dblclick({ delay: 90 });
    await waitState(page, 's.sessions.some(x => String(x.id) === "' + session.id + '" && x.device === "PS4" && x.segments.every(g => g.rate === 70))');
    const afterSwitch = await state(page);
    const updated = afterSwitch.sessions.find(x => x.id === session.id);
    assert.equal(updated.segments.length, 1, 'device change must not leave a stale-rate historical segment');
    assert.equal(updated.segments[0].from, originalStart, 'the original elapsed-time start must remain unchanged');
    assert.equal(updated.segments[0].rate, 70);
    const after = await amount(page, session.id);
    assert.equal(after, 35, '30 elapsed minutes must be recalculated at 70 EGP/hour in the visible session total');
    assert.equal(JSON.stringify(updated.payments || []), paymentsBefore, 'existing payment ledger must remain intact');
    assert.equal(JSON.stringify(afterSwitch.rates), generalRatesBefore, 'the general category rate table must not change');
    assert.equal(JSON.stringify(afterSwitch.history || []), historyBefore, 'closed invoices/history must remain untouched');

    // Toggle back through the same rendered control and prove the visible total returns to 50.
    await page.locator('[data-quick-dev="' + session.id + '"]').dblclick({ delay: 90 });
    await waitState(page, 's.sessions.some(x => String(x.id) === "' + session.id + '" && x.device === "PS5" && x.segments.every(g => g.rate === 100))');
    const returnedState = await state(page);
    const returned = returnedState.sessions.find(x => x.id === session.id);
    assert.equal(returned.segments[0].from, originalStart, 'returning to PS5 must preserve original elapsed-time start');
    assert.equal(await amount(page, session.id), 50, 'visible session total must return to 50 EGP at 100 EGP/hour');
    assert.equal(JSON.stringify(returnedState.rates), generalRatesBefore, 'general category rate table remains unchanged after round trip');
    assert.equal(JSON.stringify(returned.payments || []), paymentsBefore, 'payments remain unchanged after round trip');
    assert.deepEqual(errors, []);
    console.log('PASS PS5→PS4: original elapsed minutes and live total are recalculated at the new hourly rate.');
    await context.close();
  }

  // Scenario 2: manual Single edit propagates to all open Single sessions, but not Multi or settings.
  {
    const { context, page, errors } = await pageAt('2026-12-30T10:00:00');
    const singleA = await start(page);
    const singleB = await start(page);
    const singleC = await start(page);
    const multi = await start(page);
    let panel = await details(page, multi.id);
    await panel.locator('[data-act="toggle-mode"]').dblclick({ delay: 90 });
    await waitState(page, 's.sessions.find(x => String(x.id) === "' + multi.id + '")?.segments?.length === 2');
    let before = await state(page);
    const ratesBefore = JSON.stringify(before.rates);
    const paymentsBefore = Object.fromEntries(before.sessions.map(s => [s.id, JSON.stringify(s.payments || [])]));
    const multiSessionBefore = before.sessions.find(s => s.id === multi.id);
    const multiRateBefore = multiSessionBefore.segments.find(x => x.mode === 'multi').rate;
    panel = await details(page, singleA.id);
    await panel.locator('[data-act="rate-inc"]').click();
    await waitState(page,
      's.sessions.filter(x => x.segments.some(g => g.mode === "single")).every(x => x.segments.filter(g => g.mode === "single").every(g => g.rate === 105))');
    const after = await state(page);
    for (const id of [singleA.id, singleB.id, singleC.id]) {
      const current = after.sessions.find(s => s.id === id);
      assert.ok(current.segments.some(seg => seg.mode === 'single' && seg.rate === 105),
        'open Single session ' + id + ' must receive the new 105 EGP/hour rate');
      assert.equal(JSON.stringify(current.payments || []), paymentsBefore[id],
        'manual repricing must preserve payment records for session ' + id);
    }
    const multiAfter = after.sessions.find(s => s.id === multi.id);
    assert.equal(multiAfter.segments.find(x => x.mode === 'multi').rate, multiRateBefore,
      'Multi pricing must remain independent from a Single category edit');
    assert.equal(JSON.stringify(after.rates), ratesBefore,
      'manual session-rate editing must not modify the saved general rate table');
    assert.deepEqual(after.history, before.history, 'closed invoices must remain untouched');
    assert.deepEqual(errors, []);
    console.log('PASS manual Single edit: all open Single sessions are repriced, Multi is isolated, settings and payments are preserved.');
    await context.close();
  }

  console.log('All targeted live hourly-rate synchronization regressions passed.');
} finally {
  await browser.close();
}
