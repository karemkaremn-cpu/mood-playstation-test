import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const metaKey = 'mood_ps_storage_meta_v1_test';
const invKey = 'mood_ps_inv_v1_test';
const offersKey = 'mood_ps_offers_v1_test';
const browser = await chromium.launch({ headless: true });

try {
  for (const failingKey of [stateKey, invKey, offersKey, metaKey]) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.addInitScript((target) => {
      window.__storageFailureTarget = target;
      window.__storageFailureCount = 0;
      window.__releaseStorageFailure = false;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === target && !window.__releaseStorageFailure) {
          window.__storageFailureCount++;
          throw new DOMException('Persistent simulated storage quota failure', 'QuotaExceededError');
        }
        return original.call(this, key, value);
      };
    }, failingKey);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });

    await page.locator('#new-session-btn').click();
    await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
    await page.locator('#confirm-start-btn').click();
    await page.waitForFunction(() => window.__storageFailureCount > 0, null, { timeout: 10000 });
    await page.waitForFunction(() => {
      const text = document.getElementById('toast-msg')?.textContent || '';
      return text.includes('التخزين الدائم غير متاح') || text.includes('تعذر حفظ البيانات');
    }, null, { timeout: 5000 });
    await page.waitForFunction(() => (document.getElementById('toast-msg')?.textContent || '').includes('لم يتم بدء الجلسة'), null, { timeout: 10000 });

    const visibleCards = await page.locator('.session-card').count();
    assert.equal(visibleCards, 0, 'a session must not appear active when durable save failed');
    assert.equal(await page.locator('#confirm-start-btn').count(), 1, 'the unsaved draft must remain available for retry');
    const rawBeforeRelease = await page.evaluate(key => localStorage.getItem(key), stateKey);
    if (rawBeforeRelease) {
      const parsed = JSON.parse(rawBeforeRelease);
      assert.equal(parsed.sessions.length, 0, 'a persistently failing write must not leave a partial session in primary storage');
    }
    console.log('PASS persistent quota failure at ' + failingKey + ' is surfaced and does not leave a partial saved session');

    await page.evaluate(() => { window.__releaseStorageFailure = true; });
    await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
    await page.locator('#confirm-start-btn').click();
    await page.waitForFunction(key => {
      try { return JSON.parse(localStorage.getItem(key)).sessions.length === 1; } catch { return false; }
    }, stateKey, { timeout: 10000 });
    const meta = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), metaKey);
    assert.ok(meta.writer && Number.isSafeInteger(meta.revision));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
    assert.equal(JSON.parse(await page.evaluate(key => localStorage.getItem(key), stateKey)).sessions.length, 1);
    assert.deepEqual(errors, []);
    console.log('PASS releasing the quota fault and making a new change commits the full session and survives reload');
    await context.close();
  }
  console.log('All persistent storage-failure recovery scenarios passed.');
} finally {
  await browser.close();
}
