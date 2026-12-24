import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const metaKey = 'mood_ps_storage_meta_v1_test';
const dbName = 'mood_ps_persistence_v1_test';
const profile = await mkdtemp(join(tmpdir(), 'mood-playstation-profile-'));
let context;

async function openProfile() {
  context = await chromium.launchPersistentContext(profile, { headless: true, serviceWorkers: 'block' });
  const page = context.pages()[0] || await context.newPage();
  page.on('pageerror', e => { throw e; });
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  return page;
}
async function readState(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
async function startSession(page) {
  const before = (await readState(page)) || { sessions: [] };
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(({ key, count }) => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === count; } catch { return false; }
  }, { key: stateKey, count: before.sessions.length + 1 }, { timeout: 10000 });
}

try {
  // Close the actual browser context immediately after a write is initiated.
  let page = await openProfile();
  await startSession(page);
  const first = await readState(page);
  assert.equal(first.sessions.length, 1);
  const firstSerial = first.sessions[0].sessionNo;
  await context.close();
  context = null;

  // Reopen the same persistent browser profile as a new browser process.
  page = await openProfile();
  let state = await readState(page);
  assert.equal(state.sessions.length, 1);
  assert.equal(state.sessions[0].sessionNo, firstSerial);
  console.log('PASS first active session survives browser-context shutdown and same-profile restart');

  // Create a second session, close again, and verify both records + fencing metadata.
  await startSession(page);
  state = await readState(page);
  assert.equal(state.sessions.length, 2);
  const secondSerial = state.sessions.find(s => s.sessionNo !== firstSerial).sessionNo;
  assert.equal(secondSerial, firstSerial + 1);
  const localMeta = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), metaKey);
  await context.close();
  context = null;

  page = await openProfile();
  state = await readState(page);
  assert.equal(state.sessions.length, 2);
  assert.deepEqual(state.sessions.map(s => s.sessionNo).sort((a,b) => a-b), [firstSerial, secondSerial]);
  const reopenedMeta = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), metaKey);
  assert.ok(reopenedMeta.revision >= localMeta.revision);
  const indexedMeta = await page.evaluate(async name => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').get('persistence');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  }, dbName);
  assert.equal(indexedMeta.revision, reopenedMeta.revision);
  assert.equal(indexedMeta.writer, reopenedMeta.writer);
  console.log('PASS two active sessions and matching localStorage/IndexedDB fencing survive a second full profile restart');

  await context.close();
  context = null;
  console.log('All persistent-profile restart scenarios passed.');
} finally {
  if (context) await context.close();
  await rm(profile, { recursive: true, force: true });
}
