from pathlib import Path

path = Path("_site/index.html")
source = path.read_text()
old = """          const commitVal = () => {
            const finalVal = Math.max(minVal, toNum(curVal));
            closeModalBox(2);
            if (typeof opts.onConfirm === 'function') {
              opts.onConfirm(finalVal);
            }
          };
"""
new = """          // A keypad has two confirmation controls. Treat the first activation
          // as the only commit, even if a rapid second tap/event arrives before
          // the modal has finished dismissing.
          let committed = false;
          const commitVal = () => {
            if (committed) return;
            committed = true;
            const finalVal = Math.max(minVal, toNum(curVal));
            closeModalBox(2);
            if (typeof opts.onConfirm === 'function') {
              opts.onConfirm(finalVal);
            }
          };
"""
if source.count(old) != 1:
    raise SystemExit("Expected exactly one number-keypad commit handler; refusing patch")
path.write_text(source.replace(old, new))
