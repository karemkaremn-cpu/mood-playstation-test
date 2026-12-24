import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));

async function ready() {
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
}
async function state() {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
try {
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await ready();
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('#confirm-start-btn').click();
  await page.waitForFunction(key => {
    try { return JSON.parse(localStorage.getItem(key)).sessions.length === 1; } catch { return false; }
  }, stateKey);
  const session = (await state()).sessions[0];
  await page.locator(`[data-toggle-card="${session.id}"]`).click();
  const details = page.locator(`[data-details-for="${session.id}"]`);
  await details.waitFor({ state: 'visible' });
  await details.locator('[data-act="add-payment"]').click();
  await page.locator('#np-ok-btn').waitFor({ state: 'visible' });
  for (const digit of '25') await page.locator(`[data-npk="${digit}"]`).click();

  // Simulate two confirmation activations queued before the modal's visual
  // dismissal completes. Both public confirmation controls share one callback.
  await page.evaluate(() => {
    const ok = document.querySelector('#np-ok-btn');
    const save = document.querySelector('#np-save-btn');
    if (!ok || !save) throw new Error('Payment confirmation controls missing');
    ok.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    save.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(100);
  const saved = await state();
  const current = saved.sessions.find(x => x.id === session.id);
  const payments = current?.payments || [];
  console.log('Observed payment entries after near-simultaneous confirmation:', payments.length);
  assert.equal(payments.length, 1, 'one keypad confirmation flow must create exactly one payment');
  assert.equal(payments[0].amount, 25);
  assert.deepEqual(errors, []);
  console.log('PASS payment confirmation is idempotent under duplicate activation');
} finally {
  await context.close();
  await browser.close();
}
