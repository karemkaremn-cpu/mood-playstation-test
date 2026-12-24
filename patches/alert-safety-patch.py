from pathlib import Path

path = Path("_site/index.html")
source = path.read_text()
old = """        playAlertSound();
        triggerDeviceVibration([250, 120, 250]);
        if (alarmVibrationStopTimerId) clearTimeout(alarmVibrationStopTimerId);
        alarmVibrationStopTimerId = setTimeout(() => {
          try { if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(0); } catch (err) {}
          alarmVibrationStopTimerId = null;
        }, 750);
"""
new = """        playAlertSound();
        // The user-facing sound switch mutes the complete alert, including
        // vibration. Do not let an expiry vibrate after the user selected mute.
        if (appState.sound) {
          triggerDeviceVibration([250, 120, 250]);
          if (alarmVibrationStopTimerId) clearTimeout(alarmVibrationStopTimerId);
          alarmVibrationStopTimerId = setTimeout(() => {
            try { if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(0); } catch (err) {}
            alarmVibrationStopTimerId = null;
          }, 750);
        }
"""
if source.count(old) != 1:
    raise SystemExit("Expected one alert vibration block; refusing to patch")
path.write_text(source.replace(old, new))
