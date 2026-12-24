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

async function waitReady() {
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
}
async function state() {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
async function idbMeta() {
  return page.evaluate(async name => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('meta')) req.result.createObjectStore('meta'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').get('persistence');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  }, dbName);
}
async function openCloseDay() {
  const confirm = page.locator('#cd-confirm-go');
  if (await confirm.isVisible().catch(() => false)) {
    await page.waitForFunction(() => {
      const button = document.getElementById('cd-confirm-go');
      return button && !button.disabled;
    }, null, { timeout: 10000 });
    return;
  }
  const backdropOpen = await page.locator('#modal-backdrop-1')
    .evaluate(el => el.classList.contains('show')).catch(() => false);
  if (!backdropOpen) await page.locator('#close-day-btn').click();
  const archive = page.locator('#cd-archive-btn');
  if (await archive.isVisible().catch(() => false)) await archive.click();
  await confirm.waitFor({ state: 'visible' });
}
async function waitForFailureToast() {
  await page.waitForFunction(() => {
    const value = document.getElementById('toast-msg')?.textContent || '';
    return value.includes('لم يتم تأكيد حفظ إغلاق اليوم') || value.includes('حدث خطأ أثناء إغلاق اليوم');
  }, null, { timeout: 10000 });
}
async function patchMetaAfterDirectStateWrite() {
  await page.evaluate(async ({ stateKey, metaKey, dbName }) => {
    const meta = JSON.parse(localStorage.getItem(metaKey));
    const updated = { ...meta, revision: Number(meta.revision) + 1, updatedAt: Date.now() };
    localStorage.setItem(metaKey, JSON.stringify(updated));
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('meta')) req.result.createObjectStore('meta'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(updated, 'persistence');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IDB update aborted'));
    });
    db.close();
  }, { stateKey, metaKey, dbName });
}

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await waitReady();

  // A localStorage quota/write failure must roll back the in-memory day close.
  const beforeLocalFailure = await state();
  const beforeLocalMeta = await idbMeta();
  await page.evaluate(key => {
    window.__originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException('Simulated storage quota failure', 'QuotaExceededError');
      return window.__originalSetItem.call(this, name, value);
    };
  }, stateKey);
  await openCloseDay();
  await page.locator('#toast-msg').evaluate(el => { el.textContent = ''; });
  await page.locator('#cd-confirm-go').click();
  await waitForFailureToast();
  await page.evaluate(() => {
    Storage.prototype.setItem = window.__originalSetItem;
    delete window.__originalSetItem;
  });
  let after = await state();
  assert.equal(after.workDate, beforeLocalFailure.workDate);
  assert.deepEqual(after.dailyClosures, beforeLocalFailure.dailyClosures);
  assert.deepEqual(after.undo, beforeLocalFailure.undo);
  assert.deepEqual(await idbMeta(), beforeLocalMeta);
  console.log('PASS close-day localStorage write failure rolls back date, closure snapshot, undo state, and IndexedDB fence');

  // A failed IndexedDB fence transaction must also roll back the close-day mutation.
  const beforeIdbFailure = await state();
  const beforeIdbMeta = await idbMeta();
  await page.evaluate(() => {
    window.__originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'persistence') throw new Error('Simulated IndexedDB fence failure');
      return window.__originalPut.call(this, value, key);
    };
  });
  await page.locator('#toast-msg').evaluate(el => { el.textContent = ''; });
  await page.locator('#cd-confirm-go').click();
  await waitForFailureToast();
  await page.waitForFunction(() => {
    const button = document.getElementById('cd-confirm-go');
    return button && !button.disabled;
  }, null, { timeout: 10000 });
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = window.__originalPut;
    delete window.__originalPut;
  });
  after = await state();
  assert.equal(after.workDate, beforeIdbFailure.workDate);
  assert.deepEqual(after.dailyClosures, beforeIdbFailure.dailyClosures);
  assert.deepEqual(after.undo, beforeIdbFailure.undo);
  assert.deepEqual(await idbMeta(), beforeIdbMeta);
  console.log('PASS close-day IndexedDB fence failure rolls back all business state and leaves metadata unchanged');

  // Once persistence recovers, reopen the dialog and retry the same close-day operation.
  await openCloseDay();
  await page.locator('#cd-confirm-go').click();
  try {
    await page.waitForFunction(({ key, priorCount, priorDate }) => {
      try {
        const s = JSON.parse(localStorage.getItem(key));
        return s.dailyClosures.length === priorCount + 1 && s.workDate !== priorDate;
      } catch { return false; }
    }, { key: stateKey, priorCount: beforeIdbFailure.dailyClosures.length, priorDate: beforeIdbFailure.workDate }, { timeout: 10000 });
  } catch (error) {
    console.log('DEBUG close-day retry state:', JSON.stringify(await state()));
    console.log('DEBUG close-day retry toast:', await page.locator('#toast-msg').innerText().catch(() => ''));
    console.log('DEBUG close-day retry modal:', await page.locator('#modal-backdrop-1').innerText().catch(() => ''));
    console.log('DEBUG close-day retry confirm visible:', await page.locator('#cd-confirm-go').isVisible().catch(() => false));
    console.log('DEBUG close-day retry meta:', JSON.stringify(await idbMeta()));
    throw error;
  }
  console.log('PASS close-day can be retried successfully after the storage failure is removed');

  // Calendar midnight alone must never advance the manually controlled workDate.
  const current = await state();
  const yesterday = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  });
  await page.evaluate(({ stateKey, yesterday }) => {
    const s = JSON.parse(localStorage.getItem(stateKey));
    s.workDate = yesterday;
    s.lastAutoDateKey = yesterday;
    localStorage.setItem(stateKey, JSON.stringify(s));
  }, { stateKey, yesterday });
  await patchMetaAfterDirectStateWrite();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady();
  after = await state();
  assert.equal(after.workDate, yesterday);
  assert.equal(after.lastAutoDateKey, yesterday);
  assert.equal(after.history.length, current.history.length);
  console.log('PASS simulated calendar-day rollover does not auto-change workDate or move existing records');

  assert.deepEqual(errors, [], 'day-close failure and date rollover tests should have no uncaught errors');
  console.log('PASS no uncaught browser runtime errors in close-day failure scenarios');
  console.log('All close-day failure scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
