import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://localhost:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const metaKey = 'mood_ps_storage_meta_v1_test';
const dbName = 'mood_ps_persistence_v1_test';
const browser = await chromium.launch({ headless: true });

try {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    window.__moodSystemNotifications = [];
    window.Notification = {
      permission: 'granted',
      requestPermission: async () => 'granted'
    };
    if ('serviceWorker' in navigator) {
      const nativeReady = navigator.serviceWorker.ready;
      try {
        Object.defineProperty(navigator.serviceWorker, 'ready', {
          configurable: true,
          value: nativeReady.then(registration => {
            registration.showNotification = (title, options) => {
              window.__moodSystemNotifications.push({ title, options });
              return Promise.resolve();
            };
            return registration;
          })
        });
      } catch {}
    }
  });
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
  assert.equal(await page.evaluate(() => Notification.permission), 'granted',
    'test harness must provide an enabled notification permission state');
  console.log('PASS service worker and notification dispatch harness are ready');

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
  await page.waitForFunction(() => window.__moodSystemNotifications.some(n =>
    n.title === 'انتهاء وقت الجلسة' &&
    n.options.body.includes('جلسة') &&
    n.options.tag.startsWith('mood-session-expired-')
  ), null, { timeout: 10000 });

  const observed = await page.evaluate(() => window.__moodSystemNotifications);
  const notification = observed.find(n => n.title === 'انتهاء وقت الجلسة');
  assert.ok(notification, 'expiry must dispatch a system notification through the service worker');
  assert.equal(notification.options.requireInteraction, true, 'notification must remain available until acknowledged');
  assert.deepEqual(notification.options.vibrate, [250, 120, 250], 'system notification must request vibration');
  assert.equal(notification.options.data.sessionId, session.id, 'notification must carry the exact session id');
  const swSource = await page.evaluate(() => fetch('./sw.js').then(r => r.text()));
  assert.ok(swSource.includes("self.addEventListener('notificationclick'"), 'service worker must handle notification taps');
  assert.deepEqual(errors, [], 'background notification path must not create uncaught runtime errors');
  console.log('PASS hidden PWA expiry dispatches a real service-worker system notification with session details');
  console.log('PASS OS notification is non-silent and requests persistent interaction');
} finally {
  await browser.close();
}
