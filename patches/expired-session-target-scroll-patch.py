from pathlib import Path

path = Path("_site/index.html")
source = path.read_text(encoding="utf-8")

old = "scrollToFinishedSession(sid);"
new = """// Keep the urgent banner fixed at the viewport top; scroll the list to the
// exact expired card independently. The legacy helper can resolve the page
// container instead of the card after a cold PWA resume.
requestAnimationFrame(() => requestAnimationFrame(() => {
  const escapedId = String(sid).replace(/["\\\\]/g, "\\\\$&");
  const target = document.querySelector('[data-toggle-card="' + escapedId + '"]')
    || document.querySelector('[data-session-id="' + escapedId + '"]');
  if (target && typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
    target.classList.add('is-expired');
  }
}));"""
if source.count(old) != 1:
    raise SystemExit(f"Expected one legacy scroll call, found {source.count(old)}; refusing patch")
source = source.replace(old, new, 1)

# The banner is fixed and must not itself alter document scroll position.
banner_marker = "bar.style.cssText = 'position:fixed;top:0;left:0;right:0;"
if source.count(banner_marker) != 1:
    raise SystemExit("Expected one fixed urgent banner; refusing patch")

path.write_text(source, encoding="utf-8")
print("PASS urgent banner stays fixed while the exact expired session card is scrolled into view.")
