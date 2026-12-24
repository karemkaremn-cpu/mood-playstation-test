import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));

const waitReady = async () => page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
const readState = async () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
const waitSaved = async predicate => page.waitForFunction(({ key, source }) => {
  try { return source(JSON.parse(localStorage.getItem(key))); } catch { return false; }
}, { key: stateKey, source: predicate }, { timeout: 10000 });
const add = (a, b) => {
  const d = new Date(a + 'T12:00:00');
  d.setDate(d.getDate() + b);
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
};

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await waitReady();
  const initial = await readState();
  const originalDate = initial.workDate;
  const initialSeq = initial.nextSessionNumber;

  // Opening and cancelling a draft must not create a persisted session or consume a serial.
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#cancel-draft-btn').click();
  await page.waitForTimeout(150);
  let state = await readState();
  assert.equal(state.sessions.length, 0);
  assert.equal(state.nextSessionNumber, initialSeq);
  console.log('PASS cancelled start draft creates no session and consumes no serial');

  // Start one real UI session; a rapid repeated click must not duplicate it.
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').evaluate(el => { el.click(); el.click(); });
  await page.waitForFunction(key => {
    try { const s = JSON.parse(localStorage.getItem(key)); return s.sessions.length === 1; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  state = await readState();
  assert.equal(state.sessions.length, 1);
  assert.equal(state.sessions[0].sessionNo, initialSeq);
  const sessionId = state.sessions[0].id;
  assert.ok(state.sessions[0].segments?.length);
  console.log('PASS rapid duplicate start action creates exactly one active session');

  // Closing a workday with an active session must be blocked and must not mutate the date.
  await page.locator('#close-day-btn').click();
  await page.locator('#cd-archive-btn').click();
  await page.locator('#cd-confirm-area').getByText(/لا يمكن إغلاق اليوم الآن/).waitFor({ state: 'visible' });
  assert.equal(await page.locator('#cd-confirm-go').count(), 0);
  assert.equal((await readState()).workDate, originalDate);
  await page.locator('#modal-backdrop-1').click({ position: { x: 8, y: 8 } }).catch(() => {});
  console.log('PASS close-day is blocked while an active session exists');

  // Open the active session, enter checkout, then cancel: no invoice or session deletion.
  await page.locator(`[data-toggle-card="${sessionId}"]`).click();
  const details = page.locator(`[data-details-for="${sessionId}"]`);
  await details.waitFor({ state: 'visible' });
  await details.locator('[data-act="open-checkout"]').click();
  await page.locator('#co-finish-btn').waitFor({ state: 'visible' });
  await page.locator('#co-cancel-btn').click();
  state = await readState();
  assert.equal(state.sessions.length, 1);
  assert.equal(state.history.length, 0);
  console.log('PASS cancelling checkout leaves the active session and history unchanged');

  // Finish once; the idempotency guard must prevent duplicate history rows.
  await details.locator('[data-act="open-checkout"]').click();
  await page.locator('#co-finish-btn').waitFor({ state: 'visible' });
  await page.locator('#co-finish-btn').evaluate(el => { el.click(); el.click(); });
  await page.waitForFunction(key => {
    try { const s = JSON.parse(localStorage.getItem(key)); return s.sessions.length === 0 && s.history.length === 1; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  state = await readState();
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].sessionNo, initialSeq);
  assert.equal(state.history[0].workDate, originalDate);
  assert.equal(state.sessions.length, 0);
  console.log('PASS repeated checkout confirmation produces one invoice and removes the active session once');

  // Refresh/reopen must preserve the ended invoice.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady();
  state = await readState();
  assert.equal(state.history.length, 1);
  assert.equal(state.history[0].sessionNo, initialSeq);
  assert.equal(state.workDate, originalDate);
  console.log('PASS ended session and invoice survive full page reload');

  // Close day, verify immutable daily snapshot, then undo before any next-day activity.
  await page.locator('#close-day-btn').click();
  await page.locator('#cd-archive-btn').click();
  await page.locator('#cd-confirm-go').click();
  await page.waitForFunction(key => {
    try { const s = JSON.parse(localStorage.getItem(key)); return s.dailyClosures.length === 1 && s.workDate !== s.dailyClosures[0].workDate; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  state = await readState();
  const closure = state.dailyClosures.find(x => x.workDate === originalDate);
  assert.ok(closure);
  assert.equal(closure.summary.invoices, 1);
  assert.equal(closure.summary.sessionsRev, state.history[0].grand);
  assert.equal(closure.summary.grossReceived, state.history[0].cashReceived ?? state.history[0].paid);
  const nextDate = add(originalDate, 1);
  assert.equal(state.workDate, nextDate);
  console.log('PASS close-day stores a dated snapshot and advances workDate exactly one calendar day');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady();
  state = await readState();
  assert.equal(state.workDate, nextDate);
  assert.equal(state.dailyClosures.length, 1);
  assert.equal(state.dailyClosures[0].summary.invoices, 1);
  console.log('PASS closed-day snapshot survives reload without recalculation or duplication');

  await page.locator('#undo-btn').click();
  await page.waitForFunction(key => {
    try { const s = JSON.parse(localStorage.getItem(key)); return s.workDate === s.history[0].workDate && s.dailyClosures.length === 0; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  state = await readState();
  assert.equal(state.workDate, originalDate);
  assert.equal(state.dailyClosures.length, 0);
  console.log('PASS undo immediately after close-day restores workDate and removes only that closure');

  // A new-day activity must fence the close-day undo.
  await page.locator('#close-day-btn').click();
  await page.locator('#cd-archive-btn').click();
  await page.locator('#cd-confirm-go').click();
  await page.waitForFunction(key => {
    try { const s = JSON.parse(localStorage.getItem(key)); return s.dailyClosures.length === 1 && s.workDate !== s.dailyClosures[0].workDate; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  const protectedDate = (await readState()).workDate;
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(key => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === 1; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  await page.locator('#undo-btn').click();
  await page.waitForTimeout(250);
  state = await readState();
  assert.equal(state.workDate, protectedDate);
  assert.equal(state.dailyClosures.length, 1);
  assert.equal(state.sessions.length, 0); // Undo reverses the latest action (session start), not the earlier day close.
  console.log('PASS undo after next-day activity reverses only that latest action; the new workDate and prior closure remain intact');

  assert.deepEqual(errors, [], 'no uncaught runtime errors during operating-flow scenarios');
  console.log('PASS no uncaught browser runtime errors in operating-flow scenarios');
  console.log('All operating-flow scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
