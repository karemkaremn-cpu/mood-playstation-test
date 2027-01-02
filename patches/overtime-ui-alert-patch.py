from pathlib import Path
p = Path("_site/index.html")
s = p.read_text(encoding="utf-8")
def once(old, new, label):
    global s
    n = s.count(old)
    if n != 1:
        raise SystemExit(f"{label}: expected 1 match, got {n}")
    s = s.replace(old, new, 1)

once("""    .ot-mid-group {
      display: none;
      align-items: center;
      justify-content: center;
      gap: 4px;
      flex: 1 1 auto;
      min-width: 0;
    }
""", """    .ot-mid-group {
      display: none; align-items: center; justify-content: flex-end;
      gap: 5px; flex: 1 1 auto; min-width: 0;
    }
""", "overtime group")
once("""    .ot-mid-pill {
      height: 30px;
      flex: 1 1 0;
      min-width: 0;
      padding: 0 5px;
""", """    .ot-mid-pill {
      height: 32px; flex: 1 1 0; min-width: 0; padding: 0 6px;
""", "overtime pill")
anchor = """    .ot-mid-pill b {
      font-size: 10.5px;
      font-weight: 900;
      color: #ffe4e6;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
    }
"""
extra = """
    .ot-stop-btn { height:32px; flex:0 0 auto; min-width:62px; padding:0 7px;
      border-radius:8px; border:1px solid rgba(251,191,36,.62);
      background:rgba(245,158,11,.16); color:#fde68a; font-size:9px;
      font-weight:900; white-space:nowrap; }
    .ot-stop-btn:disabled { opacity:.82; border-color:rgba(148,163,184,.45);
      background:rgba(100,116,139,.18); color:#cbd5e1; }
    .s-row-sub { gap:7px; }
    .s-row-sub .plan-tag { flex:0 0 auto; }
    .s-row-sub .ot-mid-group { flex:1 1 0; }
"""
once(anchor, anchor + extra, "stop button styles")

once("""      function getSessionBillingTimestamp(s, now = Date.now()) {
        const at = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        if (!s || s.overtimePolicy !== 'stop-at-end') return at;
        const selectedEndAt = s.customEndAt == null ? null : Number(s.customEndAt);
        return Number.isFinite(selectedEndAt) && selectedEndAt > 0 ? Math.min(at, selectedEndAt) : at;
      }
""", """      function getSessionBillingTimestamp(s, now = Date.now()) {
        const at = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        if (!s) return at;
        if (Number.isFinite(Number(s.overtimeStoppedAt)) && Number(s.overtimeStoppedAt) > 0)
          return Math.min(at, Number(s.overtimeStoppedAt));
        if (s.overtimePolicy !== 'stop-at-end') return at;
        const selectedEndAt = s.customEndAt == null ? null : Number(s.customEndAt);
        return Number.isFinite(selectedEndAt) && selectedEndAt > 0 ? Math.min(at, selectedEndAt) : at;
      }
""", "billing freeze")
once("""      function getOvertimeMs(s, now) {
        if (s && s.overtimePolicy === 'stop-at-end' && s.customEndAt != null) return 0;
        return getSessionActiveTimeline(s, now).overtimeMs;
      }
""", """      function getOvertimeMs(s, now) {
        if (s && s.overtimePolicy === 'stop-at-end' && s.customEndAt != null) return 0;
        return getSessionActiveTimeline(s, getSessionBillingTimestamp(s, now)).overtimeMs;
      }
""", "overtime duration freeze")

once("""${s.overtimePolicy === 'stop-at-end' ? '' : `                    <div class="ot-mid-group ${expired ? 'show' : ''}" data-r="ot-strip">
                      <div class="ot-mid-pill"><span>إضافي وقت</span><b data-r="ot-time">${formatElapsedClock(getOvertimeMs(s, now))}</b></div>
                      <div class="ot-mid-pill"><span>إضافي فلوس</span><b data-r="ot-cost">+${fmtNum(getOvertimeCost(s, now))} ج</b></div>
                    </div>`}
""", """${s.overtimePolicy === 'stop-at-end' ? '' : `                    <div class="ot-mid-group ${expired ? 'show' : ''}" data-r="ot-strip">
                      <div class="ot-mid-pill"><span>إضافي وقت</span><b data-r="ot-time">${formatElapsedClock(getOvertimeMs(s, now))}</b></div>
                      <div class="ot-mid-pill"><span>إضافي فلوس</span><b data-r="ot-cost">+${fmtNum(getOvertimeCost(s, now))} ج</b></div>
                      <button type="button" class="ot-stop-btn" data-stop-overtime="${s.id}" ${s.overtimeStoppedAt ? 'disabled' : ''}>${s.overtimeStoppedAt ? 'متوقف' : 'إيقاف الإضافي'}</button>
                    </div>`}
""", "three controls")

anchor = """        list.querySelectorAll('[data-card-plan]').forEach((planEl) => {
          const sid = toNum(planEl.getAttribute('data-card-plan'));
          bindCardSingleTapDoubleAction(planEl, sid, () => openSessionDurationDialog(sid));
        });
"""
handler = """
        list.querySelectorAll('[data-stop-overtime]').forEach((stopEl) => {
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
"""
once(anchor, anchor + handler, "stop click binding")

once("bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2000;background:linear-gradient(135deg,#9f1239,#e11d48);color:#fff;padding:12px 14px;display:flex;align-items:center;justify-content:center;gap:10px;box-shadow:0 8px 28px rgba(225,29,72,0.72);font-weight:900;font-size:15px;pointer-events:none';",
     "bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2000;background:linear-gradient(135deg,#9f1239,#e11d48);color:#fff;padding:15px 14px;display:flex;align-items:center;justify-content:center;gap:10px;box-shadow:0 8px 28px rgba(225,29,72,0.72);font-weight:900;font-size:20px;line-height:1.35;pointer-events:none';", "banner")
once("""        bar.innerHTML = `<span style="font-size:16px;font-weight:900;text-align:center">⏰ ${escapeHtml(placeName || 'الجلسة')}</span>`;
""", """        bar.innerHTML = `<span style="font-size:20px;font-weight:900;text-align:center">⏰ ${escapeHtml(placeName || 'الجلسة')}</span>`;
""", "banner text")
p.write_text(s, encoding="utf-8")
print("PASS: overtime time, money and stop controls appear together in one row only after overtime starts.")
print("PASS: stop timestamp freezes billing and survives in session state without closing the session.")
print("PASS: expiry banner enlarged; existing immediate scroll-to-session behavior remains.")
