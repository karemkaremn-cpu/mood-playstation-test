import assert from 'node:assert/strict';

globalThis.location = { pathname: '/mood-playstation-test/' };
const { BrowserStorageRepository, BROWSER_KEYS } = await import('../_site/src/storage/browser-repository.js');
const { createBackupEnvelope, validateBackupEnvelope, restoreBackupPayload, BACKUP_KEYS } = await import('../_site/src/backup/backup-envelope.js');
const { validateBusinessState } = await import('../_site/src/storage/validate-state.js');

let passed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log('PASS ' + name); }
  catch (error) { console.error('FAIL ' + name + ': ' + error.message); throw error; }
}
async function checkAsync(name, fn) {
  try { await fn(); passed++; console.log('PASS ' + name); }
  catch (error) { console.error('FAIL ' + name + ': ' + error.message); throw error; }
}
class MemoryStorage {
  data = new Map();
  failKey = null;
  getItem(key) { return this.data.has(key) ? this.data.get(key) : null; }
  setItem(key, value) { if (key === this.failKey) throw new Error('blocked:' + key); this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
}
const state = (date = '2026-12-24', ids = ['s1']) => ({
  workDate: date, lastAutoDateKey: date, nextSessionNumber: ids.length + 1,
  sessions: [{ id: 'active-1', sessionNo: 1, segments: [{ from: 1798156700000, to: null, mode: 'single', rate: 60 }], payments: [{ amount: 5 }] }],
  history: ids.map((id, i) => ({ id, sessionNo: i + 1, startedAt: 1798156700000 + i, endedAt: 1798156800000 + i })),
  customers: [], dailyClosures: []
});
const storage = new MemoryStorage();
const repo = new BrowserStorageRepository(storage);

check('test deployment uses isolated test storage keys', () => {
  assert.match(BROWSER_KEYS.state, /_test$/);
  assert.match(BACKUP_KEYS.state, /_test$/);
});
await checkAsync('repository initializes with storage', async () => { assert.equal(await repo.initialize(), repo); });
await checkAsync('missing primary state loads as null', async () => { assert.equal(await repo.loadBundle(), null); });
await checkAsync('first complete bundle save succeeds', async () => {
  const result = await repo.saveBundle({ state: state(), inventory: [], offers: [], revision: 0 });
  assert.equal(result.ok, true);
});
await checkAsync('saved state survives repository re-instantiation', async () => {
  const second = await new BrowserStorageRepository(storage).loadBundle();
  assert.equal(second.state.workDate, '2026-12-24');
});
await checkAsync('revision increments and writer identity is retained', async () => {
  const before = JSON.parse(storage.getItem(BROWSER_KEYS.revision));
  await repo.saveBundle({ state: state('2026-12-25'), inventory: [], offers: [], revision: 0 });
  const after = JSON.parse(storage.getItem(BROWSER_KEYS.revision));
  assert.equal(after.writer, before.writer);
  assert.ok(after.revision > before.revision);
});
await checkAsync('revision advances beyond a newer backup revision', async () => {
  const before = JSON.parse(storage.getItem(BROWSER_KEYS.revision));
  const result = await repo.saveBundle({ state: state(), inventory: [], offers: [], revision: before.revision + 20 });
  assert.equal(result.revision, before.revision + 21);
});
await checkAsync('malformed metadata is replaced with valid writer metadata', async () => {
  storage.setItem(BROWSER_KEYS.revision, '{bad');
  await repo.saveBundle({ state: state(), inventory: [], offers: [], revision: 4 });
  const meta = JSON.parse(storage.getItem(BROWSER_KEYS.revision));
  assert.ok(meta.writer);
  assert.ok(meta.revision >= 5);
});
await checkAsync('invalid state is rejected before writing', async () => {
  const before = storage.getItem(BROWSER_KEYS.state);
  await assert.rejects(() => repo.saveBundle({ state: { sessions: [] }, inventory: [], offers: [] }));
  assert.equal(storage.getItem(BROWSER_KEYS.state), before);
});
await checkAsync('non-array inventory is rejected', async () => {
  await assert.rejects(() => repo.saveBundle({ state: state(), inventory: {}, offers: [] }));
});
await checkAsync('non-array offers are rejected', async () => {
  await assert.rejects(() => repo.saveBundle({ state: state(), inventory: [], offers: {} }));
});
await checkAsync('failed state write preserves previous bundle', async () => {
  const before = storage.getItem(BROWSER_KEYS.state);
  storage.failKey = BROWSER_KEYS.state;
  await assert.rejects(() => repo.saveBundle({ state: state('2026-12-26'), inventory: [], offers: [] }));
  storage.failKey = null;
  assert.equal(storage.getItem(BROWSER_KEYS.state), before);
});
await checkAsync('failed inventory write rolls back preceding state write', async () => {
  const beforeState = storage.getItem(BROWSER_KEYS.state);
  const beforeInventory = storage.getItem(BROWSER_KEYS.inventory);
  storage.failKey = BROWSER_KEYS.inventory;
  await assert.rejects(() => repo.saveBundle({ state: state('2026-12-27'), inventory: [], offers: [] }));
  storage.failKey = null;
  assert.equal(storage.getItem(BROWSER_KEYS.state), beforeState);
  assert.equal(storage.getItem(BROWSER_KEYS.inventory), beforeInventory);
});
await checkAsync('failed offers write rolls back state and inventory', async () => {
  const beforeState = storage.getItem(BROWSER_KEYS.state);
  const beforeInventory = storage.getItem(BROWSER_KEYS.inventory);
  storage.failKey = BROWSER_KEYS.offers;
  await assert.rejects(() => repo.saveBundle({ state: state('2026-12-28'), inventory: [{ name: 'x' }], offers: [] }));
  storage.failKey = null;
  assert.equal(storage.getItem(BROWSER_KEYS.state), beforeState);
  assert.equal(storage.getItem(BROWSER_KEYS.inventory), beforeInventory);
});
await checkAsync('failed revision write rolls back all payload keys', async () => {
  const before = [BROWSER_KEYS.state, BROWSER_KEYS.inventory, BROWSER_KEYS.offers].map(k => storage.getItem(k));
  storage.failKey = BROWSER_KEYS.revision;
  await assert.rejects(() => repo.saveBundle({ state: state('2026-12-29'), inventory: [{ name: 'x' }], offers: [{ title: 'y' }] }));
  storage.failKey = null;
  assert.deepEqual([BROWSER_KEYS.state, BROWSER_KEYS.inventory, BROWSER_KEYS.offers].map(k => storage.getItem(k)), before);
});

const current = await repo.loadBundle();
const envelope = await createBackupEnvelope(current, { createdAt: '2026-12-24T12:00:00.000Z' });
await checkAsync('valid backup envelope round-trips', async () => {
  const payload = await validateBackupEnvelope(envelope);
  assert.equal(payload.state.workDate, current.state.workDate);
});
await checkAsync('tampered state is rejected by checksum', async () => {
  const bad = structuredClone(envelope); bad.payload.state.workDate = '2026-12-30';
  await assert.rejects(() => validateBackupEnvelope(bad));
});
await checkAsync('tampered revision is rejected by checksum', async () => {
  const bad = structuredClone(envelope); bad.payload.revision++;
  await assert.rejects(() => validateBackupEnvelope(bad));
});
await checkAsync('wrong backup format is rejected', async () => {
  await assert.rejects(() => validateBackupEnvelope({ ...envelope, format: 'other' }));
});
await checkAsync('wrong backup version is rejected', async () => {
  await assert.rejects(() => validateBackupEnvelope({ ...envelope, version: 99 }));
});
await checkAsync('missing inventory array is rejected', async () => {
  const bad = structuredClone(envelope); delete bad.payload.inventory;
  await assert.rejects(() => validateBackupEnvelope(bad));
});
await checkAsync('missing offers array is rejected', async () => {
  const bad = structuredClone(envelope); delete bad.payload.offers;
  await assert.rejects(() => validateBackupEnvelope(bad));
});
await checkAsync('invalid session sequence is rejected', async () => {
  const bad = structuredClone(envelope); bad.payload.sessionSequence = -1;
  await assert.rejects(() => validateBackupEnvelope(bad));
});
await checkAsync('restore commits valid payload and advances local revision', async () => {
  const payload = await validateBackupEnvelope(envelope);
  const result = await restoreBackupPayload(payload, { repository: repo, storage });
  assert.equal(result.ok, true);
  assert.ok(result.revision > payload.revision);
});
await checkAsync('restore writes session high-water mark', async () => {
  assert.equal(Number(storage.getItem(BACKUP_KEYS.sessionSequence)), Number(current.state.nextSessionNumber));
});
await checkAsync('invalid restore payload never calls repository save', async () => {
  let called = false;
  await assert.rejects(() => restoreBackupPayload({ state: {}, inventory: [], offers: [] }, {
    repository: { saveBundle: async () => { called = true; return { ok: true, revision: 1 }; } }, storage
  }));
  assert.equal(called, false);
});
await checkAsync('repository restore failure is surfaced', async () => {
  await assert.rejects(() => restoreBackupPayload({ state: state(), inventory: [], offers: [], revision: 0, sessionSequence: 2 }, {
    repository: { saveBundle: async () => { throw new Error('simulated commit failure'); } }, storage
  }));
});

check('invalid calendar workDate is rejected', () => { assert.equal(validateBusinessState({ ...state(), workDate: '2026-02-30' }).reason, 'invalid-work-date'); });
check('negative segment timestamp is rejected', () => { const x = state(); x.sessions[0].segments[0].from = -1; assert.equal(validateBusinessState(x).reason, 'invalid-segment'); });
check('negative session sequence is rejected', () => { assert.equal(validateBusinessState({ ...state(), nextSessionNumber: -3 }).reason, 'invalid-session-sequence'); });
check('zero session number is rejected', () => { const x = state(); x.sessions[0].sessionNo = 0; assert.equal(validateBusinessState(x).reason, 'invalid-session-number'); });
check('negative payment amount is rejected', () => { const x = state(); x.sessions[0].payments[0].amount = -5; assert.equal(validateBusinessState(x).reason, 'invalid-payments'); });
check('negative deferred collection amount is rejected', () => { const x = state(); x.sessions[0].collectionState = { deferredQueue: [{ amount: -5, remaining: 1, appearedAt: 1, dueAt: 2, immediateRemaining: 1 }] }; assert.equal(validateBusinessState(x).reason, 'invalid-deferred-queue'); });
check('valid state remains accepted', () => { assert.equal(validateBusinessState(state()).ok, true); });

check('malformed daily closure date and totals are rejected', () => {
  const x = state();
  x.dailyClosures = [{ workDate: '2026-02-30', closedAt: 1798156800000, summary: { invoices: 1, net: 5 } }];
  assert.equal(validateBusinessState(x).reason, 'invalid-daily-closures');
});
check('valid daily closure snapshot remains accepted', () => {
  const x = state();
  x.dailyClosures = [{ workDate: '2026-12-24', closedAt: 1798156800000, summary: { invoices: 1, sessionsRev: 100, net: 80 } }];
  assert.equal(validateBusinessState(x).ok, true);
});
check('malformed expense record is rejected rather than filtered', () => {
  const x = state(); x.expenses = [{ title: 'rent', amount: -5, time: 1798156800000 }];
  assert.equal(validateBusinessState(x).reason, 'invalid-expenses');
});
check('malformed menu item is rejected rather than filtered', () => {
  const x = state(); x.menu = [{ name: 'water', price: -5 }];
  assert.equal(validateBusinessState(x).reason, 'invalid-menu');
});
check('invalid historical financial value is rejected', () => {
  const x = state(); x.history[0].grand = -10;
  assert.equal(validateBusinessState(x).reason, 'invalid-history-values');
});
await checkAsync('repository refuses malformed daily closure without overwriting the last valid bundle', async () => {
  const before = storage.getItem(BROWSER_KEYS.state);
  const bad = state(); bad.dailyClosures = [{ workDate: 'not-a-date', closedAt: 1, summary: { net: 10 } }];
  await assert.rejects(() => repo.saveBundle({ state: bad, inventory: [], offers: [] }));
  assert.equal(storage.getItem(BROWSER_KEYS.state), before);
});

console.log('\n' + passed + ' focused assertions passed.');
