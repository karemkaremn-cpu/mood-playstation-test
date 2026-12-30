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
const fixedNow = Date.now();
await page.addInitScript(now => { Date.now = () => now; }, fixedNow);
page.on('pageerror', error => errors.push(error.message));

async function ready() {
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
}
async function state() {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
async function waitState(expression) {
  await page.waitForFunction(({ key, expression }) => {
    try { return Function('s', 'return (' + expression + ')')(JSON.parse(localStorage.getItem(key))); }
    catch { return false; }
  }, { key: stateKey, expression }, { timeout: 12000 });
}
async function startSession() {
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await waitState('s.sessions.length === 1');
  const session = (await state()).sessions[0];
  assert.ok(session.planned > 0, 'new session should have an original planned duration');
  return session;
}
async function ageSession(id, minutes) {
  await page.evaluate(async ({ stateKey, metaKey, dbName, id, minutes }) => {
    const data = JSON.parse(localStorage.getItem(stateKey));
    const session = data.sessions.find(item => item.id === id);
    if (!session || !session.segments?.[0]) throw new Error('Missing session to age');
    session.segments[0].from = Math.floor((Date.now() - minutes * 60000) / 60000) * 60000;
    session.segments[0].to = null;
    session.customEndAt = null;
    localStorage.setItem(stateKey, JSON.stringify(data));
    const meta = JSON.parse(localStorage.getItem(metaKey));
    const updated = { ...meta, revision: Number(meta.revision) + 1, updatedAt: Date.now() };
    localStorage.setItem(metaKey, JSON.stringify(updated));
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(updated, 'persistence');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB revision fence aborted'));
    });
    db.close();
  }, { stateKey, metaKey, dbName, id, minutes });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready();
}
async function expand(id) {
  const details = page.locator('[data-details-for="' + id + '"]');
  if (!(await details.isVisible().catch(() => false))) {
    await page.locator('[data-toggle-card="' + id + '"]').click();
  }
  await details.waitFor({ state: 'visible' });
  return details;
}
async function addPayment(details, amount) {
  await details.locator('[data-act="add-payment"]').click();
  await page.locator('#np-ok-btn').waitFor({ state: 'visible' });
  for (const digit of String(amount)) await page.locator('[data-npk="' + digit + '"]').click();
  await page.locator('#np-ok-btn').click();
  await waitState('s.sessions[0]?.payments?.some(payment => payment.amount === ' + amount + ')');
}
async function doubleTap(locator) {
  await locator.dblclick({ delay: 90 });
}
async function chooseEndPolicy(id, policy, testBack = false) {
  await doubleTap(page.locator('[data-card-tbox="' + id + ':end"]'));
  await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
  await page.locator('#ct-ok-btn').click();
  await page.getByText('تحب نحسب الجلسة لحد وقت النهاية اللي حددته، ولا نضيف الوقت الإضافي لحد دلوقتي؟').waitFor({ state: 'visible' });
  if (testBack) {
    await page.locator('#ot-policy-back-btn').click();
    await page.locator('#ct-ok-btn').waitFor({ state: 'visible' });
    assert.equal((await state()).sessions.find(s => s.id === id).customEndAt, null, 'going back must not commit the time edit');
    await page.locator('#ct-ok-btn').click();
    await page.locator('#ot-policy-stop-btn').waitFor({ state: 'visible' });
  }
  await page.locator(policy === 'stop' ? '#ot-policy-stop-btn' : '#ot-policy-include-btn').click();
  try {
    await waitState('s.sessions.find(s => String(s.id) === "' + id + '")?.overtimePolicy === "' + (policy === 'stop' ? 'stop-at-end' : 'include') + '"');
  } catch (error) {
    const snapshot = await state();
    console.log('DEBUG overtime policy state:', JSON.stringify(snapshot.sessions.find(item => item.id === id)));
    console.log('DEBUG overtime policy toast:', await page.locator('#toast-msg').textContent().catch(() => 'no toast'));
    console.log('DEBUG overtime policy body:', (await page.locator('body').innerText()).slice(-1800));
    console.log('DEBUG overtime policy page errors:', JSON.stringify(errors));
    throw error;
  }
}
async function finish(id) {
  let details = page.locator('[data-details-for="' + id + '"]');
  if (!(await details.isVisible().catch(() => false))) details = await expand(id);
  await details.locator('[data-act="open-checkout"]').click();
  await page.locator('#co-finish-btn').waitFor({ state: 'visible' });
  await page.locator('#co-finish-btn').click();
  await waitState('s.sessions.length === 0');
}
function invoiceFor(s, sessionNo) {
  const invoice = s.history.find(item => item.sessionNo === sessionNo);
  assert.ok(invoice, 'missing invoice for session ' + sessionNo);
  return invoice;
}

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await ready();

  // Legacy sessions with no manual end-time policy must retain existing overtime billing.
  const legacy = await startSession();
  await ageSession(legacy.id, 120);
  let details = await expand(legacy.id);
  await details.locator('[data-act="open-checkout"]').click();
  await page.locator('#co-finish-btn').waitFor({ state: 'visible' });
  await page.locator('#co-finish-btn').click();
  await waitState('s.sessions.length === 0 && s.history.length === 1');
  let current = await state();
  let invoice = invoiceFor(current, legacy.sessionNo);
  assert.equal(invoice.grand, 200, '120 minutes at 100 EGP/hour must retain existing 200 EGP behavior');
  assert.equal(invoice.overtimeCost, 100);
  assert.ok(invoice.overtimeMs >= 60 * 60000 && invoice.overtimeMs < 61 * 60000);
  assert.equal(invoice.totalMin, 120);
  assert.equal(invoice.overtimePolicy, 'include');
  console.log('PASS legacy session without a manual end-time choice keeps full overtime billing unchanged');

  // Explicit end-only mode: the session is 120 minutes old, but its selected 60-minute
  // end is the billing cutoff. A previously recorded overpayment must become a refund.
  const capped = await startSession();
  await ageSession(capped.id, 120);
  details = await expand(capped.id);
  await addPayment(details, 120);
  await chooseEndPolicy(capped.id, 'stop', true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready();
  await expand(capped.id);
  assert.equal(await page.locator('[data-sid="' + capped.id + '"] .ot-mid-group').count(), 0,
    'end-only policy must remove both overtime pills from the active session card');
  current = await state();
  let saved = current.sessions.find(item => item.id === capped.id);
  assert.equal(saved.overtimePolicy, 'stop-at-end', 'choice must persist across reload');
  assert.ok(saved.customEndAt);
  assert.equal(saved.planned, 60);
  await expand(capped.id);
  await finish(capped.id);
  await waitState('s.sessions.length === 0 && s.history.length === 2');
  current = await state();
  invoice = invoiceFor(current, capped.sessionNo);
  assert.equal(invoice.grand, 100, 'end-only policy must bill exactly the selected 60 minutes');
  assert.equal(invoice.playTotal, 100);
  assert.equal(invoice.overtimeCost, 0);
  assert.equal(invoice.overtimeMs, 0);
  assert.equal(invoice.overtimePolicy, 'stop-at-end');
  assert.equal(invoice.totalMin, 60, 'invoice duration must stop at the selected end time');
  assert.ok(Math.abs(invoice.endedAt - (invoice.startedAt + 60 * 60000)) < 1500, 'invoice end timestamp must match the selected end');
  assert.equal(invoice.cashReceived, 120, 'recorded payment must not be deleted or rewritten');
  assert.equal(invoice.paid, 100);
  assert.equal(invoice.refunded, 20, 'amount above the capped invoice must be a refund');
  assert.equal(invoice.remaining, 0);
  assert.equal(invoice.segments.length, 1);
  assert.ok(Math.abs(invoice.segments[0].to - invoice.endedAt) < 1500);
  console.log('PASS end-only choice caps bill, overtime, invoice duration and segment end; prior payment is preserved and excess is refunded');

  // Explicit include-overtime mode: same old session and same 60-minute selected end,
  // but the user chooses to bill through the current time.
  const include = await startSession();
  await ageSession(include.id, 120);
  details = await expand(include.id);
  await addPayment(details, 50);
  await chooseEndPolicy(include.id, 'include');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready();
  saved = (await state()).sessions.find(item => item.id === include.id);
  assert.equal(saved.overtimePolicy, 'include', 'include-overtime choice must persist across reload');
  await expand(include.id);
  await finish(include.id);
  await waitState('s.sessions.length === 0 && s.history.length === 3');
  current = await state();
  invoice = invoiceFor(current, include.sessionNo);
  assert.equal(invoice.grand, 200, 'include-overtime policy must bill the full 120 minutes');
  assert.equal(invoice.overtimeCost, 100);
  assert.ok(invoice.overtimeMs >= 60 * 60000 && invoice.overtimeMs < 61 * 60000);
  assert.equal(invoice.overtimePolicy, 'include');
  assert.equal(invoice.totalMin, 120);
  assert.equal(invoice.cashReceived, 50);
  assert.equal(invoice.refunded, 0);
  assert.equal(invoice.remaining, 150);
  console.log('PASS include-overtime choice bills through now and preserves partial payment plus remaining balance');

  assert.deepEqual(errors, [], 'overtime policy scenarios must not produce uncaught browser errors');
  console.log('PASS no uncaught browser runtime errors in overtime policy scenarios');
  console.log('All overtime policy scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
