import { validateBusinessState } from './validate-state.js';

const IS_TEST_DEPLOYMENT = typeof location !== 'undefined' && /(?:^|\/)mood-playstation-test(?:\/|$)/.test(location.pathname);
const STORAGE_SUFFIX = IS_TEST_DEPLOYMENT ? 'test' : 'live';

export const BROWSER_KEYS = Object.freeze({
  state: `mood_ps_pro_v5_${STORAGE_SUFFIX}`,
  inventory: `mood_ps_inv_v1_${STORAGE_SUFFIX}`,
  offers: `mood_ps_offers_v1_${STORAGE_SUFFIX}`,
  revision: `mood_ps_storage_meta_v1_${STORAGE_SUFFIX}`
});

const parseArray = (raw, label) => {
  if (raw == null) return [];
  const value = JSON.parse(raw);
  if (!Array.isArray(value)) throw new Error(`Stored ${label} payload is not an array.`);
  return value;
};

export class BrowserStorageRepository {
  constructor(storage = globalThis.localStorage) { this.storage = storage; }
  async initialize() { if (!this.storage) throw new Error('Browser local storage is unavailable.'); return this; }
  async loadBundle() {
    const raw = this.storage.getItem(BROWSER_KEYS.state);
    if (raw == null) return null;
    const state = JSON.parse(raw);
    const valid = validateBusinessState(state);
    if (!valid.ok) throw new Error(`Browser state failed validation: ${valid.reason}`);
    const metaRaw = this.storage.getItem(BROWSER_KEYS.revision);
    let revision = 0;
    if (metaRaw) { try { revision = Number(JSON.parse(metaRaw).revision) || 0; } catch {} }
    return {
      state,
      inventory: parseArray(this.storage.getItem(BROWSER_KEYS.inventory), 'inventory'),
      offers: parseArray(this.storage.getItem(BROWSER_KEYS.offers), 'offers'),
      revision
    };
  }
  async saveBundle(bundle) {
    const valid = validateBusinessState(bundle?.state);
    if (!valid.ok) throw new Error(`Refusing invalid browser state: ${valid.reason}`);
    if (!Array.isArray(bundle.inventory) || !Array.isArray(bundle.offers)) throw new Error('Inventory and offers must be arrays.');
    const keys = Object.values(BROWSER_KEYS);
    const before = Object.fromEntries(keys.map(key => [key, this.storage.getItem(key)]));
    // Preserve the active persistence writer and advance beyond both the local
    // and backup revisions. This keeps the post-restore fencing metadata valid.
    let currentMeta = null;
    try {
      const rawMeta = before[BROWSER_KEYS.revision];
      if (rawMeta != null) currentMeta = JSON.parse(rawMeta);
    } catch { /* Invalid metadata is replaced with a fresh valid identity. */ }
    const currentRevision = Number(currentMeta?.revision);
    const backupRevision = Number(bundle.revision);
    const revision = Math.max(
      Number.isFinite(currentRevision) && currentRevision >= 0 ? currentRevision : 0,
      Number.isFinite(backupRevision) && backupRevision >= 0 ? backupRevision : 0
    ) + 1;
    const writer = typeof currentMeta?.writer === 'string' && currentMeta.writer
      ? currentMeta.writer
      : `browser-repository-${globalThis.crypto?.randomUUID?.() || Date.now()}`;
    try {
      this.storage.setItem(BROWSER_KEYS.state, JSON.stringify(bundle.state));
      this.storage.setItem(BROWSER_KEYS.inventory, JSON.stringify(bundle.inventory));
      this.storage.setItem(BROWSER_KEYS.offers, JSON.stringify(bundle.offers));
      this.storage.setItem(BROWSER_KEYS.revision, JSON.stringify({ writer, revision, updatedAt: Date.now() }));
      return { ok: true, revision };
    } catch (error) {
      for (const key of keys) {
        try { before[key] == null ? this.storage.removeItem(key) : this.storage.setItem(key, before[key]); } catch {}
      }
      throw error;
    }
  }
}
