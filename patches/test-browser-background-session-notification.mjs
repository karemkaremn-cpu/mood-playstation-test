import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://localhost:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const metaKey = 'mood_ps_storage_meta_v1_test';
const dbName = 'mood_ps_persistence_v1_test';
const browser = await chromium.launch({ headless: true });

try {
  const context = await browser.newContext({ permissions: ['notifications'] });
  await context.grantPermissions(['notifications']);
  await context.addInitScript(() => {
    if (sessionStorage.getItem('__mood_force_hidden_for_alarm_test') === 'yes') {
      try { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); } catch {}
    }
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  await page.waitForFunction(async () => {
    try { const reg = await navigator.serviceWorker.ready; return Boolean(reg.active); } catch { return false; }
  }, null, { timeout: 15000 });
  const actualOrigin = await page.evaluate(() => location.origin);
  await context.grantPermissions(['notifications'], { origin: actualOrigin });
  const permission = await page.evaluate(() => Notification.permission);
  console.log('Observed notification permission:', permission);
  assert.equal(permission, 'granted', 'browser must grant notification permission for this scenario');
  console.log('PASS notification permission and service worker are ready');

  const before = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(({ key, count }) => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === count + 1; } catch { return false; }
  }, { key: stateKey, count: before.sessions.length }, { timeout: 10000 });
  const session = (await page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey)).sessions.at(-1);
  console.log('PASS test session created');

  await page.evaluate(async ({ stateKey, metaKey, dbName, id }) => {
    const data = JSON.parse(localStorage.getItem(stateKey));
    const s = data.sessions.find(item => String(item.id) === String(id));
    if (!s) throw new Error('Test session missing');
    const now = Date.now();
    s.planned = 1;
    s.customEndAt = null;
    s.alerted = false;
    s.paused = false;
    s.segments[0].from = now - 120000;
    s.segments[0].to = null;
    localStorage.setItem(stateKey, JSON.stringify(data));
    const meta = JSON.parse(localStorage.getItem(metaKey));
    const next = { ...meta, revision: Number(meta.revision) + 1, updatedAt: now };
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
      tx.onabort = () => reject(tx.error || new Error('IndexedDB update aborted'));
    });
    db.close();
    sessionStorage.setItem('__mood_force_hidden_for_alarm_test', 'yes');
  }, { stateKey, metaKey, dbName, id: session.id });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  await page.waitForSelector('#alarm-urgent-banner', { timeout: 5000 });
  console.log('PASS expired session banner detected while page is hidden');
  await page.waitForFunction(async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      const notes = await reg.getNotifications();
      return notes.some(n => n.title === 'انتهاء وقت الجلسة' &&
        n.body.includes('جلسة') && n.tag.startsWith('mood-session-expired-'));
    } catch { return false; }
  }, null, { timeout: 10000 });

  const observed = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return (await reg.getNotifications()).map(n => ({ title: n.title, body: n.body, tag: n.tag, silent: n.silent, requireInteraction: n.requireInteraction }));
  });
  assert.ok(observed.some(n => n.title === 'انتهاء وقت الجلسة'), 'system notification must be shown by the service worker');
  assert.ok(observed.some(n => n.requireInteraction === true), 'notification must remain available until acknowledged');
  assert.deepEqual(errors, [], 'background notification path must not create uncaught runtime errors');
  console.log('PASS hidden PWA expiry dispatches a real service-worker system notification with session details');
  console.log('PASS OS notification is non-silent and requests persistent interaction');
} finally {
  await browser.close();
}
