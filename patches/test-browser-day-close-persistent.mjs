import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));

async function state() { return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey); }
async function waitReady() { await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 }); }
async function openCloseDay() {
  await page.locator('#close-day-btn').click();
  await page.locator('#cd-archive-btn').click();
  await page.locator('#cd-confirm-go').waitFor({ state: 'visible' });
}
async function nextDate(dateKey) {
  const [y,m,d] = dateKey.split('-').map(Number);
  const date = new Date(y, m-1, d+1);
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await waitReady();

  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(key => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === 1; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  let current = await state();
  const id = current.sessions[0].id;
  await page.locator(`[data-toggle-card="${id}"]`).click();
  const details = page.locator(`[data-details-for="${id}"]`);
  await details.waitFor({ state: 'visible' });
  await details.locator('[data-act="open-checkout"]').click();
  await page.locator('#co-finish-btn').waitFor({ state: 'visible' });
  await page.locator('#co-finish-btn').click();
  await page.waitForFunction(key => {
    try { const s = JSON.parse(localStorage.getItem(key)); return s.sessions.length === 0 && s.history.length === 1; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  const baseline = await state();

  await page.evaluate(target => {
    window.__storageFailureCount = 0;
    window.__allowStorageWrites = false;
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === target && !window.__allowStorageWrites) {
        window.__storageFailureCount++;
        throw new DOMException('Persistent close-day quota failure', 'QuotaExceededError');
      }
      return original.call(this, key, value);
    };
  }, stateKey);

  await openCloseDay();
  await page.locator('#cd-confirm-go').click();
  await page.waitForFunction(() => {
    const t = document.getElementById('toast-msg')?.textContent || '';
    return t.includes('لم يتم تأكيد حفظ إغلاق اليوم') || t.includes('حدث خطأ أثناء إغلاق اليوم') || t.includes('التخزين الدائم غير متاح');
  }, null, { timeout: 10000 });
  current = await state();
  assert.deepEqual(current, baseline, 'persistent quota failure must not archive the day or mutate the stored work date');
  assert.ok(await page.evaluate(() => window.__storageFailureCount) > 0);
  console.log('PASS persistent quota failure during close-day leaves the stored business state and daily snapshot unchanged');

  await page.evaluate(() => { window.__allowStorageWrites = true; });
  if (!(await page.locator('#cd-confirm-go').isVisible())) await openCloseDay();
  await page.locator('#cd-confirm-go').click();
  await page.waitForFunction(({ key, oldDate }) => {
    try { const s = JSON.parse(localStorage.getItem(key)); return s.dailyClosures.length === 1 && s.workDate !== oldDate; } catch { return false; }
  }, { key: stateKey, oldDate: baseline.workDate }, { timeout: 10000 });
  current = await state();
  assert.equal(current.workDate, await nextDate(baseline.workDate));
  assert.equal(current.dailyClosures.length, baseline.dailyClosures.length + 1);
  assert.equal(current.history.length, baseline.history.length);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady();
  current = await state();
  assert.equal(current.workDate, await nextDate(baseline.workDate));
  assert.equal(current.dailyClosures.length, 1);
  assert.deepEqual(errors, []);
  console.log('PASS close-day succeeds after storage recovers and the archived day survives reload');
  console.log('All persistent close-day storage-failure scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
