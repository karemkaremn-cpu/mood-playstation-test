from pathlib import Path
p = Path('_site/index.html')
s = p.read_text()
old = """        const existingClosure = appState.dailyClosures.find((item) => item.workDate === currentWorkDate);
        if (!existingClosure) appState.dailyClosures.push(createDailyClosureRecord(currentWorkDate, closedAt));
"""
new = """        const existingIndex = appState.dailyClosures.findIndex((item) => item.workDate === currentWorkDate);
        const refreshedClosure = createDailyClosureRecord(currentWorkDate, closedAt);
        if (existingIndex >= 0) {
          // Re-closing a deliberately reopened day refreshes its snapshot while
          // retaining the closure record identity used by exports/references.
          refreshedClosure.id = appState.dailyClosures[existingIndex].id || refreshedClosure.id;
          appState.dailyClosures[existingIndex] = refreshedClosure;
        } else {
          appState.dailyClosures.push(refreshedClosure);
        }
"""
if s.count(old) != 1:
    raise SystemExit(f'Expected exactly one close-day snapshot block, found {s.count(old)}')
p.write_text(s.replace(old, new))
