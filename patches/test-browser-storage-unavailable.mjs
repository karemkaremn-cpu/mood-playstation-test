import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
await context.addInitScript(() => {
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() { throw new DOMException('Persistent storage blocked by browser policy', 'SecurityError'); }
  });
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#storage-error-detail', { timeout: 10000 });
  const result = await page.evaluate(() => ({
    ready: window.__MOOD_STORAGE_READY__,
    error: window.__MOOD_STORAGE_ERROR__,
    panel: document.body.innerText
  }));
  assert.equal(result.ready, false, 'app must not claim storage readiness when durable storage cannot be accessed');
  assert.ok(result.error, 'storage failure reason should be retained for diagnostics');
  assert.ok(result.panel.includes('تعذر تشغيل التخزين الآمن'));
  assert.ok(result.panel.includes('لم نفتح البرنامج حتى لا نعرض بياناتك للخطر'));
  const panelZ = await page.locator('#storage-error-detail').evaluate(el => getComputedStyle(el.parentElement).zIndex);
  assert.equal(panelZ, '2147483647', 'fail-closed panel must cover the app and block all business controls');
  await assert.rejects(
    page.locator('#new-session-btn').click({ timeout: 1000 }),
    'business controls must remain inaccessible behind the fail-closed panel'
  );
  assert.deepEqual(errors, [], 'storage unavailability should be handled without uncaught browser exceptions');
  console.log('PASS when both durable browser stores are inaccessible the app fails closed and blocks business actions');
  console.log('All fully-unavailable storage scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
