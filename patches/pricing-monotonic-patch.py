from pathlib import Path
path = Path("_site/index.html")
source = path.read_text()
pairs = [
("targetWithinHour = floorTo5((quarterIndex + 0.5) * quarterValue);","targetWithinHour = Math.max(targetWithinHour, floorTo5((quarterIndex + 0.5) * quarterValue));"),
("targetWithinHour = ceilTo5((quarterIndex + 0.5) * quarterValue);","targetWithinHour = Math.max(targetWithinHour, ceilTo5((quarterIndex + 0.5) * quarterValue));"),
("targetWithinHour = floorTo5((quarterIndex + 1) * quarterValue);","targetWithinHour = Math.max(targetWithinHour, floorTo5((quarterIndex + 1) * quarterValue));"),
("targetWithinHour = ceilTo5((quarterIndex + 1) * quarterValue);","targetWithinHour = Math.max(targetWithinHour, ceilTo5((quarterIndex + 1) * quarterValue));"),
]
for old, new in pairs:
    if source.count(old) != 1:
        raise SystemExit(f"Expected one occurrence of {old!r}; refusing to patch")
    source = source.replace(old, new, 1)
path.write_text(source)
print("PASS applied monotonic cumulative target patch")
