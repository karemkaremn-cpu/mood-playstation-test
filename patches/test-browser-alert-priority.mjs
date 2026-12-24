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

async function state() { return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey); }
async function startSession() {
  const before = (await state()) || { sessions: [] };
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(({ key, count }) => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === count + 1; } catch { return false; }
  }, { key: stateKey, count: before.sessions.length }, { timeout: 10000 });
  const after = await state();
  return after.sessions.find(s => !before.sessions.some(old => String(old.id) === String(s.id)));
}
async function setBothExpired(firstId, secondId) {
  await page.evaluate(async ({ stateKey, metaKey, dbName, firstId, secondId }) => {
    const data = JSON.parse(localStorage.getItem(stateKey));
    const now = Date.now();
    const first = data.sessions.find(s => String(s.id) === String(firstId));
    const second = data.sessions.find(s => String(s.id) === String(secondId));
    for (const s of [first, second]) {
      if (!s) throw new Error('Expected both sessions in persisted state');
      s.planned = 1;
      s.customEndAt = null;
      s.alerted = false;
      s.paused = false;
      s.segments[0].to = null;
    }
    first.segments[0].from = now - 180000;
    second.segments[0].from = now - 120000;
    localStorage.setItem(stateKey, JSON.stringify(data));
    const oldMeta = JSON.parse(localStorage.getItem(metaKey));
    const next = { ...oldMeta, revision: Number(oldMeta.revision) + 1, updatedAt: now };
    localStorage.setItem(metaKey, JSON.stringify(next));
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(next, 'persistence');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB fence update aborted'));
    });
    db.close();
  }, { stateKey, metaKey, dbName, firstId, secondId });
}
async function finishSession(session) {
  const details = page.locator(`[data-details-for="${session.id}"]`);
  if (!(await details.isVisible())) {
    await page.locator(`[data-toggle-card="${session.id}"]`).click();
    await details.waitFor({ state: 'visible' });
  }
  await details.locator('[data-act="open-checkout"]').click();
  await page.locator('#co-finish-btn').waitFor({ state: 'visible' });
  await page.locator('#co-finish-btn').click();
  await page.waitForFunction(({ key, id }) => {
    try { return !JSON.parse(localStorage.getItem(key)).sessions.some(s => String(s.id) === String(id)); } catch { return false; }
  }, { key: stateKey, id: session.id }, { timeout: 10000 });
}

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  const first = await startSession();
  const second = await startSession();
  assert.notEqual(first.unit, second.unit);
  await setBothExpired(first.id, second.id);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  await page.waitForSelector('#alarm-urgent-banner', { timeout: 5000 });
  const firstLabel = first.unit === 'santiago' ? 'Santiago' : first.unit;
  const secondLabel = second.unit === 'anfield' ? 'Anfield' : second.unit;
  let banner = await page.locator('#alarm-urgent-banner').innerText();
  assert.ok(banner.includes(firstLabel), 'oldest expired session must be alerted first');
  let saved = await state();
  const savedFirst = saved.sessions.find(s => String(s.id) === String(first.id));
  const savedSecond = saved.sessions.find(s => String(s.id) === String(second.id));
  assert.equal(savedFirst.alerted, true);
  assert.equal(savedSecond.alerted, false, 'later expired session must remain pending until the oldest is handled');
  console.log('PASS simultaneous expiries alert the oldest session first and leave later sessions pending');

  await finishSession(first);
  await page.waitForFunction(() => {
    const banner = document.getElementById('alarm-urgent-banner');
    return banner && banner.textContent.includes('Anfield');
  }, null, { timeout: 5000 });
  banner = await page.locator('#alarm-urgent-banner').innerText();
  assert.ok(banner.includes(secondLabel), 'next-oldest expired session must alert after the first is finished');
  saved = await state();
  assert.equal(saved.sessions.find(s => String(s.id) === String(second.id)).alerted, true);
  assert.deepEqual(errors, []);
  console.log('PASS next expired session is alerted after the older session is finished');
  console.log('All alert-priority scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
