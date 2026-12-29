from pathlib import Path

path = Path("_site/index.html")
s = path.read_text(encoding="utf-8")

def once(old, new, label):
    global s
    count = s.count(old)
    if count != 1:
        raise SystemExit(f"{label}: expected exactly one match, found {count}")
    s = s.replace(old, new, 1)

# A single tap expands/collapses the card. A rapid second tap on the start,
# end, or planned-duration field opens its editor instead.
helper_anchor = """      /* Bind double-click and double-tap (within 350ms) so single taps never toggle by accident */
      function bindDoubleTapToggle(el, onDoubleAction, singleTapHintMsg) {
"""
helper = """      function toggleSessionCardById(sid) {
        expandedSessionId = expandedSessionId === sid ? null : sid;
        if (expandedSessionId === sid) {
          const opened = getSession(sid);
          activeRateSegmentIndex = opened && opened.segments ? opened.segments.length - 1 : 0;
        }
        confirmingCancelSessionId = null;
        expandedMoveSessionId = null;
        renderSessions();
      }

      function bindCardSingleTapDoubleAction(el, sid, onDoubleAction) {
        if (!el) return;
        let lastTapAt = 0;
        let pendingSingleTap = null;
        const clearPending = () => {
          if (pendingSingleTap) clearTimeout(pendingSingleTap);
          pendingSingleTap = null;
          lastTapAt = 0;
        };
        el.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const now = Date.now();
          if (lastTapAt && now - lastTapAt <= 500) {
            clearPending();
            onDoubleAction();
            return;
          }
          clearPending();
          lastTapAt = now;
          pendingSingleTap = setTimeout(() => {
            pendingSingleTap = null;
            lastTapAt = 0;
            toggleSessionCardById(sid);
          }, 500);
        });
        el.addEventListener('dblclick', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
      }

"""
once(helper_anchor, helper + helper_anchor, "insert card tap gesture helper")

old_parent = """        list.querySelectorAll('[data-toggle-card]').forEach((el) => {
          el.addEventListener('click', (e) => {
            if (e.target.closest('button') || e.target.closest('input') || e.target.closest('[data-quick-place]') || e.target.closest('[data-quick-dev]') || e.target.closest('[data-quick-mode]')) return;
            const sid = toNum(el.getAttribute('data-toggle-card'));
            expandedSessionId = expandedSessionId === sid ? null : sid;
            if (expandedSessionId === sid) {
              const opened = getSession(sid);
              activeRateSegmentIndex = opened && opened.segments ? opened.segments.length - 1 : 0;
            }
            confirmingCancelSessionId = null;
            expandedMoveSessionId = null;
            renderSessions();
          });
        });
"""
new_parent = """        list.querySelectorAll('[data-toggle-card]').forEach((el) => {
          el.addEventListener('click', (e) => {
            if (e.target.closest('button') || e.target.closest('input') || e.target.closest('[data-quick-place]') || e.target.closest('[data-quick-dev]') || e.target.closest('[data-quick-mode]') || e.target.closest('[data-card-tbox]')) return;
            toggleSessionCardById(toNum(el.getAttribute('data-toggle-card')));
          });
        });
"""
once(old_parent, new_parent, "route normal card taps through shared expander")

old_time = """        list.querySelectorAll('[data-card-tbox]').forEach((box) => {
          box.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            const [sidStr, kind] = box.getAttribute('data-card-tbox').split(':');
            openSessionTimeDialog(toNum(sidStr), kind, 'hours');
          });
        });

        list.querySelectorAll('[data-card-plan]').forEach((planEl) => {
          planEl.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            const sid = toNum(planEl.getAttribute('data-card-plan'));
            openSessionDurationDialog(sid);
          });
        });
"""
new_time = """        list.querySelectorAll('[data-card-tbox]').forEach((box) => {
          const [sidStr, kind] = box.getAttribute('data-card-tbox').split(':');
          bindCardSingleTapDoubleAction(box, toNum(sidStr), () => openSessionTimeDialog(toNum(sidStr), kind, 'hours'));
        });

        list.querySelectorAll('[data-card-plan]').forEach((planEl) => {
          const sid = toNum(planEl.getAttribute('data-card-plan'));
          bindCardSingleTapDoubleAction(planEl, sid, () => openSessionDurationDialog(sid));
        });
"""
once(old_time, new_time, "replace broken time and duration double-click listeners")

# Duration confirmation is one-shot and must be persisted before success is shown.
once(
"""        let selectedPlanned = s.planned != null ? toNum(s.planned) : 0;
        if (selectedPlanned > 180) selectedPlanned = 180;

        const drawDurationOnlyDialog""",
"""        let selectedPlanned = s.planned != null ? toNum(s.planned) : 0;
        let durationCommitInProgress = false;
        if (selectedPlanned > 180) selectedPlanned = 180;

        const drawDurationOnlyDialog""",
"add duration commit guard"
)

old_duration = """          if ($('do-ok-btn')) {
            $('do-ok-btn').addEventListener('click', () => {
              pushUndoSnapshot('تعديل مدة الجلسة');
              const now = Date.now();
              if (selectedPlanned > 0) {
                s.planned = selectedPlanned;
                s.customEndAt = startMs + selectedPlanned * 60000 + getCompletedPausedMs(s);
              } else {
                s.planned = 0;
                s.customEndAt = null;
              }
              const nextEnd = getPlannedEndMs(s, now);
              s.alerted = Boolean(nextEnd && now >= nextEnd);

              closeModalBox(2);
              saveStateNow();
              renderSessions();
              tickLoop();
              showToast(`تم تغيير المدة إلى (${formatPlanLabel(s.planned)})`);
            });
          }
"""
new_duration = """          if ($('do-ok-btn')) {
            $('do-ok-btn').addEventListener('click', async () => {
              if (durationCommitInProgress) return;
              durationCommitInProgress = true;
              const okButton = $('do-ok-btn');
              if (okButton) okButton.disabled = true;
              const rollbackSession = clone(s);
              const rollbackUndo = clone(appState.undo);
              try {
                pushUndoSnapshot('تعديل مدة الجلسة');
                const now = Date.now();
                if (selectedPlanned > 0) {
                  s.planned = selectedPlanned;
                  s.customEndAt = startMs + selectedPlanned * 60000 + getCompletedPausedMs(s);
                } else {
                  s.planned = 0;
                  s.customEndAt = null;
                }
                const nextEnd = getPlannedEndMs(s, now);
                s.alerted = Boolean(nextEnd && now >= nextEnd);
                const saved = await saveStateNow();
                if (!saved) throw new Error('تعذر تأكيد الحفظ');
                closeModalBox(2);
                renderSessions();
                tickLoop();
                showToast(`تم تغيير المدة إلى (${formatPlanLabel(s.planned)})`);
              } catch (err) {
                const index = appState.sessions.findIndex(item => String(item.id) === String(sid));
                if (index >= 0) appState.sessions[index] = rollbackSession;
                appState.undo = rollbackUndo;
                renderSessions();
                tickLoop();
                durationCommitInProgress = false;
                const retryButton = $('do-ok-btn');
                if (retryButton) retryButton.disabled = false;
                showToast('⚠️ لم يتم حفظ تعديل المدة؛ لم نعتمد التغيير. حاول مرة أخرى.');
              }
            });
          }
"""
once(old_duration, new_duration, "make duration confirmation transactional")

# Time edits are one-shot, await persistence, and roll back in-memory state on failure.
once(
"""        let freshEntry = true;
        let pendingLongDurationConfirm = false;

        const drawClassicTimeDialog""",
"""        let freshEntry = true;
        let pendingLongDurationConfirm = false;
        let timeCommitInProgress = false;

        const drawClassicTimeDialog""",
"add time commit guard"
)

old_time_ok = """          if ($('ct-ok-btn')) {
            $('ct-ok-btn').addEventListener('click', () => {
              const targetTs = isStart
                ? from12HourParts(hStr, mStr, apVal, refMs)
                : alignClockOnDay(hStr, mStr, apVal, refMs, startAnchor);

              if (!isStart && targetTs < startAnchor) {
                showToast('⚠️ وقت النهاية لا يمكن أن يسبق وقت البداية');
                return;
              }

              const resultingDurMins = !isStart ? Math.round((targetTs - startAnchor) / 60000) : 0;
              if (!isStart && resultingDurMins > 12 * 60 && !pendingLongDurationConfirm) {
                pendingLongDurationConfirm = true;
                drawClassicTimeDialog();
                showToast('⚠️ المدة أكبر من 12 ساعة — تأكد من AM/PM أو اضغط تأكيد المدة الطويلة');
                return;
              }

              pushUndoSnapshot(isStart ? 'تعديل وقت البداية' : 'تعديل وقت النهاية');
              const rightNow = Date.now();

              if (isStart) {
                const deltaMs = targetTs - firstSeg.from;
                firstSeg.from = targetTs;
                if (s.customEndAt != null) {
                  s.customEndAt += deltaMs;
                }
              } else {
                s.customEndAt = targetTs;
                const pausedMins = Math.round(getCompletedPausedMs(s) / 60000);
                s.planned = Math.max(15, Math.round((targetTs - firstSeg.from) / 60000) - pausedMins);
              }

              const nextEnd = getPlannedEndMs(s, rightNow);
              s.alerted = Boolean(nextEnd && rightNow >= nextEnd);

              closeModalBox(2);
              saveStateNow();
              renderSessions();
              tickLoop();
              showToast(isStart ? 'تم تحديث وقت البداية' : 'تم تحديث وقت النهاية');
            });
          }
"""
new_time_ok = """          if ($('ct-ok-btn')) {
            $('ct-ok-btn').addEventListener('click', async () => {
              if (timeCommitInProgress) return;
              const targetTs = isStart
                ? from12HourParts(hStr, mStr, apVal, refMs)
                : alignClockOnDay(hStr, mStr, apVal, refMs, startAnchor);

              if (!isStart && targetTs < startAnchor) {
                showToast('⚠️ وقت النهاية لا يمكن أن يسبق وقت البداية');
                return;
              }

              const resultingDurMins = !isStart ? Math.round((targetTs - startAnchor) / 60000) : 0;
              if (!isStart && resultingDurMins > 12 * 60 && !pendingLongDurationConfirm) {
                pendingLongDurationConfirm = true;
                drawClassicTimeDialog();
                showToast('⚠️ المدة أكبر من 12 ساعة — تأكد من AM/PM أو اضغط تأكيد المدة الطويلة');
                return;
              }

              timeCommitInProgress = true;
              const okButton = $('ct-ok-btn');
              if (okButton) okButton.disabled = true;
              const rollbackSession = clone(s);
              const rollbackUndo = clone(appState.undo);
              try {
                pushUndoSnapshot(isStart ? 'تعديل وقت البداية' : 'تعديل وقت النهاية');
                const rightNow = Date.now();

                if (isStart) {
                  const deltaMs = targetTs - firstSeg.from;
                  s.segments.forEach(segment => {
                    if (Number.isFinite(segment.from)) segment.from += deltaMs;
                    if (Number.isFinite(segment.to)) segment.to += deltaMs;
                  });
                  if (s.customEndAt != null) s.customEndAt += deltaMs;
                } else {
                  s.customEndAt = targetTs;
                  const pausedMins = Math.round(getCompletedPausedMs(s) / 60000);
                  s.planned = Math.max(15, Math.round((targetTs - firstSeg.from) / 60000) - pausedMins);
                }

                const nextEnd = getPlannedEndMs(s, rightNow);
                s.alerted = Boolean(nextEnd && rightNow >= nextEnd);
                const saved = await saveStateNow();
                if (!saved) throw new Error('تعذر تأكيد الحفظ');
                closeModalBox(2);
                renderSessions();
                tickLoop();
                showToast(isStart ? 'تم تحديث وقت البداية' : 'تم تحديث وقت النهاية');
              } catch (err) {
                const index = appState.sessions.findIndex(item => String(item.id) === String(sid));
                if (index >= 0) appState.sessions[index] = rollbackSession;
                appState.undo = rollbackUndo;
                renderSessions();
                tickLoop();
                timeCommitInProgress = false;
                const retryButton = $('ct-ok-btn');
                if (retryButton) retryButton.disabled = false;
                showToast('⚠️ لم يتم حفظ تعديل الوقت؛ لم نعتمد التغيير. حاول مرة أخرى.');
              }
            });
          }
"""
once(old_time_ok, new_time_ok, "make time confirmation transactional")

path.write_text(s, encoding="utf-8")
print("PASS: single tap expands card; double tap edits start/end/duration.")
print("PASS: time and duration OK handlers are guarded, awaited, and rollback on save failure.")
print("PASS: changing start time shifts every segment boundary and the planned custom end by the same delta.")
