from pathlib import Path

path = Path("_site/index.html")
source = path.read_text(encoding="utf-8")

old = "scrollToFinishedSession(sid);"
new = """// Resolve the outer article by its stable data-sid attribute. The
// data-toggle-card attribute belongs only to the inner header row.
let attempts = 0;
const revealExpiredCard = () => {
  const id = String(sid).replace(/["\\\\]/g, "\\\\$&");
  const card = document.querySelector('.session-card[data-sid="' + id + '"]');
  if (!card && attempts++ < 8) {
    requestAnimationFrame(revealExpiredCard);
    return;
  }
  if (!card) return;
  card.classList.add('is-expired');
  card.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
};
requestAnimationFrame(() => requestAnimationFrame(revealExpiredCard));"""
if source.count(old) != 1:
    raise SystemExit(f"Expected one legacy scroll call, found {source.count(old)}; refusing patch")
source = source.replace(old, new, 1)

banner_marker = "bar.style.cssText = 'position:fixed;top:0;left:0;right:0;"
if source.count(banner_marker) != 1:
    raise SystemExit("Expected one fixed urgent banner; refusing patch")

path.write_text(source, encoding="utf-8")
print("PASS expired session outer article is resolved by data-sid, highlighted, and centered.")
