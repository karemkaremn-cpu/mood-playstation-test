from pathlib import Path

path = Path('_site/index.html')
s = path.read_text()

def once(old, new, label):
    global s
    n = s.count(old)
    if n != 1:
        raise SystemExit(f'{label}: expected exactly one match, found {n}')
    s = s.replace(old, new, 1)

once(
"""      function rollbackStorageWrite(previous) {
        if (!previous) return false;
        return [STORAGE_KEY, INV_KEY, OFFERS_KEY, STORAGE_META_KEY]
          .map((key) => restoreStorageRaw(key, previous[key]))
          .every(Boolean);
      }
""",
"""      function rollbackStorageWrite(previous) {
        if (!previous) return false;
        return Object.keys(previous)
          .map((key) => restoreStorageRaw(key, previous[key]))
          .every(Boolean);
      }
""",
'generalize rollback keys')

once(
"""      function saveStateNow() {
        if (statePrimaryNeedsRecovery) {
""",
"""      let backupRestoreInProgress = false;
      function saveStateNow() {
        if (backupRestoreInProgress) return Promise.resolve(false);
        if (statePrimaryNeedsRecovery) {
""",
'block saves during restore')

marker = """          if ($('mood-backup-import') && $('mood-backup-file')) {
"""
restore_helper = r'''          async function waitForPendingSavesToFinish() {
            const deadline = Date.now() + 15000;
            while (saveInFlight || pendingSaveSnapshot) {
              if (Date.now() > deadline) throw new Error('تعذر انتظار انتهاء عملية الحفظ السابقة؛ لم نبدأ الاستعادة.');
              await new Promise(resolve => setTimeout(resolve, 20));
            }
          }

          async function commitBackupRestore(payload) {
            if (!payload || !payload.state || !Array.isArray(payload.inventory) || !Array.isArray(payload.offers)) {
              throw new Error('بيانات النسخة غير مكتملة؛ لم تتم الاستعادة.');
            }
            backupRestoreInProgress = true;
            try {
              await waitForPendingSavesToFinish();
              const repository = window.__MOOD_STORAGE_REPOSITORY__;
              if (!window.__MOOD_STORAGE_READY__ || !repository) throw new Error('التخزين لم يكتمل تشغيله بعد.');

              // Native SQLite is authoritative on native builds and commits the bundle transactionally.
              if (window.__MOOD_NATIVE_SQLITE__) {
                const committed = await repository.saveBundle({
                  state: payload.state, inventory: payload.inventory, offers: payload.offers,
                  revision: Number(payload.revision) || 0
                });
                if (!committed || committed.ok !== true) throw new Error('لم تؤكد قاعدة البيانات نجاح الاستعادة.');
                try { window.localStorage.setItem(SESSION_SEQ_KEY, String(Math.max(Number(payload.sessionSequence) || 0, Number(payload.state.nextSessionNumber) || 0))); } catch (err) {}
                return { ok: true, revision: committed.revision };
              }

              // Browser restore must commit the same localStorage + IndexedDB fence used by normal saves.
              const keys = [STORAGE_KEY, INV_KEY, OFFERS_KEY, STORAGE_META_KEY, SESSION_SEQ_KEY,
                STORAGE_KEY + '_recovery_backup', INV_KEY + '_recovery_backup', OFFERS_KEY + '_recovery_backup'];
              const writeRestore = (authoritativeMeta) => {
                if (staleStorageTab) return { ok: false, reason: 'stale' };
                const previous = {};
                try {
                  keys.forEach(key => { previous[key] = window.localStorage.getItem(key); });
                  if ((previous[STORAGE_KEY] != null && isRecoverablePayload(STORAGE_KEY, previous[STORAGE_KEY]) && !preserveRecoveryBackup(STORAGE_KEY, previous[STORAGE_KEY])) ||
                      (previous[INV_KEY] != null && isRecoverablePayload(INV_KEY, previous[INV_KEY]) && !preserveRecoveryBackup(INV_KEY, previous[INV_KEY])) ||
                      (previous[OFFERS_KEY] != null && isRecoverablePayload(OFFERS_KEY, previous[OFFERS_KEY]) && !preserveRecoveryBackup(OFFERS_KEY, previous[OFFERS_KEY]))) {
                    throw new Error('تعذر حفظ نسخة الاسترداد السابقة؛ أوقفنا الاستعادة دون استبدال البيانات الحالية.');
                  }
                  const localMeta = readLocalStorageMeta();
                  const authRevision = authoritativeMeta && authoritativeMeta.valid ? authoritativeMeta.revision : 0;
                  const localRevision = localMeta && localMeta.valid ? localMeta.revision : 0;
                  const backupRevision = Number(payload.revision);
                  const nextRevision = Math.max(authRevision, localRevision,
                    Number.isSafeInteger(backupRevision) && backupRevision >= 0 ? backupRevision : 0) + 1;
                  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload.state));
                  window.localStorage.setItem(INV_KEY, JSON.stringify(payload.inventory));
                  window.localStorage.setItem(OFFERS_KEY, JSON.stringify(payload.offers));
                  window.localStorage.setItem(SESSION_SEQ_KEY, String(Math.max(
                    Number(payload.sessionSequence) || 0, Number(payload.state.nextSessionNumber) || 0, 1
                  )));
                  window.localStorage.setItem(STORAGE_META_KEY, JSON.stringify({ writer: TAB_ID, revision: nextRevision, updatedAt: Date.now() }));
                  return { ok: true, nextRevision, previous };
                } catch (error) {
                  if (Object.keys(previous).length) rollbackStorageWrite(previous);
                  return { ok: false, reason: 'restore-write-failed', error };
                }
              };

              const committed = await runWithPersistenceLock(writeRestore);
              if (!committed) {
                throw new Error(staleStorageTab
                  ? 'هذه النافذة أصبحت قديمة بسبب نافذة أخرى؛ افتح أحدث نسخة قبل الاستعادة.'
                  : 'تعذر تثبيت الاستعادة في التخزين المحلي وIndexedDB؛ لم نعتمد الاستعادة.');
              }
              return { ok: true, revision: localStorageRevision };
            } finally {
              backupRestoreInProgress = false;
            }
          }

'''
once(marker, restore_helper + marker, 'insert transactional restore helper')

once(
"""                const repository = window.__MOOD_STORAGE_REPOSITORY__;
                if (!window.__MOOD_STORAGE_READY__ || !repository) throw new Error('التخزين لم يكتمل تشغيله بعد.');
                if (!await saveStateNow()) throw new Error('تعذر تأكيد حفظ الحالة الحالية؛ أوقفنا الاستعادة لحماية البيانات.');
                const restored = await restoreBackupPayload(payload, { repository, storage: window.localStorage });
""",
"""                const restored = await commitBackupRestore(payload);
""",
'replace old restore path')

s = s.replace(
"import { createBackupEnvelope, downloadBackupFile, readBackupFile, restoreBackupPayload } from \"./src/backup/backup-envelope.js\";",
"import { createBackupEnvelope, downloadBackupFile, readBackupFile } from \"./src/backup/backup-envelope.js\";"
)
path.write_text(s)
print('Applied guarded transactional restore patch to _site/index.html')
