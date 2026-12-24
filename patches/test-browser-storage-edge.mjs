import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const metaKey = 'mood_ps_storage_meta_v1_test';
const invKey = 'mood_ps_inv_v1_test';
const offersKey = 'mood_ps_offers_v1_test';
const browser = await chromium.launch({ headless: true });

async function launch(initFn, arg) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  if (initFn) await context.addInitScript(initFn, arg);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  return { context, page, errors };
}
async function readState(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
async function startSession(page) {
  const before = await readState(page);
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  return before || { sessions: [] };
}
async function waitStorageWarning(page) {
  await page.waitForFunction(() => {
    const t = document.getElementById('toast-msg')?.textContent || '';
    return t.includes('التخزين الدائم غير متاح') || t.includes('تعذر حفظ البيانات');
  }, null, { timeout: 10000 });
}

try {
  for (const failingKey of [stateKey, invKey, offersKey, metaKey]) {
    const { context, page, errors } = await launch((target) => {
      let failed = false;
      window.__storageFailureTarget = target;
      window.__storageFailureCount = 0;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (!failed && key === target) {
          failed = true;
          window.__storageFailureCount++;
          throw new DOMException('Simulated storage quota exceeded', 'QuotaExceededError');
        }
        return original.call(this, key, value);
      };
    }, failingKey);
    try {
      const before = await startSession(page);
      await page.waitForFunction(({ key, count }) => {
        try { return JSON.parse(localStorage.getItem(key)).sessions.length === count + 1; } catch { return false; }
      }, { key: stateKey, count: before.sessions.length }, { timeout: 10000 });
      const after = await readState(page);
      assert.equal(after.sessions.length, before.sessions.length + 1, 'transient storage failure should recover on a subsequent save');
      const failureCount = await page.evaluate(() => window.__storageFailureCount);
      assert.equal(failureCount, 1, 'the intended one-shot quota fault must actually have fired');
      const meta = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), metaKey);
      assert.ok(meta && meta.writer && Number.isSafeInteger(meta.revision), 'revision metadata must remain valid after recovery');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
      assert.equal((await readState(page)).sessions.length, before.sessions.length + 1, 'recovered session must survive reload');
      assert.deepEqual(errors, [], 'no uncaught errors during transient storage failure');
      console.log('PASS one-shot quota failure at ' + failingKey + ' is recovered without losing the session');
    } finally {
      await context.close();
    }
  }

  {
    const { context, page, errors } = await launch(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'mood_ps_pro_v5_test_recovery_backup') {
          throw new DOMException('Simulated recovery snapshot quota failure', 'QuotaExceededError');
        }
        return original.call(this, key, value);
      };
    });
    try {
      const before = (await readState(page)) || { sessions: [] };
      await startSession(page);
      await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).sessions.length === 1, stateKey, { timeout: 10000 });
      const after = await readState(page);
      assert.equal(after.sessions.length, before.sessions.length + 1);
      await page.waitForFunction(() => (document.getElementById('toast-msg')?.textContent || '').includes('تعذر تحديث إحدى النسخ الاحتياطية'), null, { timeout: 10000 });
      const toast = await page.locator('#toast-msg').innerText();
      assert.ok(toast.includes('تعذر تحديث إحدى النسخ الاحتياطية'), 'user must be warned that primary save succeeded but recovery backup did not');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
      assert.equal((await readState(page)).sessions.length, 1);
      assert.deepEqual(errors, []);
      console.log('PASS recovery-snapshot quota failure preserves committed primary data and displays a specific warning');
    } finally {
      await context.close();
    }
  }

  {
    const { context, page, errors } = await launch(() => {
      try { Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined }); } catch {}
    });
    try {
      const before = (await readState(page)) || { sessions: [] };
      assert.equal(await page.evaluate(() => typeof window.indexedDB), 'undefined', 'test must truly disable IndexedDB');
      await startSession(page);
      await page.waitForFunction(({ key, count }) => {
        try { return JSON.parse(localStorage.getItem(key)).sessions.length === count + 1; } catch { return false; }
      }, { key: stateKey, count: before.sessions.length }, { timeout: 10000 });
      const after = await readState(page);
      assert.equal(after.sessions.length, before.sessions.length + 1);
      const meta = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), metaKey);
      assert.ok(meta.writer && Number.isSafeInteger(meta.revision));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
      assert.equal((await readState(page)).sessions.length, before.sessions.length + 1);
      assert.deepEqual(errors, []);
      console.log('PASS IndexedDB-unavailable fallback commits locally and survives reload with valid revision metadata');
    } finally {
      await context.close();
    }
  }

  console.log('All rare storage-failure scenarios passed.');
} finally {
  await browser.close();
}
