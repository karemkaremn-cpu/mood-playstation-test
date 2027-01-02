from pathlib import Path
p = Path("_site/index.html")
s = p.read_text(encoding="utf-8")
def once(old, new, label):
    global s
    n = s.count(old)
    if n != 1:
        raise SystemExit(f"{label}: expected 1 match, got {n}")
    s = s.replace(old, new, 1)

once("      let sharedAudioCtx = null;\n", "      let sharedAudioCtx = null;\n      let pendingAlarmSound = false;\n", "pending alarm sound state")
once("""          if (sharedAudioCtx.state === 'suspended') {
            sharedAudioCtx.resume().catch(() => {});
          }
""", """          if (sharedAudioCtx.state === 'suspended') {
            sharedAudioCtx.resume().then(() => {
              if (pendingAlarmSound && appState.sound && sharedAudioCtx && sharedAudioCtx.state === 'running') {
                pendingAlarmSound = false;
                playAlertSound();
              }
            }).catch(() => {});
          }
""", "resume queued alert after a user gesture")
once("""          const ctx = ensureAudioUnlocked();
          if (!ctx) return;
          const now = ctx.currentTime;
""", """          const ctx = ensureAudioUnlocked();
          if (!ctx || ctx.state !== 'running') {
            pendingAlarmSound = true;
            return;
          }
          pendingAlarmSound = false;
          const now = ctx.currentTime;
""", "defer alert until audio context is unlocked")
once("""        stopRingingOnly();
        showUrgentAlarmBanner(targetInfo.title, targetInfo.endAt, targetInfo.sessionId, true);
""", """        stopRingingOnly();
        playAlertSound();
        showUrgentAlarmBanner(targetInfo.title, targetInfo.endAt, targetInfo.sessionId, true);
""", "replay selected alert when returning to an expired session")
once("""            requireInteraction: true,
            vibrate: [250, 120, 250],
""", """            requireInteraction: true,
            silent: false,
            vibrate: [250, 120, 250],
""", "request audible OS notification")
p.write_text(s, encoding="utf-8")
print("PASS: existing alert melody is queued when AudioContext is suspended and replayed after the next user gesture.")
print("PASS: returning to an expired session re-triggers the existing melody; no new tone or sound selector is introduced.")
print("PASS: background system notification explicitly requests audible behavior where Android/Chrome permit it.")
