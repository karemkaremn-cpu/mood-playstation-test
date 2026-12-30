from pathlib import Path

html_path = Path("_site/index.html")
html = html_path.read_text(encoding="utf-8")

old_permission = """      function requestDeviceAlertPermission() {
        // Audio/vibration alerts are in-page only. A reliable future OS notification
        // requires a same-origin Service Worker file and a supported hosted/app runtime.
        try { ensureAudioUnlocked(); } catch (err) {}
      }"""
new_permission = """      function requestDeviceAlertPermission(fromUserGesture = false) {
        // Audio may be unlocked on focus, but OS permission prompts must only be
        // requested from an explicit user gesture (start-session / pointer interaction).
        try { ensureAudioUnlocked(); } catch (err) {}
        if (!fromUserGesture) return;
        try {
          if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
            Notification.requestPermission().catch(() => {});
          }
        } catch (err) {}
      }"""
if html.count(old_permission) != 1:
    raise SystemExit("Expected one original alert permission function; refusing patch")
html = html.replace(old_permission, new_permission)

alarm_schedule_start = html.index("function autoScheduleSessionAlarmOnStart")
alarm_schedule_end = html.index("function floorTo5", alarm_schedule_start)
alarm_schedule_body = html[alarm_schedule_start:alarm_schedule_end]
if alarm_schedule_body.count("requestDeviceAlertPermission();") != 1:
    raise SystemExit("Expected one session-start permission request; refusing patch")
alarm_schedule_body = alarm_schedule_body.replace(
    "requestDeviceAlertPermission();", "requestDeviceAlertPermission(true);", 1
)
html = html[:alarm_schedule_start] + alarm_schedule_body + html[alarm_schedule_end:]

pointer_listener = "      window.addEventListener('pointerdown', requestDeviceAlertPermission, { passive: true });"
if html.count(pointer_listener) != 1:
    raise SystemExit("Expected one pointerdown permission listener; refusing patch")
html = html.replace(pointer_listener, "      window.addEventListener('pointerdown', () => requestDeviceAlertPermission(true), { passive: true });")

anchor = "      function startAlarmRingLoop(placeTitle, endAtMs, sid) {"
helper = """      function notifySessionExpiredInSystem(placeTitle, endAtMs, sid) {
        try {
          if (!appState.sound) return;
          if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
          if (!('serviceWorker' in navigator)) return;
          const title = 'انتهاء وقت الجلسة';
          const options = {
            body: 'انتهى الوقت المحدد لجلسة ' + (placeTitle || 'الجلسة'),
            icon: new URL('icons/icon-192.png', document.baseURI).href,
            badge: new URL('icons/icon-192.png', document.baseURI).href,
            tag: 'mood-session-expired-' + String(sid || endAtMs || Date.now()),
            renotify: true,
            requireInteraction: true,
            vibrate: [250, 120, 250],
            data: { sessionId: sid || null, endAt: endAtMs || Date.now(), url: location.href }
          };
          navigator.serviceWorker.ready
            .then(registration => registration.showNotification(title, options))
            .catch(() => {});
        } catch (err) {}
      }

"""
if html.count(anchor) != 1:
    raise SystemExit("Expected one alarm start function; refusing patch")
html = html.replace(anchor, helper + anchor)
alarm_start = html.index("      function startAlarmRingLoop(placeTitle, endAtMs, sid) {")
alarm_end = html.index("      function autoScheduleSessionAlarmOnStart", alarm_start)
alarm_body = html[alarm_start:alarm_end]
closing = alarm_body.rfind("      }")
if closing < 0:
    raise SystemExit("Could not locate startAlarmRingLoop closing brace; refusing patch")
if "notifySessionExpiredInSystem(placeTitle, endAtMs, sid);" in alarm_body:
    pass
else:
    alarm_body = alarm_body[:closing] + """        // OS notification is emitted only when the PWA is backgrounded.
        if (typeof document !== 'undefined' && document.hidden) {
          notifySessionExpiredInSystem(placeTitle, endAtMs, sid);
        }
""" + alarm_body[closing:]
html = html[:alarm_start] + alarm_body + html[alarm_end:]

html_path.write_text(html, encoding="utf-8")

sw_paths = [Path("_site/sw.js"), Path("_site/public/sw.js")]
listener = r'''
self.addEventListener('notificationclick', (event) => {
  const payload = event.notification && event.notification.data ? event.notification.data : {};
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL(payload.url || './', self.registration.scope);
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (typeof client.focus === 'function') {
        await client.focus();
        try {
          client.postMessage({
            type: 'MOOD_SESSION_EXPIRED',
            sessionId: payload.sessionId || null,
            endAt: payload.endAt || null
          });
        } catch (err) {}
        return;
      }
    }
    if (typeof self.clients.openWindow === 'function') await self.clients.openWindow(target.href);
  })());
});
'''
found = False
for path in sw_paths:
    if not path.exists():
        continue
    source = path.read_text(encoding="utf-8")
    if "self.addEventListener('notificationclick'" in source:
        found = True
        continue
    path.write_text(source.rstrip() + "\n\n" + listener, encoding="utf-8")
    found = True
if not found:
    raise SystemExit("No service worker file found; refusing partial notification patch")
print("PASS background session notification and notification-click handlers integrated.")
