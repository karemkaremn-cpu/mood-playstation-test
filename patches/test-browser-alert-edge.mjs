import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const metaKey = 'mood_ps_storage_meta_v1_test';
const dbName = 'mood_ps_persistence_v1_test';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
await context.addInitScript(() => {
  window.__vibrationCalls = [];
  window.__audioCreated = 0;
  window.__audioStopped = 0;
  Object.defineProperty(navigator, 'vibrate', {
    configurable: true,
    value(pattern) { window.__vibrationCalls.push(pattern); return true; }
  });
  class FakeParam {
    setValueAtTime() {}
    linearRampToValueAtTime() {}
    exponentialRampToValueAtTime() {}
  }
  class FakeNode {
    constructor() { this.gain = new FakeParam(); this.frequency = new FakeParam(); this.threshold = new FakeParam(); this.knee = new FakeParam(); this.ratio = new FakeParam(); this.attack = new FakeParam(); this.release = new FakeParam(); this.type = 'sine'; this.onended = null; }
    connect() {}
    start() { window.__audioCreated++; }
    stop() { window.__audioStopped++; }
  }
  window.AudioContext = class {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    createDynamicsCompressor() { return new FakeNode(); }
    createGain() { return new FakeNode(); }
    createOscillator() { return new FakeNode(); }
    resume() { return Promise.resolve(); }
  };
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));

async function waitReady() {
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
}
async function state() {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
async function startSession() {
  const before = await state();
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(({ key, count }) => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === count; } catch { return false; }
  }, { key: stateKey, count: before.sessions.length + 1 }, { timeout: 10000 });
  return (await state()).sessions.at(-1);
}
async function finishSession(sessionId) {
  let details = page.locator(`[data-details-for="${sessionId}"]`);
  if (!(await details.isVisible())) {
    await page.locator(`[data-toggle-card="${sessionId}"]`).click();
    await details.waitFor({ state: 'visible' });
  }
  await details.locator('[data-act="open-checkout"]').click();
  await page.locator('#co-finish-btn').waitFor({ state: 'visible' });
  await page.locator('#co-finish-btn').click();
  await page.waitForFunction(({ key, id }) => {
    try { return !JSON.parse(localStorage.getItem(key)).sessions.some(s => String(s.id) === String(id)); } catch { return false; }
  }, { key: stateKey, id: sessionId }, { timeout: 10000 });
}
async function expireSession(sessionId) {
  await page.evaluate(async ({ stateKey, metaKey, dbName, sessionId }) => {
    const data = JSON.parse(localStorage.getItem(stateKey));
    const session = data.sessions.find(item => String(item.id) === String(sessionId));
    if (!session) throw new Error('Session not found for expiry simulation');
    const now = Date.now();
    session.planned = 1;
    session.customEndAt = null;
    session.alerted = false;
    session.paused = false;
    session.segments[0].from = now - 120000;
    session.segments[0].to = null;
    localStorage.setItem(stateKey, JSON.stringify(data));
    const meta = JSON.parse(localStorage.getItem(metaKey));
    const next = { ...meta, revision: Number(meta.revision) + 1, updatedAt: now };
    localStorage.setItem(metaKey, JSON.stringify(next));
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('meta')) req.result.createObjectStore('meta'); };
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
  }, { stateKey, metaKey, dbName, sessionId });
}

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await waitReady();

  // The UI explicitly says that muting disables both sound and alerts.
  const session = await startSession();
  await page.locator('#sound-btn').click();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).sound === false, stateKey);
  await expireSession(session.id);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady();
  await page.waitForSelector('#alarm-urgent-banner', { timeout: 5000 });
  await page.waitForTimeout(900);
  const muted = await page.evaluate(() => ({ vibration: window.__vibrationCalls, audio: window.__audioCreated }));
  assert.deepEqual(muted.vibration.filter(value => value !== 0), [], 'muted alert must not issue an active vibration pattern');
  assert.equal(muted.audio, 0, 'muted alert must not create audio oscillators');
  console.log('PASS mute disables both audio and vibration for a newly expired session');
  await finishSession(session.id);
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).sessions.length === 0, stateKey);

  // Re-enable alerts and prove that both supported in-page channels fire.
  await page.locator('#sound-btn').click();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).sound === true, stateKey);
  const second = await startSession();
  await expireSession(second.id);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady();
  await page.waitForSelector('#alarm-urgent-banner', { timeout: 5000 });
  await page.waitForFunction(() => window.__vibrationCalls.some(value => Array.isArray(value) && value.join(',') === '250,120,250'), null, { timeout: 3000 });
  const enabled = await page.evaluate(() => ({ vibration: window.__vibrationCalls, audio: window.__audioCreated }));
  assert.ok(enabled.audio > 0, 'enabled alert should start audio oscillators');
  assert.ok(enabled.vibration.some(value => Array.isArray(value) && value.join(',') === '250,120,250'));
  console.log('PASS enabled alert plays audio and issues the expected vibration pattern');

  // Muting during an active alarm must stop the already-started audio and vibration.
  await page.locator('#sound-btn').click();
  await page.waitForFunction(() => window.__audioStopped > 0, null, { timeout: 1500 });
  const stopped = await page.evaluate(() => ({ audioStopped: window.__audioStopped, vibration: window.__vibrationCalls }));
  assert.ok(stopped.audioStopped > 0, 'muting an active alarm must stop its audio sources immediately');
  assert.ok(stopped.vibration.includes(0), 'muting an active alarm must issue vibration cancellation');
  console.log('PASS muting during an active alarm immediately stops audio and cancels vibration');

  assert.deepEqual(errors, [], 'alert edge tests should not create uncaught errors');
  console.log('PASS no uncaught errors in alert edge scenarios');
  console.log('All alert edge scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
