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

try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  const before = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
  // Create several cards so the target is genuinely below the initial viewport.
  let state;
  let session;
  for (let i = 0; i < 6; i++) {
    const expectedCount = before.sessions.length + i + 1;
    await page.locator('#new-session-btn').click();
    await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
    await page.locator('#confirm-start-btn').click();
    await page.waitForFunction(({ key, count }) => {
      try { return JSON.parse(localStorage.getItem(key)).sessions.length === count; } catch { return false; }
    }, { key: stateKey, count: expectedCount }, { timeout: 10000 });
    state = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
  }
  const lastRenderedId = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('#sessions-list .session-card'));
    return cards.length ? cards[cards.length - 1].getAttribute('data-sid') : null;
  });
  session = state.sessions.find(s => String(s.id) === String(lastRenderedId));
  assert.ok(session, 'last rendered test session exists');
  const targetInitiallyBelowFold = await page.evaluate(id => {
    const card = document.querySelector('.session-card[data-sid="' + String(id) + '"]');
    return Boolean(card && card.getBoundingClientRect().top > innerHeight);
  }, session.id);
  assert.equal(targetInitiallyBelowFold, true, 'target session must start below the viewport to prove automatic scrolling');

  await page.evaluate(async ({ stateKey, metaKey, dbName, id }) => {
    const data = JSON.parse(localStorage.getItem(stateKey));
    const s = data.sessions.find(item => String(item.id) === String(id));
    const now = Date.now();
    // Keep the other cards older so sorting still leaves the expired target last.
    for (const other of data.sessions) {
      if (String(other.id) !== String(id) && other.segments?.[0]) {
        other.segments[0].from = now - 600000;
        other.segments[0].to = null;
      }
    }
    s.planned = 1; s.customEndAt = null; s.alerted = false; s.paused = false;
    s.segments[0].from = now - 180000; s.segments[0].to = null;
    localStorage.setItem(stateKey, JSON.stringify(data));
    const meta = JSON.parse(localStorage.getItem(metaKey));
    const next = { ...meta, revision: Number(meta.revision) + 1, updatedAt: now };
    localStorage.setItem(metaKey, JSON.stringify(next));
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(next, 'persistence');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB fence update aborted'));
    });
    db.close();
    window.scrollTo(0, 0);
  }, { stateKey, metaKey, dbName, id: session.id });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  await page.waitForSelector('#alarm-urgent-banner', { timeout: 5000 });
  const cardSelector = '.session-card[data-sid="' + String(session.id) + '"]';
  await page.locator(cardSelector).waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForFunction(selector => {
    const el = document.querySelector(selector);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight &&
      Math.abs((r.top + r.bottom) / 2 - window.innerHeight / 2) < 120;
  }, cardSelector, { timeout: 5000 }).catch(async error => {
    const diagnostic = await page.evaluate(selector => {
      const el = document.querySelector(selector);
      const r = el?.getBoundingClientRect();
      return { scrollY: window.scrollY, viewport: innerHeight, rect: r ? {top:r.top,bottom:r.bottom,height:r.height} : null, classes: el?.className };
    }, cardSelector);
    throw new Error('Expired card was not centered in viewport: ' + JSON.stringify(diagnostic) + '; ' + error.message);
  });
  const result = await page.evaluate(({ selector }) => {
    const banner = document.getElementById('alarm-urgent-banner');
    const card = document.querySelector(selector);
    const rect = card && card.getBoundingClientRect();
    return {
      bannerPosition: banner ? getComputedStyle(banner).position : null,
      cardTop: rect ? rect.top : null,
      cardBottom: rect ? rect.bottom : null,
      highlighted: Boolean(card && card.classList.contains('is-expired'))
    };
  }, { selector: cardSelector });
  assert.equal(result.bannerPosition, 'fixed', 'red banner must remain fixed at the top');
  assert.ok(result.cardTop >= 0 && result.cardBottom <= await page.evaluate(() => innerHeight), 'whole expired card must be visible');
  assert.equal(result.highlighted, true, 'outer expired session card must receive red glow');
  assert.deepEqual(errors, []);
  console.log('PASS fixed banner + whole expired outer card centered in viewport with red glow.');
} finally {
  await context.close();
  await browser.close();
}
