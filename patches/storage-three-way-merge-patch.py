from pathlib import Path
p=Path('_site/index.html')
s=p.read_text()

anchor="      let activeOffers = loadOffers();\n"
insert=r'''      let activeOffers = loadOffers();
      // Three-way persistence base: the last bundle this tab loaded or committed.
      let persistenceBaseBundle = {
        state: clone(appState),
        inventory: clone(inventoryItems),
        offers: clone(activeOffers)
      };
'''
if s.count(anchor)!=1: raise SystemExit('Expected one activeOffers initialization anchor')
s=s.replace(anchor,insert,1)

anchor="      // Writes payloads first and the local meta last. The caller must hold the\n"
merge=r'''      function persistenceDeepEqual(a, b) {
        if (a === b) return true;
        if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
        try { return JSON.stringify(a) === JSON.stringify(b); } catch (err) { return false; }
      }

      function persistenceIsObject(value) {
        return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
      }

      function persistenceArrayIdentity(item) {
        if (!persistenceIsObject(item)) return null;
        if (item.id != null && String(item.id)) return 'id:' + String(item.id);
        if (item.from != null && Number.isFinite(Number(item.from))) return 'from:' + String(item.from);
        return null;
      }

      function mergePersistenceValue(base, latest, local, path) {
        if (path === 'state.nextSessionNumber') return Math.max(1, Number(base) || 1, Number(latest) || 1, Number(local) || 1);
        if (path === 'state.undo') return null;
        if (persistenceDeepEqual(local, base)) return clone(latest);
        if (persistenceDeepEqual(latest, base)) return clone(local);
        if (persistenceDeepEqual(latest, local)) return clone(latest);
        if (persistenceIsObject(base) && persistenceIsObject(latest) && persistenceIsObject(local)) {
          const result = {};
          const keys = new Set([...Object.keys(base), ...Object.keys(latest), ...Object.keys(local)]);
          keys.forEach((key) => {
            const bHas = Object.prototype.hasOwnProperty.call(base, key);
            const lHas = Object.prototype.hasOwnProperty.call(latest, key);
            const cHas = Object.prototype.hasOwnProperty.call(local, key);
            const childPath = path + '.' + key;
            if (!lHas && !cHas) return;
            if (!bHas) {
              if (lHas && cHas && !persistenceDeepEqual(latest[key], local[key])) {
                throw new Error('CONCURRENT_EDIT_CONFLICT:' + childPath);
              }
              result[key] = clone(lHas ? latest[key] : local[key]);
              return;
            }
            if (!lHas) {
              if (!persistenceDeepEqual(local[key], base[key])) throw new Error('CONCURRENT_EDIT_CONFLICT:' + childPath);
              return;
            }
            if (!cHas) {
              if (!persistenceDeepEqual(latest[key], base[key])) throw new Error('CONCURRENT_EDIT_CONFLICT:' + childPath);
              return;
            }
            result[key] = mergePersistenceValue(base[key], latest[key], local[key], childPath);
          });
          return result;
        }
        if (Array.isArray(base) && Array.isArray(latest) && Array.isArray(local)) {
          const all = [...base, ...latest, ...local];
          const ids = all.map(persistenceArrayIdentity);
          if (ids.some((id) => id == null)) throw new Error('CONCURRENT_EDIT_CONFLICT:' + path);
          const bMap = new Map(base.map((item) => [persistenceArrayIdentity(item), item]));
          const lMap = new Map(latest.map((item) => [persistenceArrayIdentity(item), item]));
          const cMap = new Map(local.map((item) => [persistenceArrayIdentity(item), item]));
          if (bMap.size !== base.length || lMap.size !== latest.length || cMap.size !== local.length) {
            throw new Error('CONCURRENT_EDIT_CONFLICT_DUPLICATE_ID:' + path);
          }
          const ordered = [...latest.map(persistenceArrayIdentity), ...local.map(persistenceArrayIdentity)];
          const result = [];
          [...new Set(ordered)].forEach((id) => {
            const bHas = bMap.has(id), lHas = lMap.has(id), cHas = cMap.has(id);
            if (!bHas) {
              if (lHas && cHas && !persistenceDeepEqual(lMap.get(id), cMap.get(id))) {
                throw new Error('CONCURRENT_EDIT_CONFLICT:' + path + '[' + id + ']');
              }
              result.push(clone(lHas ? lMap.get(id) : cMap.get(id)));
              return;
            }
            if (!lHas && !cHas) return;
            if (!lHas) {
              if (!persistenceDeepEqual(cMap.get(id), bMap.get(id))) throw new Error('CONCURRENT_EDIT_CONFLICT:' + path + '[' + id + ']');
              return;
            }
            if (!cHas) {
              if (!persistenceDeepEqual(lMap.get(id), bMap.get(id))) throw new Error('CONCURRENT_EDIT_CONFLICT:' + path + '[' + id + ']');
              return;
            }
            result.push(mergePersistenceValue(bMap.get(id), lMap.get(id), cMap.get(id), path + '[' + id + ']'));
          });
          return result;
        }
        throw new Error('CONCURRENT_EDIT_CONFLICT:' + path);
      }

      function syncPersistenceValueInPlace(target, source) {
        if (Array.isArray(target) && Array.isArray(source)) {
          const stable = target.every((item) => persistenceArrayIdentity(item) != null) &&
            source.every((item) => persistenceArrayIdentity(item) != null);
          if (stable) {
            const existing = new Map(target.map((item) => [persistenceArrayIdentity(item), item]));
            const next = source.map((item) => {
              const old = existing.get(persistenceArrayIdentity(item));
              return old ? syncPersistenceValueInPlace(old, item) : clone(item);
            });
            target.splice(0, target.length, ...next);
            return target;
          }
          target.splice(0, target.length, ...clone(source));
          return target;
        }
        if (persistenceIsObject(target) && persistenceIsObject(source)) {
          Object.keys(target).forEach((key) => { if (!Object.prototype.hasOwnProperty.call(source, key)) delete target[key]; });
          Object.keys(source).forEach((key) => {
            target[key] = (Array.isArray(target[key]) && Array.isArray(source[key])) ||
              (persistenceIsObject(target[key]) && persistenceIsObject(source[key]))
              ? syncPersistenceValueInPlace(target[key], source[key]) : clone(source[key]);
          });
          return target;
        }
        return clone(source);
      }

      function rebaseConcurrentSessionNumbers(baseState, latestState, localState, mergedState) {
        const baseIds = new Set((baseState.sessions || []).map((item) => String(item.id)));
        const latestIds = new Set((latestState.sessions || []).map((item) => String(item.id)));
        const baseHistoryIds = new Set((baseState.history || []).map((item) => String(item.id)));
        const latestHistoryIds = new Set((latestState.history || []).map((item) => String(item.id)));
        const baseSessionNumbers = new Set((baseState.sessions || []).map((item) => Number(item.sessionNo)).filter((n) => Number.isSafeInteger(n) && n > 0));
        const latestNumbers = new Set([
          ...(latestState.sessions || []).map((item) => Number(item.sessionNo)),
          ...(latestState.history || []).filter((item) => item.kind !== 'sale').map((item) => Number(item.sessionNo))
        ].filter((n) => Number.isSafeInteger(n) && n > 0));
        let next = Math.max(1, Number(latestState.nextSessionNumber) || 1,
          Number(mergedState.nextSessionNumber) || 1,
          ...[...latestNumbers].map((n) => n + 1));
        const allocate = () => { while (latestNumbers.has(next)) next += 1; const value = next++; latestNumbers.add(value); return value; };
        (mergedState.sessions || []).forEach((session) => {
          const id = String(session.id);
          const number = Number(session.sessionNo);
          if (!baseIds.has(id) && !latestIds.has(id) && latestNumbers.has(number)) session.sessionNo = allocate();
        });
        (localState.history || []).forEach((localEntry) => {
          const id = String(localEntry.id);
          if (baseHistoryIds.has(id) || latestHistoryIds.has(id) || localEntry.kind === 'sale') return;
          const mergedEntry = (mergedState.history || []).find((item) => String(item.id) === id);
          if (!mergedEntry) return;
          const number = Number(mergedEntry.sessionNo);
          const completedBaseSession = baseSessionNumbers.has(number) &&
            !(mergedState.sessions || []).some((item) => Number(item.sessionNo) === number);
          if (!completedBaseSession && latestNumbers.has(number)) mergedEntry.sessionNo = allocate();
          else latestNumbers.add(number);
        });
        const allNumbers = [
          ...(mergedState.sessions || []).map((item) => Number(item.sessionNo)),
          ...(mergedState.history || []).filter((item) => item.kind !== 'sale').map((item) => Number(item.sessionNo))
        ].filter((n) => Number.isSafeInteger(n) && n > 0);
        if (new Set(allNumbers).size !== allNumbers.length) throw new Error('CONCURRENT_SESSION_NUMBER_COLLISION');
        mergedState.nextSessionNumber = Math.max(next, Number(mergedState.nextSessionNumber) || 1);
      }

      function storedPayloadsMatchPersistenceBase() {
        try {
          const stateRaw = window.localStorage.getItem(STORAGE_KEY);
          const inventoryRaw = window.localStorage.getItem(INV_KEY);
          const offersRaw = window.localStorage.getItem(OFFERS_KEY);
          if (stateRaw == null) return false;
          return persistenceDeepEqual(JSON.parse(stateRaw), persistenceBaseBundle.state) &&
            persistenceDeepEqual(inventoryRaw == null ? [] : JSON.parse(inventoryRaw), persistenceBaseBundle.inventory) &&
            persistenceDeepEqual(offersRaw == null ? [] : JSON.parse(offersRaw), persistenceBaseBundle.offers);
        } catch (err) { return false; }
      }

      function writeSnapshotWithSafeMerge(snapshot, authoritativeMeta) {
        const localMeta = readLocalStorageMeta();
        const localBaseMatches = storageMetaMatchesBase(localMeta);
        // IndexedDB stores only a revision fence, not the business payload. If its
        // fence is ahead while localStorage still exactly matches this tab's loaded
        // base, reconcile above that fence instead of permanently rejecting edits.
        const authoritativeFenceAhead = Boolean(authoritativeMeta && authoritativeMeta.valid &&
          (authoritativeMeta.revision > localMeta.revision ||
            (authoritativeMeta.revision === localMeta.revision && authoritativeMeta.writer !== localMeta.writer)));
        const canReconcileFence = !staleStorageTab && localBaseMatches &&
          authoritativeFenceAhead && storedPayloadsMatchPersistenceBase();
        const needsRebase = staleStorageTab || !localBaseMatches || canReconcileFence;
        let payloads = [
          { key: STORAGE_KEY, value: snapshot.state },
          { key: INV_KEY, value: snapshot.inventory },
          { key: OFFERS_KEY, value: snapshot.offers }
        ];
        let mergedBundle = null;
        if (needsRebase) {
          if (localMeta.unavailable || (localMeta.present && !localMeta.valid)) {
            return { ok: false, reason: 'conflict' };
          }
          if (authoritativeMeta) {
            if (!authoritativeMeta.valid) return { ok: false, reason: 'conflict' };
            const exactAuthoritativeMatch = authoritativeMeta.writer === localMeta.writer &&
              authoritativeMeta.revision === localMeta.revision;
            // A restored or legacy localStorage snapshot can legitimately be ahead
            // of the IndexedDB fence. validateStorageBase already permits this
            // one-way upgrade; the merge gate must apply the same rule.
            const legacyLocalNewer = authoritativeMeta.revision < localMeta.revision;
            if (!exactAuthoritativeMatch && !legacyLocalNewer && !canReconcileFence) {
              return { ok: false, reason: 'conflict' };
            }
          }
          try {
            const latestStateRaw = window.localStorage.getItem(STORAGE_KEY);
            const latestInventoryRaw = window.localStorage.getItem(INV_KEY);
            const latestOffersRaw = window.localStorage.getItem(OFFERS_KEY);
            if (latestStateRaw == null) throw new Error('Missing latest state payload');
            const latestState = JSON.parse(latestStateRaw);
            const latestInventory = latestInventoryRaw == null ? [] : JSON.parse(latestInventoryRaw);
            const latestOffers = latestOffersRaw == null ? [] : JSON.parse(latestOffersRaw);
            if (!isRecoverablePayload(STORAGE_KEY, latestStateRaw) || !Array.isArray(latestInventory) || !Array.isArray(latestOffers)) {
              throw new Error('Latest stored payload failed validation');
            }
            const localBundle = { state: JSON.parse(snapshot.state), inventory: JSON.parse(snapshot.inventory), offers: JSON.parse(snapshot.offers) };
            mergedBundle = {
              state: mergePersistenceValue(persistenceBaseBundle.state, latestState, localBundle.state, 'state'),
              inventory: mergePersistenceValue(persistenceBaseBundle.inventory, latestInventory, localBundle.inventory, 'inventory'),
              offers: mergePersistenceValue(persistenceBaseBundle.offers, latestOffers, localBundle.offers, 'offers')
            };
            rebaseConcurrentSessionNumbers(persistenceBaseBundle.state, latestState, localBundle.state, mergedBundle.state);
            payloads = [
              { key: STORAGE_KEY, value: JSON.stringify(mergedBundle.state) },
              { key: INV_KEY, value: JSON.stringify(mergedBundle.inventory) },
              { key: OFFERS_KEY, value: JSON.stringify(mergedBundle.offers) }
            ];
            localStorageRevision = localMeta.revision;
            localStorageBaseWriter = localMeta.writer;
            staleStorageTab = false;
          } catch (err) {
            console.warn('[Mood storage merge rejected]', err && err.message);
            staleStorageTab = true;
            showToast('⚠️ يوجد تعديل متعارض على نفس البيانات أو تعذر التحقق من النسخة الأحدث. لم نعتمد هذا الحفظ؛ بيانات النسخة الأحدث محفوظة.');
            return { ok: false, reason: 'merge-conflict' };
          }
        }
        const result = writeStoragePayloads(payloads, authoritativeMeta, true, canReconcileFence);
        if (result && result.ok) {
          const committed = mergedBundle || {
            state: JSON.parse(snapshot.state), inventory: JSON.parse(snapshot.inventory), offers: JSON.parse(snapshot.offers)
          };
          persistenceBaseBundle = clone(committed);
          if (mergedBundle) {
            syncPersistenceValueInPlace(appState, mergedBundle.state);
            inventoryItems = syncPersistenceValueInPlace(inventoryItems, mergedBundle.inventory);
            activeOffers = syncPersistenceValueInPlace(activeOffers, mergedBundle.offers);
            safeStorageSet(SESSION_SEQ_KEY, String(mergedBundle.state.nextSessionNumber || 1));
          }
        }
        return result;
      }

'''
if s.count(anchor)!=1: raise SystemExit('Expected write payloads comment anchor')
s=s.replace(anchor,merge+anchor,1)

old="""                result = await runWithPersistenceLock((authoritativeMeta) => writeStoragePayloads([
                  { key: STORAGE_KEY, value: snapshot.state },
                  { key: INV_KEY, value: snapshot.inventory },
                  { key: OFFERS_KEY, value: snapshot.offers }
                ], authoritativeMeta, true));"""
new="""                result = await runWithPersistenceLock((authoritativeMeta) =>
                  writeSnapshotWithSafeMerge(snapshot, authoritativeMeta)
                );"""
if s.count(old)!=1: raise SystemExit('Expected one save queue storage write block')
s=s.replace(old,new,1)


# A higher IndexedDB fence can be reconciled only when localStorage is still
# byte-for-byte equivalent to the state this tab loaded. Keep the fence monotonic.
signature_old = "      function writeStoragePayloads(payloads, authoritativeMeta, preserveBackups) {"
signature_new = "      function writeStoragePayloads(payloads, authoritativeMeta, preserveBackups, allowFenceReconcile = false) {"
if s.count(signature_old) != 1:
    raise SystemExit("Expected one writeStoragePayloads signature")
s = s.replace(signature_old, signature_new, 1)
validation_old = "          const validation = validateStorageBase(authoritativeMeta);"
validation_new = "          const validation = validateStorageBase(allowFenceReconcile ? null : authoritativeMeta);"
if s.count(validation_old) != 1:
    raise SystemExit("Expected one writeStoragePayloads validation call")
s = s.replace(validation_old, validation_new, 1)
revision_old = "          const nextRevision = localStorageRevision + 1;"
revision_new = "          const nextRevision = Math.max(localStorageRevision, allowFenceReconcile ? (Number(authoritativeMeta && authoritativeMeta.revision) || 0) : 0) + 1;"
if s.count(revision_old) != 1:
    raise SystemExit("Expected one writeStoragePayloads revision calculation")
s = s.replace(revision_old, revision_new, 1)

p.write_text(s)
print('Applied safe three-way storage merge patch.')
