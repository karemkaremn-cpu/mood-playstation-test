from pathlib import Path
p = Path('_site/index.html')
s = p.read_text()
s = s.replace('      function confirmStartSession() {', '      async function confirmStartSession() {', 1)
needle = """        draftSession._submitting = true;
        try {
          const u = getUnit(draftSession.unit);
"""
replacement = """        draftSession._submitting = true;
        let rollbackState = null;
        let rollbackDraft = null;
        let rollbackSequence = null;
        try {
          rollbackState = clone(appState);
          rollbackDraft = clone(draftSession);
          rollbackSequence = safeStorageGet(SESSION_SEQ_KEY);
          const u = getUnit(draftSession.unit);
"""
if s.count(needle) != 1:
    raise SystemExit(f'Expected one start-session transaction entry, found {s.count(needle)}')
s = s.replace(needle, replacement)
old = """          draftSession = null;
          queueSave();
          syncHeader();
          renderSessions();
          autoScheduleSessionAlarmOnStart(u, selectedDevice, startTs, plannedVal);
        } catch (err) {
          if (draftSession) draftSession._submitting = false;
          showToast('تعذر بدء الجلسة');
        }
"""
new = """          const saved = await saveStateNow();
          if (!saved) {
            appState = rollbackState;
            draftSession = rollbackDraft;
            if (rollbackSequence == null) {
              try { localStorage.removeItem(SESSION_SEQ_KEY); } catch (err) {}
            } else {
              safeStorageSet(SESSION_SEQ_KEY, rollbackSequence);
            }
            if (draftSession) draftSession._submitting = false;
            syncHeader();
            renderSessions();
            renderStartDrawer();
            showToast('⚠️ لم يتم بدء الجلسة لأن حفظها على الجهاز لم ينجح. لم تُسجّل جلسة أو رقم جديد؛ حاول مرة أخرى.');
            return;
          }
          draftSession = null;
          syncHeader();
          renderSessions();
          autoScheduleSessionAlarmOnStart(u, selectedDevice, startTs, plannedVal);
        } catch (err) {
          if (rollbackState) appState = rollbackState;
          if (rollbackDraft) draftSession = rollbackDraft;
          if (rollbackSequence == null) {
            try { localStorage.removeItem(SESSION_SEQ_KEY); } catch (storageErr) {}
          } else if (rollbackSequence != null) {
            safeStorageSet(SESSION_SEQ_KEY, rollbackSequence);
          }
          if (draftSession) draftSession._submitting = false;
          syncHeader();
          renderSessions();
          renderStartDrawer();
          showToast('تعذر بدء الجلسة؛ لم يتم اعتمادها. حاول مرة أخرى.');
        }
"""
if s.count(old) != 1:
    raise SystemExit(f'Expected one start-session save block, found {s.count(old)}')

# Preserve the recovery-snapshot warning when the successful start action also
# shows its normal alarm-scheduling toast after the awaited durable save.
needle_counter = "      let saveInFlight = false;\n"
if s.count(needle_counter) != 1:
    raise SystemExit("Expected one save queue declaration")
s = s.replace(needle_counter, needle_counter + "      let recoveryBackupWarningCount = 0;\n")
old_warning = "            if (!backupsUpdated) showToast('تم حفظ البيانات الحالية، لكن تعذر تحديث إحدى النسخ الاحتياطية.');"
new_warning = """            if (!backupsUpdated) {
              recoveryBackupWarningCount += 1;
              showToast('تم حفظ البيانات الحالية، لكن تعذر تحديث إحدى النسخ الاحتياطية.');
            }"""
if s.count(old_warning) != 1:
    raise SystemExit("Expected one recovery backup warning")
s = s.replace(old_warning, new_warning)
old_save = """          const saved = await saveStateNow();
          if (!saved) {
            appState = rollbackState;"""
new_save = """          const backupWarningCountBeforeSave = recoveryBackupWarningCount;
          const saved = await saveStateNow();
          const recoveryBackupWarningOccurred = recoveryBackupWarningCount > backupWarningCountBeforeSave;
          if (!saved) {
            appState = rollbackState;"""
if s.count(old_save) != 1:
    raise SystemExit("Expected one awaited start-session save")
s = s.replace(old_save, new_save)
old_alarm = "          autoScheduleSessionAlarmOnStart(u, selectedDevice, startTs, plannedVal);"
new_alarm = """          autoScheduleSessionAlarmOnStart(u, selectedDevice, startTs, plannedVal);
          if (recoveryBackupWarningOccurred) {
            showToast('تم حفظ البيانات الحالية، لكن تعذر تحديث إحدى النسخ الاحتياطية.');
          }"""
if s.count(old_alarm) != 1:
    raise SystemExit("Expected one start-session alarm scheduling call")
s = s.replace(old_alarm, new_alarm)
p.write_text(s.replace(old, new))
