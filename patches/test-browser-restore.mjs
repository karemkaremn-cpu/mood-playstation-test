import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const inventoryKey = 'mood_ps_inv_v1_test';
const offersKey = 'mood_ps_offers_v1_test';
const metaKey = 'mood_ps_storage_meta_v1_test';
const seqKey = 'mood_ps_session_seq_v1_test';
const dbName = 'mood_ps_persistence_v1_test';
const restoredState = {
  workDate: '2026-12-25', lastAutoDateKey: '2026-12-25', nextSessionNumber: 7,
  rates: {}, menu: [], customers: [], expenses: [], sessions: [], history: [], dailyClosures: [],
  sound: true, undo: null
};
const oldState = {
  workDate: '2026-12-24', lastAutoDateKey: '2026-12-24', nextSessionNumber: 2,
  rates: {}, menu: [], customers: [], expenses: [], sessions: [], history: [], dailyClosures: [],
  sound: true, undo: null
};
const payload = { state: restoredState, inventory: [], offers: [], revision: 3, sessionSequence: 7 };
const unsigned = { format: 'mood-playstation-backup', version: 1, createdAt: '2026-12-25T12:00:00.000Z', payload };
const envelope = { ...unsigned, sha256: createHash('sha256').update(JSON.stringify(unsigned)).digest('hex') };
const backupFile = { name: 'mood-test-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(envelope)) };

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));

async function waitReady(p) {
  await p.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
}
async function readIndexedMeta(p) {
  return p.evaluate(async name => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('meta')) request.result.createObjectStore('meta'); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readonly');
      const request = tx.objectStore('meta').get('persistence');
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => db.close();
    });
  }, dbName);
}
async function seed(p, { corruptState = false, corruptMeta = false } = {}) {
  await p.evaluate(async ({ oldState, stateKey, inventoryKey, offersKey, metaKey, seqKey, dbName, corruptState, corruptMeta }) => {
    localStorage.setItem(stateKey, corruptState ? '{broken-json' : JSON.stringify(oldState));
    localStorage.setItem(inventoryKey, '[]');
    localStorage.setItem(offersKey, '[]');
    localStorage.setItem(metaKey, corruptMeta ? '{broken-meta' : JSON.stringify({ writer: 'old-local-writer', revision: 12, updatedAt: Date.now() }));
    localStorage.setItem(seqKey, '2');
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('meta')) request.result.createObjectStore('meta'); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ writer: 'old-idb-writer', revision: 11, updatedAt: Date.now() }, 'persistence');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, { oldState, stateKey, inventoryKey, offersKey, metaKey, seqKey, dbName, corruptState, corruptMeta });
}
async function openSettings(p) {
  await p.locator('#settings-btn').click();
  await p.locator('#mood-backup-import').waitFor({ state: 'visible' });
}
async function importBackup(p) {
  p.once('dialog', dialog => dialog.accept());
  await openSettings(p);
  await p.locator('#mood-backup-file').setInputFiles(backupFile);
  await p.waitForFunction(({ stateKey, metaKey }) => {
    try {
      const state = JSON.parse(localStorage.getItem(stateKey));
      const meta = JSON.parse(localStorage.getItem(metaKey));
      return state?.workDate === '2026-12-25' && meta?.writer && meta.writer !== 'old-local-writer';
    } catch { return false; }
  }, { stateKey, metaKey }, { timeout: 10000 });
  await p.waitForFunction(() => document.readyState === 'complete' && window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  await p.waitForTimeout(450);
}

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  await seed(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady(page);
  await importBackup(page);

  const restored = await page.evaluate(({ stateKey, metaKey, seqKey }) => ({
    state: JSON.parse(localStorage.getItem(stateKey)),
    meta: JSON.parse(localStorage.getItem(metaKey)),
    sequence: Number(localStorage.getItem(seqKey)),
    recovery: JSON.parse(localStorage.getItem(stateKey + '_recovery_backup'))
  }), { stateKey, metaKey, seqKey });
  assert.equal(restored.state.workDate, '2026-12-25');
  assert.ok(restored.meta.revision > 12);
  assert.ok(restored.meta.writer);
  assert.ok(restored.sequence >= 7);
  assert.equal(restored.recovery.workDate, oldState.workDate);
  const idbMeta = await readIndexedMeta(page);
  assert.equal(idbMeta.writer, restored.meta.writer);
  assert.equal(idbMeta.revision, restored.meta.revision);
  console.log('PASS Chromium UI restore commits matching localStorage and IndexedDB metadata');
  console.log('PASS Chromium UI restore preserves the previous valid recovery snapshot');
  console.log('PASS Chromium UI restore restores the session sequence high-water mark');

  const secondTab = await context.newPage();
  secondTab.on('pageerror', error => errors.push(error.message));
  await secondTab.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await waitReady(secondTab);

  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(key => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === 1; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  const afterSaveMeta = JSON.parse(await page.evaluate(key => localStorage.getItem(key), metaKey));
  const afterSaveIdb = await readIndexedMeta(page);
  assert.equal(afterSaveMeta.writer, afterSaveIdb.writer);
  assert.equal(afterSaveMeta.revision, afterSaveIdb.revision);
  assert.ok(afterSaveMeta.revision > restored.meta.revision);
  console.log('PASS Chromium creates a session after restore and commits both stores');

  await secondTab.waitForTimeout(250);
  await secondTab.locator('#new-session-btn').click();
  await secondTab.locator('#confirm-start-btn').click();
  await secondTab.waitForTimeout(300);
  const afterStaleAttempt = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
  assert.equal(afterStaleAttempt.sessions.length, 1);
  await secondTab.reload({ waitUntil: 'domcontentloaded' });
  await waitReady(secondTab);
  const refreshedSecondTab = await secondTab.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
  assert.equal(refreshedSecondTab.sessions.length, 1);
  console.log('PASS Chromium stale second tab cannot overwrite the newer session');

  await page.evaluate(key => localStorage.setItem(key, '{broken-json'), stateKey);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady(page);
  await importBackup(page);
  const recoveredState = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
  assert.equal(recoveredState.workDate, '2026-12-25');
  console.log('PASS Chromium restore succeeds when primary state is corrupt and normal save is blocked');

  await page.evaluate(key => localStorage.setItem(key, '{broken-meta'), metaKey);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady(page);
  await importBackup(page);
  const repairedMeta = JSON.parse(await page.evaluate(key => localStorage.getItem(key), metaKey));
  const repairedIdb = await readIndexedMeta(page);
  assert.equal(repairedMeta.writer, repairedIdb.writer);
  assert.equal(repairedMeta.revision, repairedIdb.revision);
  console.log('PASS Chromium restore repairs corrupt local revision metadata and re-aligns IndexedDB');

  assert.deepEqual(errors, [], 'browser runtime should have no uncaught page errors');
  console.log('PASS Chromium app runtime has no uncaught page errors');
  console.log('All browser restore scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
