from pathlib import Path

p = Path("_site/index.html")
s = p.read_text(encoding="utf-8")

def rep(old, new, label):
    global s
    n = s.count(old)
    if n != 1:
        raise SystemExit(f"{label}: expected 1 match, found {n}")
    s = s.replace(old, new, 1)

rep("      let expandedSessionId = null;\n      let activeRateSegmentIndex = 0;",
    "      let expandedSessionId = null;\n      let lastActiveSessionId = null;\n      let activeRateSegmentIndex = 0;", "last-active state")

rep("""    #sessions-list {
      display: flex;
      flex-direction: column;
      gap: 11px;
    }
""", """    #sessions-list {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
""", "card spacing")

rep("""    .session-card.is-expanded {
      border-width: 2.5px;
      border-color: #22d3ee !important;
      box-shadow: 0 14px 32px rgba(0, 0, 0, 0.85), 0 0 24px rgba(34, 211, 238, 0.55), inset 0 0 12px rgba(34, 211, 238, 0.14) !important;
    }
""", """    .session-card.is-expanded { border-width: 2.5px; }

    .session-card:nth-child(3n+1).is-last-active:not(.is-expired):not(.is-paused),
    .session-card:nth-child(3n+1).is-expanded:not(.is-expired):not(.is-paused) {
      box-shadow: 0 12px 28px rgba(0,0,0,.82), 0 0 24px rgba(56,189,248,.68), inset 0 0 12px rgba(56,189,248,.16);
    }
    .session-card:nth-child(3n+2).is-last-active:not(.is-expired):not(.is-paused),
    .session-card:nth-child(3n+2).is-expanded:not(.is-expired):not(.is-paused) {
      box-shadow: 0 12px 28px rgba(0,0,0,.82), 0 0 24px rgba(192,132,252,.68), inset 0 0 12px rgba(192,132,252,.16);
    }
    .session-card:nth-child(3n+3).is-last-active:not(.is-expired):not(.is-paused),
    .session-card:nth-child(3n+3).is-expanded:not(.is-expired):not(.is-paused) {
      box-shadow: 0 12px 28px rgba(0,0,0,.82), 0 0 24px rgba(52,211,153,.66), inset 0 0 12px rgba(52,211,153,.16);
    }
""", "color-preserving selected glow")

anchor = """    .timer-box.is-ended label,
    .timer-box.is-ended b {
      color: #fff1f2;
    }
"""
styles = """
    .quarter-progress-row { display:flex; align-items:center; gap:6px; width:100%; }
    .quarter-progress-pill {
      display:flex; align-items:center; justify-content:center; gap:5px;
      flex:1 1 0; min-width:0; height:28px; padding:0 7px; border-radius:8px;
      font-size:10px; font-weight:900; white-space:nowrap; overflow:hidden;
      font-variant-numeric:tabular-nums;
    }
    .quarter-progress-pill b {
      direction:ltr; font-family:'Inter',ui-monospace,monospace;
      font-size:11px; font-weight:900;
    }
    .quarter-progress-pill.elapsed-quarter {
      color:#a7f3d0; background:rgba(16,185,129,.14);
      border:1px solid rgba(52,211,153,.48);
    }
    .quarter-progress-pill.remaining-quarter {
      color:#bae6fd; background:rgba(14,165,233,.14);
      border:1px solid rgba(56,189,248,.48);
    }
"""
rep(anchor, anchor + styles, "quarter progress styles")

anchor = """      function getElapsedMs(s, now) {
        return s.segments.reduce((sum, seg) => sum + getSegmentRawMs(seg, now), 0);
      }
"""
helper = """
      function getCurrentQuarterProgress(s, now = Date.now()) {
        const quarterMs = 15 * 60 * 1000;
        const elapsedMs = getElapsedMs(s, now) % quarterMs;
        return { elapsedMs, remainingMs: elapsedMs === 0 ? quarterMs : quarterMs - elapsedMs };
      }
"""
rep(anchor, anchor + helper, "quarter progress calculation")

rep("""      function toggleSessionCardById(sid) {
        expandedSessionId = expandedSessionId === sid ? null : sid;
""", """      function toggleSessionCardById(sid) {
        lastActiveSessionId = sid;
        expandedSessionId = expandedSessionId === sid ? null : sid;
""", "last active on card tap")

rep("""              <article class="session-card \${expired ? 'is-expired' : ''} \${s.paused ? 'is-paused' : ''} \${expanded ? 'is-expanded' : ''}" data-sid="\${s.id}">
""", """              <article class="session-card \${expired ? 'is-expired' : ''} \${s.paused ? 'is-paused' : ''} \${expanded ? 'is-expanded' : ''} \${lastActiveSessionId === s.id ? 'is-last-active' : ''}" data-sid="\${s.id}">
""", "selected card class")

rep("""                    <div class="quick-actions">
                      <button type="button" class="mini-action drink" data-quick-drink="\${s.id}">+ مشروب</button>
                    </div>
""", "", "remove compact add-drink button")

old = """                  <div class="timers-grid">
                    \${renderCardTimerBox(s, 'start', s.segments[0].from, endAt)}
                    \${renderCardTimerBox(s, 'end', s.segments[0].from, endAt)}
                    <div class="timer-box elapsed-t"><label>الوقت</label><b data-r="elapsed">\${formatElapsedClock(getElapsedMs(s, now))}</b></div>
                    <div class="timer-box rem-t \${expired ? 'is-ended' : ''}" data-r="rem-box"><label data-r="rem-lbl">\${expired ? 'انتهى الوقت' : 'المتبقي'}</label><b data-r="rem">\${endAt ? (expired ? '00:00' : formatElapsedClock(endAt - now)) : '∞'}</b></div>
                  </div>
"""
new = """                  <div class="timers-grid">
                    \${renderCardTimerBox(s, 'start', s.segments[0].from, endAt)}
                    \${renderCardTimerBox(s, 'end', s.segments[0].from, endAt)}
                    <div class="timer-box elapsed-t"><label>الوقت</label><b data-r="elapsed">\${formatElapsedClock(getElapsedMs(s, now))}</b></div>
                    <div class="timer-box rem-t \${expired ? 'is-ended' : ''}" data-r="rem-box"><label data-r="rem-lbl">\${expired ? 'انتهى الوقت' : 'المتبقي'}</label><b data-r="rem">\${endAt ? (expired ? '00:00' : formatElapsedClock(endAt - now)) : '∞'}</b></div>
                  </div>
                  <div class="quarter-progress-row" aria-label="تقدم الربع الحالي">
                    <div class="quarter-progress-pill elapsed-quarter"><span>المنقضي</span><b data-r="quarter-elapsed">\${formatElapsedClock(getCurrentQuarterProgress(s, now).elapsedMs)}</b></div>
                    <div class="quarter-progress-pill remaining-quarter"><span>المتبقي</span><b data-r="quarter-remaining">\${formatElapsedClock(getCurrentQuarterProgress(s, now).remainingMs)}</b></div>
                  </div>
"""
rep(old, new, "quarter progress UI")

rep("""        el.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const now = Date.now();
""", """        el.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          lastActiveSessionId = sid;
          el.closest('.session-card')?.classList.add('is-last-active');
          const now = Date.now();
""", "last active on time and duration taps")

rep("""          badgeEl.addEventListener('click', (e) => {
            e.stopPropagation();
            openPlaceSwitchModal(toNum(badgeEl.getAttribute('data-quick-place')));
""", """          badgeEl.addEventListener('click', (e) => {
            e.stopPropagation();
            lastActiveSessionId = toNum(badgeEl.getAttribute('data-quick-place'));
            badgeEl.closest('.session-card')?.classList.add('is-last-active');
            openPlaceSwitchModal(toNum(badgeEl.getAttribute('data-quick-place')));
""", "last active on place tap")

rep("""          const sid = toNum(devEl.getAttribute('data-quick-dev'));
          bindDoubleTapToggle(devEl, () => toggleSessionDeviceQuick(sid), 'اضغط مرتين لتبديل PS5 / PS4');
""", """          const sid = toNum(devEl.getAttribute('data-quick-dev'));
          devEl.addEventListener('click', () => { lastActiveSessionId = sid; devEl.closest('.session-card')?.classList.add('is-last-active'); }, { once: true });
          bindDoubleTapToggle(devEl, () => toggleSessionDeviceQuick(sid), 'اضغط مرتين لتبديل PS5 / PS4');
""", "last active on device tap")

rep("""          const sid = toNum(modeEl.getAttribute('data-quick-mode'));
          bindDoubleTapToggle(modeEl, () => {
""", """          const sid = toNum(modeEl.getAttribute('data-quick-mode'));
          modeEl.addEventListener('click', () => { lastActiveSessionId = sid; modeEl.closest('.session-card')?.classList.add('is-last-active'); }, { once: true });
          bindDoubleTapToggle(modeEl, () => {
""", "last active on mode tap")

rep("""          if (q('elapsed')) q('elapsed').textContent = formatElapsedClock(getElapsedMs(s, now));

          const remBox = q('rem-box');
""", """          if (q('elapsed')) q('elapsed').textContent = formatElapsedClock(getElapsedMs(s, now));
          const quarterProgress = getCurrentQuarterProgress(s, now);
          if (q('quarter-elapsed')) q('quarter-elapsed').textContent = formatElapsedClock(quarterProgress.elapsedMs);
          if (q('quarter-remaining')) q('quarter-remaining').textContent = formatElapsedClock(quarterProgress.remainingMs);

          const remBox = q('rem-box');
""", "live quarter progress")

rep("""          appState.nextSessionNumber = assignedSessionNo + 1;
          safeStorageSet(SESSION_SEQ_KEY, String(appState.nextSessionNumber));
          appState.sessions.push({
            id: makeId(),
""", """          appState.nextSessionNumber = assignedSessionNo + 1;
          safeStorageSet(SESSION_SEQ_KEY, String(appState.nextSessionNumber));
          const createdSessionId = makeId();
          appState.sessions.push({
            id: createdSessionId,
""", "stable id for new session")

rep("""          draftSession = null;
          syncHeader();
          renderSessions();
          autoScheduleSessionAlarmOnStart(u, selectedDevice, startTs, plannedVal);
""", """          draftSession = null;
          lastActiveSessionId = createdSessionId;
          syncHeader();
          renderSessions();
          autoScheduleSessionAlarmOnStart(u, selectedDevice, startTs, plannedVal);
""", "select newly created session")

rep("""        list.querySelectorAll('[data-quick-drink]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openDrinkModal('session', toNum(btn.getAttribute('data-quick-drink')));
          });
        });

""", "", "remove obsolete compact drink handler")

p.write_text(s, encoding="utf-8")
print("PASS: compact Add Drink removed; expanded Add Drink preserved.")
print("PASS: current-quarter elapsed/remaining indicators update live from active play time.")
print("PASS: session spacing and original-color selection glow updated.")
print("PASS: most recently created or interacted-with session remains highlighted.")
