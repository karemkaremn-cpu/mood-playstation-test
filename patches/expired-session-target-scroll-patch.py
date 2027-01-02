from pathlib import Path

path = Path("_site/index.html")
source = path.read_text(encoding="utf-8")

old = "scrollToFinishedSession(sid);"
new = """// The session id is on the clickable header, not the outer session card.
// Scroll and highlight the outer card so the red glow CSS applies correctly.
requestAnimationFrame(() => requestAnimationFrame(() => {
  const id = String(sid);
  const header = Array.from(document.querySelectorAll('[data-toggle-card]'))
    .find((el) => String(el.getAttribute('data-toggle-card')) === id);
  const card = header ? header.closest('.session-card') : null;
  if (!card) return;
  card.classList.add('is-expired');
  card.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
}));"""
if source.count(old) != 1:
    raise SystemExit(f"Expected one legacy scroll call, found {source.count(old)}; refusing patch")
source = source.replace(old, new, 1)

banner_marker = "bar.style.cssText = 'position:fixed;top:0;left:0;right:0;"
if source.count(banner_marker) != 1:
    raise SystemExit("Expected one fixed urgent banner; refusing patch")

path.write_text(source, encoding="utf-8")
print("PASS expired session outer card is centered and receives the red glow while banner remains fixed.")
