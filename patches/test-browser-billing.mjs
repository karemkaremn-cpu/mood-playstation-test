import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const metaKey = 'mood_ps_storage_meta_v1_test';
const dbName = 'mood_ps_persistence_v1_test';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));

async function waitReady() {
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
}
async function state() {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
async function waitForState(expression) {
  await page.waitForFunction(({ key, expr }) => {
    try { const value = JSON.parse(localStorage.getItem(key)); return Function('s', 'return (' + expr + ')')(value); } catch { return false; }
  }, { key: stateKey, expr: expression }, { timeout: 10000 });
}
async function startSession() {
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await waitForState('s.sessions.length === 1');
  const s = (await state()).sessions[0];
  await page.locator(`[data-toggle-card="${s.id}"]`).click();
  const details = page.locator(`[data-details-for="${s.id}"]`);
  await details.waitFor({ state: 'visible' });
  return { session: s, details };
}
async function addPayment(details, digits) {
  await details.locator('[data-act="add-payment"]').click();
  await page.locator('#np-ok-btn').waitFor({ state: 'visible' });
  for (const digit of String(digits)) await page.locator(`[data-npk="${digit}"]`).click();
  await page.locator('#np-ok-btn').click();
}
async function ageSession(sessionId, minutes) {
  await page.evaluate(async ({ stateKey, metaKey, dbName, sessionId, minutes }) => {
    const state = JSON.parse(localStorage.getItem(stateKey));
    const session = state.sessions.find(item => item.id === sessionId);
    if (!session || !session.segments?.[0]) throw new Error('Cannot age missing active session');
    session.segments[0].from = Date.now() - minutes * 60000;
    localStorage.setItem(stateKey, JSON.stringify(state));
    const current = JSON.parse(localStorage.getItem(metaKey));
    const updated = { ...current, revision: Number(current.revision) + 1, updatedAt: Date.now() };
    localStorage.setItem(metaKey, JSON.stringify(updated));
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('meta')) req.result.createObjectStore('meta'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(updated, 'persistence');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB metadata update aborted'));
    });
    db.close();
  }, { stateKey, metaKey, dbName, sessionId, minutes });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady();
  await page.locator(`[data-toggle-card="${sessionId}"]`).click();
  const details = page.locator(`[data-details-for="${sessionId}"]`);
  await details.waitFor({ state: 'visible' });
  return details;
}
async function finish(details) {
  await details.locator('[data-act="open-checkout"]').click();
  await page.locator('#co-finish-btn').waitFor({ state: 'visible' });
  await page.locator('#co-finish-btn').click();
}

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await waitReady();

  // Session 1: verify partial collection and delete/undo of a recorded payment.
  let { session: s1, details: d1 } = await startSession();
  assert.equal(s1.device, 'PS5');
  assert.equal(s1.segments[0].rate, 100);
  await addPayment(d1, '10');
  await waitForState('s.sessions[0]?.payments?.length === 1 && s.sessions[0].payments[0].amount === 10');
  await d1.locator('[data-pay-del="0"]').click();
  await waitForState('s.sessions[0]?.payments?.length === 0');
  await page.locator('#undo-btn').click();
  await waitForState('s.sessions[0]?.payments?.length === 1 && s.sessions[0].payments[0].amount === 10');
  await page.locator(`[data-toggle-card="${s1.id}"]`).click();
  d1 = page.locator(`[data-details-for="${s1.id}"]`);
  await d1.waitFor({ state: 'visible' });
  console.log('PASS recorded payment can be deleted and immediately restored by undo without duplication');

  d1 = await ageSession(s1.id, 15);
  await finish(d1);
  await waitForState('s.sessions.length === 0 && s.history.length === 1');
  let st = await state();
  const partial = st.history[0];
  assert.equal(partial.grand, 25, '100 EGP/hour for 15 minutes must total 25 EGP');
  assert.equal(partial.cashReceived, 10);
  assert.equal(partial.paid, 10);
  assert.equal(partial.remaining, 15);
  assert.equal(partial.refunded, 0);
  console.log('PASS 15-minute billing at 100 EGP/hour and partial payment ledger reconcile to 25/10/15');

  // Session 2: overpayment must become a refund, not extra revenue.
  let { session: s2, details: d2 } = await startSession();
  assert.equal(s2.sessionNo, s1.sessionNo + 1);
  await addPayment(d2, '40');
  await waitForState('s.sessions[0]?.payments?.[0]?.amount === 40');
  d2 = await ageSession(s2.id, 15);
  await finish(d2);
  await waitForState('s.sessions.length === 0 && s.history.length === 2');
  st = await state();
  const over = st.history.find(x => x.sessionNo === s2.sessionNo);
  assert.equal(over.grand, 25);
  assert.equal(over.cashReceived, 40);
  assert.equal(over.paid, 25);
  assert.equal(over.remaining, 0);
  assert.equal(over.refunded, 15);
  console.log('PASS overpayment is separated into cash received, paid revenue, and refund');

  // Session 3: drink quantity, cancellation, and final invoice totals.
  let { session: s3, details: d3 } = await startSession();
  await d3.locator('[data-act="open-drink"]').click();
  await page.locator('#dm-qty-inc').click();
  await page.locator('#dm-cancel-btn').click();
  assert.equal((await state()).sessions[0].drinks.length, 0);
  console.log('PASS cancelling an uncommitted drink selection does not alter the session');

  await d3.locator('[data-act="open-drink"]').click();
  await page.locator('#dm-qty-inc').click();
  await page.locator('#dm-add-to-cart-btn').click();
  await page.locator('#dm-confirm-btn').click();
  await waitForState('s.sessions[0]?.drinks?.length === 1 && s.sessions[0].drinks[0].qty === 2');
  await finish(d3);
  await waitForState('s.sessions.length === 0 && s.history.length === 3');
  st = await state();
  const drinkInvoice = st.history.find(x => x.sessionNo === s3.sessionNo);
  assert.equal(drinkInvoice.drinksTotal, 30);
  assert.equal(drinkInvoice.grand, 30);
  assert.equal(drinkInvoice.drinks[0].qty, 2);
  assert.equal(drinkInvoice.drinks[0].price, 15);
  assert.equal(drinkInvoice.remaining, 30);
  console.log('PASS drink quantity × saved price is carried into the invoice and remaining balance');

  // Session 4: a manual hourly-rate edit must reprice elapsed time and preserve prior payments.
  let { session: s4, details: d4 } = await startSession();
  await addPayment(d4, '10');
  await waitForState('s.sessions[0]?.payments?.[0]?.amount === 10');
  await d4.locator('[data-act="rate-inc"]').click();
  await waitForState('s.sessions[0]?.segments?.every(seg => seg.rate === 105) && s.sessions[0].payments?.[0]?.amount === 10');
  st = await state();
  assert.equal(st.sessions[0].segments[0].rate, 105);
  assert.equal(st.sessions[0].payments[0].amount, 10);
  d4 = await ageSession(s4.id, 15);
  await finish(d4);
  await waitForState('s.sessions.length === 0 && s.history.length === 4');
  st = await state();
  const repriced = st.history.find(x => x.sessionNo === s4.sessionNo);
  assert.equal(repriced.grand, 30, '105 EGP/hour for 15 minutes rounds up to 30 EGP');
  assert.equal(repriced.cashReceived, 10);
  assert.equal(repriced.remaining, 20);
  assert.equal(repriced.refunded, 0);
  console.log('PASS manual rate increase reprices the full elapsed period and preserves previous payment');

  // Session 5: prepaid play + drinks, then refund unused prepaid balance.
  let { session: s5, details: d5 } = await startSession();
  await d5.locator('[data-act="open-drink"]').click();
  await page.locator('#dm-qty-inc').click();
  await page.locator('#dm-confirm-btn').click();
  await waitForState('s.sessions[0]?.drinks?.length === 1 && s.sessions[0].drinks[0].qty === 2');
  await d5.locator('[data-act="toggle-paid"]').click();
  await page.locator('#pd-with').waitFor({ state: 'visible' });
  await page.locator('#pd-with').click();
  await waitForState('s.sessions[0]?.prepaid === true && s.sessions[0].prepaidDrinksAmount === 30');
  d5 = await ageSession(s5.id, 15);
  await finish(d5);
  await waitForState('s.sessions.length === 0 && s.history.length === 5');
  st = await state();
  const prepaidWithDrinks = st.history.find(x => x.sessionNo === s5.sessionNo);
  assert.equal(prepaidWithDrinks.grand, 55);
  assert.equal(prepaidWithDrinks.cashReceived, 130);
  assert.equal(prepaidWithDrinks.paid, 55);
  assert.equal(prepaidWithDrinks.refunded, 75);
  assert.equal(prepaidWithDrinks.remaining, 0);
  console.log('PASS prepaid play + drinks correctly records the received amount and refunds unused prepaid balance');

  // Session 6: prepaid play without selecting drinks as part of the initial payment.
  let { session: s6, details: d6 } = await startSession();
  await d6.locator('[data-act="open-drink"]').click();
  await page.locator('#dm-qty-inc').click();
  await page.locator('#dm-confirm-btn').click();
  await waitForState('s.sessions[0]?.drinks?.length === 1 && s.sessions[0].drinks[0].qty === 2');
  await d6.locator('[data-act="toggle-paid"]').click();
  await page.locator('#pd-without').waitFor({ state: 'visible' });
  await page.locator('#pd-without').click();
  await waitForState('s.sessions[0]?.prepaid === true && s.sessions[0].prepaidDrinksAmount === 0');
  d6 = await ageSession(s6.id, 15);
  await finish(d6);
  await waitForState('s.sessions.length === 0 && s.history.length === 6');
  st = await state();
  const prepaidPlayOnly = st.history.find(x => x.sessionNo === s6.sessionNo);
  assert.equal(prepaidPlayOnly.grand, 55);
  assert.equal(prepaidPlayOnly.cashReceived, 100);
  assert.equal(prepaidPlayOnly.paid, 55);
  assert.equal(prepaidPlayOnly.refunded, 45);
  assert.equal(prepaidPlayOnly.remaining, 0);
  console.log('PASS prepaid-play-only choice keeps drink cost separate and reconciles the final refund');

  // Search must find a finished invoice by its session serial.
  await page.locator('#history-search').fill(String(s2.sessionNo));
  await page.waitForTimeout(100);
  const visibleHistory = await page.locator('#history-list').innerText();
  assert.match(visibleHistory, new RegExp(String(s2.sessionNo)));
  await page.locator('#history-search').fill('');
  console.log('PASS history search finds an ended session by its serial number');

  // Daily report export must match the same three immutable history rows.
  await page.locator('#close-day-btn').click();
  await page.locator('#cd-export-btn').waitFor({ state: 'visible' });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#cd-export-btn').click();
  const download = await downloadPromise;
  const report = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(report.records.length, 6);
  assert.equal(report.summary.sessionsRev, st.history.reduce((sum, item) => sum + item.grand, 0));
  assert.equal(report.summary.grossReceived, st.history.reduce((sum, item) => sum + (item.cashReceived ?? item.paid), 0));
  assert.equal(report.summary.remaining, st.history.reduce((sum, item) => sum + item.remaining, 0));
  console.log('PASS exported daily report totals reconcile against the underlying invoices');

  assert.deepEqual(errors, [], 'billing and drink flows should not produce uncaught runtime errors');
  console.log('PASS no uncaught browser runtime errors in billing scenarios');
  console.log('All billing scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
