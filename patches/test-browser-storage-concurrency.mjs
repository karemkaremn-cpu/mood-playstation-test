import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.TEST_BASE_URL || 'http://127.0.0.1:4173/mood-playstation-test/';
const stateKey = 'mood_ps_pro_v5_test';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
const errors = [];

async function newReadyPage() {
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  return page;
}
async function readState(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)), stateKey);
}
async function waitState(page, predicate, timeout = 12000) {
  await page.waitForFunction(({ key, expression }) => {
    try { const s = JSON.parse(localStorage.getItem(key)); return Function('s', 'return (' + expression + ')')(s); }
    catch { return false; }
  }, { key: stateKey, expression: predicate }, { timeout });
}
async function startOn(page, unitId) {
  await page.locator('#new-session-btn').click();
  await page.locator('#confirm-start-btn').waitFor({ state: 'visible' });
  await page.locator('[data-pick-unit="' + unitId + '"]').click();
  await page.locator('#confirm-start-btn').click();
  await waitState(page, "s.sessions.some(x => x.unit === '" + unitId + "')");
  return (await readState(page)).sessions.find(x => x.unit === unitId);
}
async function saveNote(page, sessionId, note) {
  const details = page.locator('[data-details-for="' + sessionId + '"]');
  if (!(await details.isVisible().catch(() => false))) {
    await page.locator('[data-toggle-card="' + sessionId + '"]').click();
  }
  await details.waitFor({ state: 'visible' });
  await details.locator('[data-act="open-note"]').first().click();
  await page.locator('#sn-textarea').waitFor({ state: 'visible' });
  await page.locator('#sn-textarea').fill(note);
  await page.locator('#sn-save-btn').click();
}

try {
  const pageA = await newReadyPage();
  const pageB = await newReadyPage();
  assert.equal((await readState(pageA)).sessions.length, 0, 'test context must start empty');

  // Two tabs opened from the same baseline add independent sessions on separate units.
  const [sessionA] = await Promise.all([startOn(pageA, 'p1'), startOn(pageB, 'p2')]);
  await waitState(pageA, 's.sessions.length === 2');
  let state = await readState(pageA);
  assert.equal(state.sessions.length, 2);
  assert.deepEqual(new Set(state.sessions.map(x => x.unit)), new Set(['p1', 'p2']));
  assert.equal(new Set(state.sessions.map(x => x.sessionNo)).size, 2, 'concurrent sessions must receive unique serial numbers');
  console.log('PASS independent concurrent session additions merge without losing either session or duplicating serials');

  const sessionB = state.sessions.find(x => x.unit === 'p2');
  // Different records edited in different tabs must both survive a rebase.
  await saveNote(pageA, sessionA.id, 'ملاحظة النافذة الأولى');
  await pageA.waitForTimeout(500);
  const afterNoteA = await readState(pageA);
  console.log('DEBUG first note persisted state:', JSON.stringify(afterNoteA.sessions.find(x => x.id === sessionA.id)));
  assert.equal(afterNoteA.sessions.find(x => x.id === sessionA.id).note, 'ملاحظة النافذة الأولى');
  await saveNote(pageB, sessionB.id, 'ملاحظة النافذة الثانية');
  await pageA.waitForTimeout(700);
  const debugA = await readState(pageA);
  const debugB = await readState(pageB);
  console.log('DEBUG after second-tab note save:', JSON.stringify({
    a: debugA.sessions.map(x => ({ id: x.id, unit: x.unit, note: x.note })),
    b: debugB.sessions.map(x => ({ id: x.id, unit: x.unit, note: x.note })),
    toast: await pageB.locator('#toast-msg').textContent().catch(() => ''),
    meta: await pageB.evaluate(() => localStorage.getItem('mood_ps_storage_meta_v1_test'))
  }));
  await waitState(pageA, "s.sessions.find(x => String(x.id) === '" + sessionA.id + "')?.note === 'ملاحظة النافذة الأولى' && s.sessions.find(x => String(x.id) === '" + sessionB.id + "')?.note === 'ملاحظة النافذة الثانية'");
  state = await readState(pageA);
  assert.equal(state.sessions.length, 2);
  assert.equal(state.sessions.find(x => x.id === sessionA.id).note, 'ملاحظة النافذة الأولى');
  assert.equal(state.sessions.find(x => x.id === sessionB.id).note, 'ملاحظة النافذة الثانية');
  console.log('PASS non-overlapping edits to separate sessions are merged and persisted');

  // Refresh tab B so the target record exists in its UI, then keep that baseline stale during the conflicting edit.
  await pageB.reload({ waitUntil: 'domcontentloaded' });
  await pageB.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });

  // Two different edits to the same field must stop the second writer safely.
  await saveNote(pageA, sessionA.id, 'تعديل متعارض من النافذة الأولى');
  await waitState(pageA, "s.sessions.find(x => String(x.id) === '" + sessionA.id + "')?.note === 'تعديل متعارض من النافذة الأولى'");
  await saveNote(pageB, sessionA.id, 'تعديل متعارض من النافذة الثانية');
  await pageB.waitForFunction(() => document.body.innerText.includes('تعديل متعارض') || document.body.innerText.includes('لم نعتمد هذا الحفظ'), null, { timeout: 10000 });
  await pageA.waitForTimeout(400);
  state = await readState(pageA);
  assert.equal(state.sessions.find(x => x.id === sessionA.id).note, 'تعديل متعارض من النافذة الأولى', 'conflicting stale write must not overwrite the latest committed value');
  assert.equal(state.sessions.length, 2);
  console.log('PASS same-field conflict is rejected without overwriting the latest committed value');

  await pageB.reload({ waitUntil: 'domcontentloaded' });
  await pageB.waitForFunction(() => window.__MOOD_STORAGE_READY__ === true, null, { timeout: 15000 });
  state = await readState(pageB);
  assert.equal(state.sessions.length, 2);
  assert.equal(state.sessions.find(x => x.id === sessionA.id).note, 'تعديل متعارض من النافذة الأولى');
  assert.equal(state.sessions.find(x => x.id === sessionB.id).note, 'ملاحظة النافذة الثانية');
  assert.deepEqual(errors, [], 'no uncaught browser errors during concurrent storage scenarios');
  console.log('PASS merged data and conflict winner survive reload; no uncaught browser errors');
} finally {
  await context.close();
  await browser.close();
}
