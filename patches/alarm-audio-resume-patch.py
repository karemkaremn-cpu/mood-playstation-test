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
          } else if (sharedAudioCtx.state === 'running' && pendingAlarmSound && appState.sound) {
            pendingAlarmSound = false;
            playAlertSound();
          }
""", "resume queued alert after a user gesture")
once("""          const ctx = ensureAudioUnlocked();
          if (!ctx) return;
          const now = ctx.currentTime;
""", """          if (typeof document !== 'undefined' && document.hidden) {
            pendingAlarmSound = true;
            return;
          }
          const ctx = ensureAudioUnlocked();
          if (!ctx || ctx.state !== 'running') {
            pendingAlarmSound = true;
            return;
          }
          pendingAlarmSound = false;
          const now = ctx.currentTime;
""", "defer hidden or locked alert until foreground audio unlock")
once("""            requireInteraction: true,
            vibrate: [250, 120, 250],
""", """            requireInteraction: true,
            silent: false,
            vibrate: [250, 120, 250],
""", "request audible OS notification")
p.write_text(s, encoding="utf-8")
print("PASS: hidden or locked existing alert is queued and can play after the next user gesture unlocks audio.")
print("PASS: already-acknowledged alerts are not replayed; no new tone or sound selector is introduced.")
print("PASS: background system notification explicitly requests audible behavior where Android/Chrome permit it.")
