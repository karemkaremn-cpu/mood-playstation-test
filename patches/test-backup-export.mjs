import assert from 'node:assert/strict';
import { BrowserStorageRepository, BROWSER_KEYS } from '../_site/src/storage/browser-repository.js';
import { createBackupEnvelope, validateBackupEnvelope } from '../_site/src/backup/backup-envelope.js';

class MemoryStorage {
  #data = new Map();
  getItem(key) { return this.#data.has(key) ? this.#data.get(key) : null; }
  setItem(key, value) { this.#data.set(key, String(value)); }
  removeItem(key) { this.#data.delete(key); }
}

globalThis.location = { pathname: '/mood-playstation-test/' };
const storage = new MemoryStorage();
const repository = new BrowserStorageRepository(storage);
await repository.initialize();

const makeState = (workDate, ids) => ({
  workDate, lastAutoDateKey: workDate, nextSessionNumber: ids.length + 1,
  sessions: [], history: ids.map((id, index) => ({ id, startedAt: 1798156700000 + index, endedAt: 1798156800000 + index })),
  customers: []
});

await repository.saveBundle({
  state: makeState('2026-12-23', ['old-1', 'old-2']),
  inventory: [], offers: [], revision: 39
});

const latestState = makeState('2026-12-25', ['old-1', 'old-2', 'new-24', 'new-25']);
storage.setItem(BROWSER_KEYS.state, JSON.stringify(latestState));
storage.setItem(BROWSER_KEYS.inventory, '[]');
storage.setItem(BROWSER_KEYS.offers, '[]');
storage.setItem(BROWSER_KEYS.revision, JSON.stringify({ writer: 'test-tab', revision: 42, updatedAt: Date.now() }));

const bundle = await repository.loadBundle();
assert.equal(bundle.state.workDate, '2026-12-25');
assert.deepEqual(bundle.state.history.map(item => item.id), ['old-1', 'old-2', 'new-24', 'new-25']);

const first = await createBackupEnvelope(bundle);
const firstPayload = await validateBackupEnvelope(first);
assert.equal(firstPayload.revision, 42);
assert.equal(firstPayload.state.history.length, 4);
assert.equal(firstPayload.state.workDate, '2026-12-25');

const second = await createBackupEnvelope(await repository.loadBundle());
assert.deepEqual(second.payload, first.payload);
console.log('PASS backup export uses latest persisted workDate, history, and revision');
console.log('PASS repeated exports without intervening writes have identical payloads');
