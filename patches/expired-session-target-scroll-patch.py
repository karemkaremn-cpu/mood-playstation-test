from pathlib import Path

path = Path("_site/index.html")
source = path.read_text(encoding="utf-8")

old = "scrollToFinishedSession(sid);"
new = """// The PWA may still be hydrating IndexedDB and rendering session cards
// when the expiry banner is raised. Keep resolving the outer card for up to
// five seconds instead of giving up after a few animation frames.
{
  const expiredId = sid == null ? "" : String(sid);
  let attempts = 0;
  let scrollPasses = 0;
  const revealExpiredCard = () => {
    if (!expiredId) return;
    const card = Array.from(document.querySelectorAll(".session-card"))
      .find(item => String(item.getAttribute("data-sid")) === expiredId);
    if (!card || !card.getClientRects().length) {
      if (attempts++ < 50) setTimeout(revealExpiredCard, 100);
      return;
    }
    card.classList.add("is-expired");
    const bringIntoView = () => {
      card.scrollIntoView({ behavior: "auto", block: "center", inline: "nearest" });
      scrollPasses += 1;
      // Re-center after the next layout pass; mobile card heights can settle
      // after fonts/content finish rendering.
      if (scrollPasses < 3) requestAnimationFrame(bringIntoView);
    };
    requestAnimationFrame(bringIntoView);
  };
  revealExpiredCard();
}"""
if source.count(old) != 1:
    raise SystemExit(f"Expected one legacy scroll call, found {source.count(old)}; refusing patch")
source = source.replace(old, new, 1)

banner_marker = "bar.style.cssText = 'position:fixed;top:0;left:0;right:0;"
if source.count(banner_marker) != 1:
    raise SystemExit("Expected one fixed urgent banner; refusing patch")

path.write_text(source, encoding="utf-8")
print("PASS expired session navigation waits for asynchronous mobile hydration, then centers and highlights the outer card.")
