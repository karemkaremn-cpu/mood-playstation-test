import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const metaKey = 'mood_ps_storage_meta_v1_test';
const dbName = 'mood_ps_persistence_v1_test';
const browser = await chromium.launch({ headless: true });

async function startExpiredContext(initScript, alerted) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.addInitScript(initScript);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  const before = (await page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey)) || { sessions: [] };
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(({ key, count }) => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === count + 1; } catch { return false; }
  }, { key: stateKey, count: before.sessions.length }, { timeout: 10000 });
  const session = (await page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey)).sessions.at(-1);
  await page.evaluate(async ({ stateKey, metaKey, dbName, id, alerted }) => {
    const data = JSON.parse(localStorage.getItem(stateKey));
    const s = data.sessions.find(item => String(item.id) === String(id));
    const now = Date.now();
    s.planned = 1;
    s.customEndAt = null;
    s.alerted = alerted;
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
      tx.onabort = () => reject(tx.error || new Error('IDB metadata update aborted'));
    });
    db.close();
  }, { stateKey, metaKey, dbName, id: session.id, alerted });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  return { context, page, errors, session };
}

try {
  // Browser lacks both audio and vibration APIs: the visual alarm must still work safely.
  {
    const { context, page, errors } = await startExpiredContext(() => {
      Object.defineProperty(navigator, 'vibrate', { configurable: true, value: undefined });
      window.AudioContext = undefined;
      window.webkitAudioContext = undefined;
      window.__notificationCalls = 0;
      window.Notification = class { constructor() { window.__notificationCalls++; } };
    }, false);
    try {
      await page.waitForSelector('#alarm-urgent-banner', { timeout: 5000 });
      assert.equal(await page.evaluate(() => typeof navigator.vibrate), 'undefined');
      assert.equal(await page.evaluate(() => typeof window.AudioContext), 'undefined');
      assert.equal(await page.evaluate(() => window.__notificationCalls), 0);
      assert.deepEqual(errors, []);
      console.log('PASS expired-session visual banner remains available when audio/vibration APIs are absent and no OS notification is attempted');
    } finally {
      await context.close();
    }
  }

  // Audio and vibration APIs may exist but throw at runtime; the visual alarm must remain reliable.
  {
    const { context, page, errors } = await startExpiredContext(() => {
      Object.defineProperty(navigator, 'vibrate', {
        configurable: true,
        value() { throw new Error('Synthetic vibration failure'); }
      });
      window.AudioContext = class { constructor() { throw new Error('Synthetic audio failure'); } };
    }, false);
    try {
      await page.waitForSelector('#alarm-urgent-banner', { timeout: 5000 });
      assert.deepEqual(errors, [], 'API exceptions must be caught without breaking the alarm banner');
      console.log('PASS throwing audio/vibration APIs do not prevent the visual expiry alert or create uncaught errors');
    } finally {
      await context.close();
    }
  }

  // An expiry already acknowledged before browser shutdown should show a catch-up banner on foreground, without repeating sound.
  {
    const { context, page, errors } = await startExpiredContext(() => {
      window.__vibrationCalls = [];
      window.__audioStarts = 0;
      Object.defineProperty(navigator, 'vibrate', {
        configurable: true,
        value(pattern) { window.__vibrationCalls.push(pattern); return true; }
      });
      class Param { setValueAtTime() {} linearRampToValueAtTime() {} exponentialRampToValueAtTime() {} }
      class Node { constructor() { this.gain = new Param(); this.frequency = new Param(); this.threshold = new Param(); this.knee = new Param(); this.ratio = new Param(); this.attack = new Param(); this.release = new Param(); } connect() {} start() { window.__audioStarts++; } stop() {} }
      window.AudioContext = class { constructor() { this.state='running'; this.currentTime=0; this.destination={}; } createDynamicsCompressor(){return new Node();} createGain(){return new Node();} createOscillator(){return new Node();} resume(){return Promise.resolve();} };
    }, true);
    try {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForSelector('#alarm-urgent-banner', { timeout: 5000 });
      const observed = await page.evaluate(() => ({ audio: window.__audioStarts, vibration: window.__vibrationCalls }));
      assert.equal(observed.audio, 0, 'catch-up banner must not replay the already-issued alarm sound');
      assert.deepEqual(observed.vibration.filter(x => x !== 0), [], 'catch-up banner must not replay vibration');
      assert.deepEqual(errors, []);
      console.log('PASS reopening/foregrounding after an already-alerted expiry shows a visual catch-up banner without repeating sound or vibration');
    } finally {
      await context.close();
    }
  }

  console.log('All alert fallback and foreground-recovery scenarios passed.');
} finally {
  await browser.close();
}
