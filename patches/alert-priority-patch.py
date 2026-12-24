from pathlib import Path

path = Path("_site/index.html")
source = path.read_text()
old_flag = """          if (expired && !s.alerted) {
            s.alerted = true;
            anyAlert = true;
            newlyExpiredSessions.push({ session: s, endAt });
          }
"""
new_flag = """          if (expired && !s.alerted) {
            // Keep later expiries pending until the oldest expired session has
            // been handled. Mark only the session whose alarm is actually shown.
            newlyExpiredSessions.push({ session: s, endAt });
          }
"""
old_alarm = """        if (newlyExpiredSessions.length) {
          const firstExpired = getFirstExpiredSession(now) || newlyExpiredSessions.sort((a, b) => a.endAt - b.endAt)[0];
          const firstSession = firstExpired.session;
          const firstUnit = getUnit(firstSession.unit) || { name: firstSession.unit };
          startAlarmRingLoop(`${firstUnit.name} (${firstSession.device})`, firstExpired.endAt, firstSession.id);
        }
"""
new_alarm = """        if (newlyExpiredSessions.length) {
          const firstExpired = getFirstExpiredSession(now);
          if (firstExpired && !firstExpired.session.alerted) {
            firstExpired.session.alerted = true;
            anyAlert = true;
            const firstSession = firstExpired.session;
            const firstUnit = getUnit(firstSession.unit) || { name: firstSession.unit };
            startAlarmRingLoop(`${firstUnit.name} (${firstSession.device})`, firstExpired.endAt, firstSession.id);
          }
        }
"""
if source.count(old_flag) != 1:
    raise SystemExit("Expected one expired-session flag block; refusing to patch")
if source.count(old_alarm) != 1:
    raise SystemExit("Expected one alarm-selection block; refusing to patch")
source = source.replace(old_flag, new_flag).replace(old_alarm, new_alarm)
path.write_text(source)
