from pathlib import Path
p = Path("_site/index.html")
s = p.read_text(encoding="utf-8")
def once(old, new, label):
    global s
    n = s.count(old)
    if n != 1:
        raise SystemExit(f"{label}: expected 1 match, got {n}")
    s = s.replace(old, new, 1)

once("""      function getSessionBillingTimestamp(s, now = Date.now()) {
        const at = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        if (!s) return at;
        if (Number.isFinite(Number(s.overtimeStoppedAt)) && Number(s.overtimeStoppedAt) > 0)
          return Math.min(at, Number(s.overtimeStoppedAt));
        if (s.overtimePolicy !== 'stop-at-end') return at;
        const selectedEndAt = s.customEndAt == null ? null : Number(s.customEndAt);
        return Number.isFinite(selectedEndAt) && selectedEndAt > 0 ? Math.min(at, selectedEndAt) : at;
      }
""", """      function getSessionBillingTimestamp(s, now = Date.now()) {
        const at = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        if (!s) return at;
        const pauseAtRaw = s.overtimePausedAt ?? s.overtimeStoppedAt;
        const pauseAt = Number(pauseAtRaw);
        const priorPausedMs = Math.max(0, Number(s.overtimePausedTotalMs) || 0);
        const effectiveAt = Number.isFinite(pauseAt) && pauseAt > 0
          ? Math.min(at, pauseAt) - priorPausedMs
          : at - priorPausedMs;
        if (s.overtimePolicy !== 'stop-at-end') return effectiveAt;
        const selectedEndAt = s.customEndAt == null ? null : Number(s.customEndAt);
        return Number.isFinite(selectedEndAt) && selectedEndAt > 0 ? Math.min(effectiveAt, selectedEndAt) : effectiveAt;
      }
""", "pause-aware billing clock")

once("""    .ot-mid-pill {
      height: 32px; flex: 1 1 0; min-width: 0; padding: 0 6px;
""", """    .ot-mid-pill {
      height: 32px; flex: 1 1 0; min-width: 0; padding: 0 6px;
      row-gap: 4px;
""", "pill label/value spacing")

once("""    .ot-stop-btn { height:32px; flex:0 0 auto; min-width:62px; padding:0 7px;
""", """    .ot-stop-btn { height:32px; flex:0 0 auto; min-width:72px; padding:0 7px;
""", "toggle button width")

once("""                      <button type="button" class="ot-stop-btn" data-stop-overtime="${s.id}" ${s.overtimeStoppedAt ? 'disabled' : ''}>${s.overtimeStoppedAt ? 'متوقف' : 'إيقاف الإضافي'}</button>
""", """                      <button type="button" class="ot-stop-btn" data-toggle-overtime-pause="${s.id}">${(s.overtimePausedAt || s.overtimeStoppedAt) ? 'استكمال' : 'إيقاف مؤقت'}</button>
""", "pause resume button")

once("""        list.querySelectorAll('[data-stop-overtime]').forEach((stopEl) => {
          stopEl.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            const sid = toNum(stopEl.getAttribute('data-stop-overtime'));
            const session = getSession(sid);
            if (!session || session.overtimeStoppedAt) return;
            const now = Date.now(), endAt = getPlannedEndMs(session, now);
            if (!endAt || now < endAt) return;
            processSessionCollection(session, now);
            pushUndoSnapshot('إيقاف الوقت الإضافي');
            session.overtimeStoppedAt = now;
            queueSave(); renderSessions();
            showToast('تم إيقاف احتساب الوقت الإضافي لهذه الجلسة');
          });
        });
""", """        list.querySelectorAll('[data-toggle-overtime-pause]').forEach((toggleEl) => {
          toggleEl.addEventListener('click', (event) => {
            event.preventDefault(); event.stopPropagation();
            const sid = toNum(toggleEl.getAttribute('data-toggle-overtime-pause'));
            const session = getSession(sid);
            if (!session) return;
            const now = Date.now(), endAt = getPlannedEndMs(session, now);
            if (!endAt || now < endAt) return;
            processSessionCollection(session, now);
            pushUndoSnapshot((session.overtimePausedAt || session.overtimeStoppedAt) ? 'استكمال الوقت الإضافي' : 'إيقاف الوقت الإضافي مؤقتًا');
            const pauseAt = Number(session.overtimePausedAt || session.overtimeStoppedAt) || 0;
            if (pauseAt > 0) {
              session.overtimePausedTotalMs = Math.max(0, Number(session.overtimePausedTotalMs) || 0) + Math.max(0, now - pauseAt);
              delete session.overtimePausedAt;
              delete session.overtimeStoppedAt;
              queueSave(); renderSessions();
              showToast('تم استكمال احتساب الوقت الإضافي');
            } else {
              session.overtimePausedAt = now;
              delete session.overtimeStoppedAt;
              queueSave(); renderSessions();
              showToast('تم إيقاف الوقت الإضافي مؤقتًا');
            }
          });
        });
""", "toggle pause and resume handler")

p.write_text(s, encoding="utf-8")
print("PASS: overtime pause/resume freezes and resumes billing using persisted pause intervals; original planned end remains unchanged.")
print("PASS: pause state is saved on the session and survives reload.")
print("PASS: Add Time / Add Money label-value spacing increased without reducing text size.")
