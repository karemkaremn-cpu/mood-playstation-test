import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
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
const alternateState = { ...restoredState, workDate: '2026-12-26', lastAutoDateKey: '2026-12-26', nextSessionNumber: 9 };
const alternatePayload = { state: alternateState, inventory: [], offers: [], revision: 30, sessionSequence: 9 };
const alternateUnsigned = { format: 'mood-playstation-backup', version: 1, createdAt: '2026-12-26T12:00:00.000Z', payload: alternatePayload };
const alternateEnvelope = { ...alternateUnsigned, sha256: createHash('sha256').update(JSON.stringify(alternateUnsigned)).digest('hex') };
const alternateFile = { name: 'mood-alternate-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(alternateEnvelope)) };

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
  await page.waitForFunction(key => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === 2; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  const afterMergedAttempt = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
  assert.equal(afterMergedAttempt.sessions.length, 2);
  assert.equal(new Set(afterMergedAttempt.sessions.map(item => item.sessionNo)).size, 2);
  console.log('PASS stale tab safely merges an independent new session without losing the existing session or reusing its serial');

  // The original page is now the stale tab; restore remains strictly fenced even
  // though ordinary non-overlapping business edits can be merged safely.
  const beforeStaleRestore = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])),
    [stateKey, inventoryKey, offersKey, metaKey, seqKey]);
  await openSettings(page);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#mood-backup-file').setInputFiles(alternateFile);
  await page.waitForFunction(() => document.getElementById('toast-msg')?.textContent.includes('هذه النافذة أصبحت قديمة'), null, { timeout: 10000 });
  const afterStaleRestore = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])),
    [stateKey, inventoryKey, offersKey, metaKey, seqKey]);
  assert.deepEqual(afterStaleRestore, beforeStaleRestore);
  console.log('PASS stale tab is still prevented from restoring a backup over the newer committed state');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady(page);
  const refreshedPage = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
  assert.equal(refreshedPage.sessions.length, 2);
  console.log('PASS both independently created sessions survive reload after stale restore is rejected');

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

  await openSettings(page);
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#mood-backup-export').click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /^Mood-PlayStation-backup-.*\.json$/);
  const exportedText = await readFile(await download.path(), 'utf8');
  const exported = JSON.parse(exportedText);
  const { sha256, ...exportedUnsigned } = exported;
  assert.equal(sha256, createHash('sha256').update(JSON.stringify(exportedUnsigned)).digest('hex'));
  assert.equal(exported.payload.state.workDate, '2026-12-25');
  console.log('PASS Chromium export button downloads a complete checksum-valid current backup');

  const exportedFile = {
    name: download.suggestedFilename(),
    mimeType: 'application/json',
    buffer: Buffer.from(exportedText)
  };
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#mood-backup-file').setInputFiles(exportedFile);
  await page.waitForFunction(revision => {
    try {
      const meta = JSON.parse(localStorage.getItem('mood_ps_storage_meta_v1_test'));
      return meta?.revision > revision;
    } catch { return false; }
  }, exported.payload.revision, { timeout: 10000 });
  await page.waitForTimeout(450);
  const roundTrip = await page.evaluate(() => ({
    state: JSON.parse(localStorage.getItem('mood_ps_pro_v5_test')),
    meta: JSON.parse(localStorage.getItem('mood_ps_storage_meta_v1_test'))
  }));
  assert.equal(roundTrip.state.workDate, exported.payload.state.workDate);
  assert.equal(roundTrip.state.sessions.length, exported.payload.state.sessions.length);
  const roundTripIdb = await readIndexedMeta(page);
  assert.equal(roundTrip.meta.writer, roundTripIdb.writer);
  assert.equal(roundTrip.meta.revision, roundTripIdb.revision);
  console.log('PASS Chromium exports a real JSON file and imports that same file successfully');

  await openSettings(page);
  const beforeCancel = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])),
    [stateKey, inventoryKey, offersKey, metaKey, seqKey]);
  page.once('dialog', dialog => dialog.dismiss());
  await page.locator('#mood-backup-file').setInputFiles(alternateFile);
  await page.waitForFunction(() => document.getElementById('mood-backup-file')?.value === '', null, { timeout: 10000 });
  const afterCancel = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])),
    [stateKey, inventoryKey, offersKey, metaKey, seqKey]);
  assert.deepEqual(afterCancel, beforeCancel);
  console.log('PASS Chromium cancelling the restore confirmation leaves all stored data unchanged');

  const beforeTamper = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])),
    [stateKey, inventoryKey, offersKey, metaKey, seqKey]);
  const tampered = structuredClone(envelope);
  tampered.payload.state.workDate = '2026-12-27';
  await page.locator('#mood-backup-file').setInputFiles({
    name: 'tampered-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(tampered))
  });
  await page.waitForFunction(() => document.getElementById('toast-msg')?.textContent.includes('فشل التحقق من سلامة النسخة'), null, { timeout: 10000 });
  const afterTamper = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])),
    [stateKey, inventoryKey, offersKey, metaKey, seqKey]);
  assert.deepEqual(afterTamper, beforeTamper);
  console.log('PASS Chromium rejects a tampered backup before changing any stored data');

  const storageKeys = [stateKey, inventoryKey, offersKey, metaKey, seqKey,
    stateKey + '_recovery_backup', inventoryKey + '_recovery_backup', offersKey + '_recovery_backup'];
  async function assertRestoreFailureRollsBack(targetKey) {
    const before = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), storageKeys);
    const beforeIdb = await readIndexedMeta(page);
    await page.evaluate(key => {
      window.__originalStorageSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === key) throw new DOMException('Simulated quota failure', 'QuotaExceededError');
        return window.__originalStorageSetItem.call(this, name, value);
      };
    }, targetKey);
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#mood-backup-file').setInputFiles(alternateFile);
    await page.waitForFunction(() => document.getElementById('toast-msg')?.textContent.includes('تعذر تثبيت الاستعادة'), null, { timeout: 10000 });
    await page.evaluate(() => {
      Storage.prototype.setItem = window.__originalStorageSetItem;
      delete window.__originalStorageSetItem;
    });
    const after = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), storageKeys);
    assert.deepEqual(after, before, 'localStorage must be fully rolled back when write fails at ' + targetKey);
    assert.deepEqual(await readIndexedMeta(page), beforeIdb, 'IndexedDB fence must not advance when write fails at ' + targetKey);
    console.log('PASS Chromium failed restore rolls back all keys when ' + targetKey + ' cannot be written');
  }

  for (const key of [stateKey, inventoryKey, offersKey, seqKey, metaKey,
    stateKey + '_recovery_backup', inventoryKey + '_recovery_backup', offersKey + '_recovery_backup']) {
    await assertRestoreFailureRollsBack(key);
  }

  const beforeAbort = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), storageKeys);
  const beforeAbortIdb = await readIndexedMeta(page);
  await page.evaluate(() => {
    window.__originalObjectStorePut = IDBObjectStore.prototype.put;
    window.__testIdbPutBlocked = false;
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'persistence') {
        window.__testIdbPutBlocked = true;
        throw new Error('Simulated IndexedDB commit failure');
      }
      return window.__originalObjectStorePut.call(this, value, key);
    };
    const toast = document.getElementById('toast-msg');
    if (toast) toast.textContent = '';
  });
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#mood-backup-file').setInputFiles(alternateFile);
  await page.waitForFunction(() => window.__testIdbPutBlocked === true &&
    document.getElementById('toast-msg')?.textContent.includes('تعذر تثبيت الاستعادة'), null, { timeout: 10000 });
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = window.__originalObjectStorePut;
    delete window.__originalObjectStorePut;
  });
  const afterAbort = await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), storageKeys);
  assert.deepEqual(afterAbort, beforeAbort, 'localStorage must roll back if IndexedDB transaction aborts');
  assert.deepEqual(await readIndexedMeta(page), beforeAbortIdb, 'IndexedDB revision must remain unchanged after abort');
  console.log('PASS Chromium IndexedDB transaction abort rolls back localStorage payload and recovery keys');

  // Restoring on a profile where optional inventory/offers keys have never been created
  // must not be rejected merely because there is no previous snapshot to preserve.
  await page.evaluate(keys => keys.forEach(key => localStorage.removeItem(key)), [
    inventoryKey, offersKey, inventoryKey + '_recovery_backup', offersKey + '_recovery_backup'
  ]);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#mood-backup-file').setInputFiles(backupFile);
  await page.waitForFunction(key => {
    try { return JSON.parse(localStorage.getItem(key))?.workDate === '2026-12-25'; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  assert.deepEqual(JSON.parse(await page.evaluate(key => localStorage.getItem(key), inventoryKey)), []);
  assert.deepEqual(JSON.parse(await page.evaluate(key => localStorage.getItem(key), offersKey)), []);
  console.log('PASS restore succeeds when optional inventory/offers storage keys and their recovery snapshots are absent');

  assert.deepEqual(errors, [], 'browser runtime should have no uncaught page errors');
  console.log('PASS Chromium app runtime has no uncaught page errors');
  console.log('All browser restore scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
