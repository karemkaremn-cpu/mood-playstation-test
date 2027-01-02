import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));

async function waitReady() {
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
}
async function readState() {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await waitReady();
  await page.waitForLoadState('load');
  await page.evaluate(async () => {
    await Promise.race([
      navigator.serviceWorker.ready.then(() => true),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Service worker did not become ready within 12 seconds')), 12000))
    ]);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 10000 });

  const cacheInfo = await page.evaluate(async () => {
    const names = await caches.keys();
    const target = names.find(name => name.startsWith('mood-playstation-test-pwa-v'));
    if (!target) return { names, hasShell: false };
    const cache = await caches.open(target);
    const keys = await cache.keys();
    const urls = keys.map(request => request.url);
    return {
      names,
      hasShell: urls.some(url => url.endsWith('/index.html')),
      hasManifest: urls.some(url => url.endsWith('/manifest.webmanifest')),
      urls
    };
  });
  console.log('DEBUG offline cache names: ' + JSON.stringify(cacheInfo.names));
  assert.ok(cacheInfo.names.some(name => name.startsWith('mood-playstation-test-pwa-v')), 'isolated test service-worker cache must exist');
  assert.equal(cacheInfo.hasShell, true, 'app shell must be cached');
  assert.equal(cacheInfo.hasManifest, true, 'manifest must be cached');
  console.log('PASS service worker installs the isolated test cache and precaches app shell + manifest');

  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(key => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === 1; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  console.log('PASS online session write is committed before offline transition');

  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
  await waitReady();
  await page.locator('#new-session-btn').waitFor({ state: 'visible' });
  let state = await readState();
  assert.equal(state.sessions.length, 1);
  console.log('PASS app shell and saved session reload while network is unavailable');

  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(key => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === 2; } catch { return false; }
  }, stateKey, { timeout: 10000 });
  state = await readState();
  assert.equal(state.sessions.length, 2);
  console.log('PASS offline UI can create and persist another session locally');

  await context.setOffline(false);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitReady();
  state = await readState();
  assert.equal(state.sessions.length, 2);
  console.log('PASS reconnect + reload preserves both offline-created sessions');

  const hasBusinessDataInCache = await page.evaluate(async () => {
    const names = await caches.keys();
    const requests = [];
    for (const name of names) {
      const cache = await caches.open(name);
      requests.push(...await cache.keys());
    }
    return requests.some(request => request.url.includes('mood_ps_pro_v5') || request.url.includes('mood_ps_inv_v1'));
  });
  assert.equal(hasBusinessDataInCache, false, 'business state must not be cached as network assets');
  assert.deepEqual(errors, [], 'offline/online PWA lifecycle should not create uncaught errors');
  console.log('PASS business records remain localStorage data, not service-worker cached responses');
  console.log('PASS no uncaught browser runtime errors during offline/online transitions');
  console.log('All PWA offline scenarios passed.');
} finally {
  await context.close();
  await browser.close();
}
