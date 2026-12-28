import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import './pricing-engine-v1-1.js';
const Engine = globalThis.MoodPricingEngineV11;

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const metaKey = 'mood_ps_storage_meta_v1_test';
const dbName = 'mood_ps_persistence_v1_test';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));

function expectedCumulative(rate, minute) {
  const solved = Engine.solvePrice(rate);
  assert.equal(solved.status, 'optimal_exhaustive', `V1.1 schedule must exist for ${rate}`);
  return Engine.buildMinuteTable(solved)[minute - 1][2];
}
async function ready() {
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
}
async function readState() {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
async function fenceWrite() {
  await page.evaluate(async ({ stateKey, metaKey, dbName }) => {
    const meta = JSON.parse(localStorage.getItem(metaKey));
    const updated = { ...meta, revision: Number(meta.revision) + 1, updatedAt: Date.now() };
    localStorage.setItem(metaKey, JSON.stringify(updated));
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(updated, 'persistence');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB fence update aborted'));
    });
    db.close();
  }, { stateKey, metaKey, dbName });
}
async function startAndAge(rate, minutes) {
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(key => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === 1; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  const session = (await readState()).sessions[0];
  await page.evaluate(({ stateKey, id, rate, minutes }) => {
    const state = JSON.parse(localStorage.getItem(stateKey));
    const s = state.sessions.find(x => x.id === id);
    s.segments[0].from = Date.now() - minutes * 60000 - 5000;
    s.segments[0].rate = rate;
    s.segments[0].manualRate = true;
    s.manualRateLocked = true;
    s.collectionState = {
      version: 1, lastTarget: 0, displayFloor: 0,
      lastProcessedActiveMinute: 0, totalCollected: 0,
      deferredQueue: [], pendingAtFinish: 0, closedAt: null
    };
    localStorage.setItem(stateKey, JSON.stringify(state));
  }, { stateKey, id: session.id, rate, minutes });
  await fenceWrite();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready();
  await page.waitForFunction(({ key, id, minutes }) => {
    try {
      const s = JSON.parse(localStorage.getItem(key)).sessions.find(x => x.id === id);
      return s?.collectionState?.lastProcessedActiveMinute >= minutes;
    } catch { return false; }
  }, { key: stateKey, id: session.id, minutes }, { timeout: 15000 });
  return session.id;
}
try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await ready();

  // At 140/hour the 9-minute target is 35. The 10 EGP cap leaves one 5 EGP
  // increment pending until its one-minute due boundary.
  const highId = await startAndAge(140, 9);
  let s = await readState();
  let active = s.sessions.find(x => x.id === highId);
  const highTargetAt9 = expectedCumulative(140, 9);
  const highPendingAt9 = active.collectionState.deferredQueue.reduce((n, x) => n + x.remaining, 0);
  assert.equal(active.collectionState.lastTarget, highTargetAt9);
  assert.equal(active.collectionState.totalCollected + highPendingAt9, highTargetAt9);
  assert.ok(active.collectionState.totalCollected <= 9 * 10);
  assert.ok(active.collectionState.deferredQueue.every(x => x.remaining > 0));
  console.log('PASS high-rate collection at minute 9 matches the independently generated V1.1 schedule and preserves the cap/queue ledger');

  // Reopening the same persisted timeline must not process or collect the same minute twice.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready();
  s = await readState();
  active = s.sessions.find(x => x.id === highId);
  assert.equal(active.collectionState.lastProcessedActiveMinute, 9);
  assert.equal(active.collectionState.lastTarget, highTargetAt9);
  assert.equal(active.collectionState.totalCollected + active.collectionState.deferredQueue.reduce((n, x) => n + x.remaining, 0), highTargetAt9);
  console.log('PASS repeated reload does not duplicate collection or reorder pending queue');

  // Finish while the final increment is pending. It must be frozen into the
  // invoice as deferred-at-finish, not silently counted as cash actually received.
  await page.locator(`[data-toggle-card="${highId}"]`).click();
  const details = page.locator(`[data-details-for="${highId}"]`);
  await details.waitFor({ state: 'visible' });
  await details.locator('[data-act="open-checkout"]').click();
  await page.locator('#co-finish-btn').waitFor({ state: 'visible' });
  await page.locator('#co-finish-btn').click();
  await page.waitForFunction(key => {
    try { const v = JSON.parse(localStorage.getItem(key)); return v.sessions.length === 0 && v.history.length === 1; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  s = await readState();
  const invoice = s.history.find(x => x.sessionNo === active.sessionNo);
  assert.equal(invoice.grand, highTargetAt9);
  assert.equal(invoice.deferredAtFinish, highPendingAt9);
  assert.equal(invoice.paymentsDuringPlay, 0);
  assert.equal(invoice.cashReceived, 0);
  assert.equal(invoice.remaining, highTargetAt9);
  console.log('PASS checkout freezes any pending V1.1 collection separately from real cash received and invoice balance');

  // Below 100/hour, the actual minute-by-minute collection cap must remain 5,
  // not merely return the right cap from the isolated helper.
  const lowId = await startAndAge(95, 9);
  s = await readState();
  active = s.sessions.find(x => x.id === lowId);
  const lowTargetAt9 = expectedCumulative(95, 9);
  assert.equal(active.collectionState.lastTarget, lowTargetAt9);
  assert.equal(active.collectionState.totalCollected + active.collectionState.deferredQueue.reduce((n, x) => n + x.remaining, 0), lowTargetAt9);
  assert.ok(active.collectionState.totalCollected <= 9 * 5);
  assert.ok(active.collectionState.totalCollected % 5 === 0);
  console.log('PASS sub-100 rate applies the 5 EGP cap and matches the V1.1 target on the real deferred-collection timeline');


  // V1.1 target timing is solver-selected within the approved 9/10 arrival window.
  // Compare the browser collection result with the engine's independently generated minute table.
  const thirtyId = await startAndAge(30, 10);
  s = await readState();
  active = s.sessions.find(x => x.id === thirtyId);
  const thirtyTargetAt10 = expectedCumulative(30, 10);
  assert.equal(active.collectionState.lastTarget, thirtyTargetAt10);
  assert.equal(active.collectionState.totalCollected + active.collectionState.deferredQueue.reduce((n, x) => n + x.remaining, 0), thirtyTargetAt10);
  console.log('PASS live browser collection at 30 EGP/hour matches the V1.1 minute table without hard-coded arrival timing');

  assert.deepEqual(errors, [], 'collection edge scenarios should not produce uncaught browser errors');
  console.log('PASS no uncaught browser runtime errors in collection edge scenarios');
  console.log('All collection edge scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
