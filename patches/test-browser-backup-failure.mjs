import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' });
const page = await context.newPage();
const errors = [];
let downloads = 0;
page.on('pageerror', e => errors.push(e.message));
page.on('download', () => { downloads++; });

async function waitReady() {
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
}
async function startOne() {
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
}

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await waitReady();
  await startOne();
  await page.waitForFunction(key => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === 1; } catch { return false; }
  }, stateKey, { timeout: 10000 });

  await page.evaluate(target => {
    window.__releaseBackupStorageFailure = false;
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === target && !window.__releaseBackupStorageFailure) {
        throw new DOMException('Backup export storage quota failure', 'QuotaExceededError');
      }
      return original.call(this, key, value);
    };
  }, stateKey);

  const savedBeforeFailure = JSON.parse(await page.evaluate(key => localStorage.getItem(key), stateKey));
  await page.locator('#sound-btn').click();
  await page.waitForFunction(() => {
    const toast = document.getElementById('toast-msg')?.textContent || '';
    return toast.includes('التخزين الدائم غير متاح') || toast.includes('تعذر حفظ البيانات');
  }, null, { timeout: 10000 });
  const storedAfterFailure = JSON.parse(await page.evaluate(key => localStorage.getItem(key), stateKey));
  assert.equal(storedAfterFailure.sessions.length, 1);
  assert.equal(storedAfterFailure.sound, savedBeforeFailure.sound, 'failed setting change must not reach primary storage');
  assert.notEqual(await page.locator('#sound-btn').textContent(), savedBeforeFailure.sound ? '🔔' : '🔕', 'the in-memory setting change remains pending for the export guard');

  await page.locator('#settings-btn').click();
  await page.locator('#mood-backup-export').waitFor({ state: 'visible' });
  await page.locator('#mood-backup-export').click();
  await page.waitForFunction(() => {
    const toast = document.getElementById('toast-msg')?.textContent || '';
    return toast.includes('تعذر تأكيد حفظ آخر التعديلات') || toast.includes('لم يتم إنشاء النسخة');
  }, null, { timeout: 10000 });
  await page.waitForTimeout(400);
  assert.equal(downloads, 0, 'export must not download a stale backup while the latest state cannot be saved');
  console.log('PASS backup export is blocked when the latest in-memory state cannot be durably saved');

  await page.evaluate(() => { window.__releaseBackupStorageFailure = true; });
  const downloadPromise = page.waitForEvent('download', { timeout: 10000 });
  await page.locator('#mood-backup-export').click();
  const download = await downloadPromise;
  assert.ok(download.suggestedFilename().endsWith('.json'));
  assert.equal(downloads, 1);
  const savedAfterRecovery = JSON.parse(await page.evaluate(key => localStorage.getItem(key), stateKey));
  assert.equal(savedAfterRecovery.sessions.length, 1);
  assert.equal(savedAfterRecovery.sound, !savedBeforeFailure.sound);
  assert.deepEqual(errors, []);
  console.log('PASS after storage recovery export saves the latest state and creates a fresh JSON backup');
  console.log('All backup-under-storage-failure scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
