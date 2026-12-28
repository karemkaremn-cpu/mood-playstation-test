from pathlib import Path
import re

ROOT = Path(".")
app_path = ROOT / "_site" / "index.html"
engine_path = ROOT / "patches" / "pricing-engine-v1-1.js"

if not app_path.is_file() or not engine_path.is_file():
    raise SystemExit("Required application or V1.1 engine source is missing.")

source = app_path.read_text(encoding="utf-8")
engine = engine_path.read_text(encoding="utf-8")

if source.count("/* Billing Engine — cumulative target pricing") != 1:
    raise SystemExit("Expected exactly one central billing section; refusing integration.")
if "const MoodPricingEngineV11" in source:
    raise SystemExit("V1.1 engine already appears in the application; refusing duplicate injection.")
if engine.count("const MoodPricingEngineV11 = Object.freeze({") != 1:
    raise SystemExit("Expected one V1.1 export object; refusing to wrap unknown source.")

engine = engine.replace('"use strict";', "", 1)
engine = engine.replace(
    "const MoodPricingEngineV11 = Object.freeze({",
    "return Object.freeze({",
    1,
)
node_exports = """if (typeof module !== "undefined" && module.exports) {
  module.exports = MoodPricingEngineV11;
}
if (typeof globalThis !== "undefined") {
  globalThis.MoodPricingEngineV11 = MoodPricingEngineV11;
}
"""
if engine.count(node_exports) != 1:
    raise SystemExit("Expected the exact Node/browser export footer; refusing integration.")
engine = engine.replace(node_exports, "", 1)

wrapped_engine = (
    "      // Mood PlayStation Pricing Engine V1.1 — isolated runtime module.\n"
    "      const MoodPricingEngineV11 = (() => {\n"
    + engine.rstrip()
    + "\n      })();\n\n"
)

marker = "      /* Billing Engine — cumulative target pricing"
source = source.replace(marker, wrapped_engine + marker, 1)

old_comment = """      /* Billing Engine — cumulative target pricing (approved 2026-12-20 rules)
         - Four 15-minute quarters per hour.
         - Within each quarter, target stations are minute 5, 8, 9 and 10.
         - Stations 5/8 use the half-quarter target; 9/10 use the full-quarter target.
         - Round down at 5 and 9; round up at 8 and 10, always to a multiple of 5.
         - The target remains unchanged between stations and reaches the hourly rate
           exactly at minute 60. Completed hours are charged at the full hourly rate.
         - Pricing is intentionally independent of collection/deferred-payment logic.
         - Time is billed in completed whole minutes; seconds do not advance the target. */
"""
if source.count(old_comment) != 1:
    raise SystemExit("Expected exactly one legacy billing comment; refusing to leave stale pricing documentation.")
v11_comment = """      /* Billing Engine — cumulative target pricing (approved V1.1 arrival-window engine)
         - The independent V1.1 solver computes the full hourly increase schedule from the approved rules.
         - Quarter targets, arrival windows, grace intervals, increment sizes and all eight ranking criteria
           are enforced inside MoodPricingEngineV11; no old fixed-station schedule is used.
         - Every existing caller continues through calculateCumulativeHourlyTarget/calculateTimeCost.
         - Collection caps, deferred-payment handling, invoices and payment ledgers remain separate. */
"""
source = source.replace(old_comment, v11_comment, 1)

pattern = re.compile(
    r"function calculateCumulativeHourlyTarget\(minutes, hourlyRate\) \{.*?\n      \}",
    re.S,
)
billing_marker = "      /* Billing Engine — cumulative target pricing"
billing_position = source.index(billing_marker)
billing_section = source[billing_position:]
matches = list(pattern.finditer(billing_section))
if len(matches) != 1:
    raise SystemExit(
        f"Expected exactly one central calculation function after billing marker, found {len(matches)}."
    )

replacement = """function calculateCumulativeHourlyTarget(minutes, hourlyRate) {
        return MoodPricingEngineV11.calculateCumulativeHourlyTarget(minutes, hourlyRate);
      }"""
source = source[:billing_position] + pattern.sub(replacement, billing_section, count=1)

if source.count("const MoodPricingEngineV11 = (() => {") != 1:
    raise SystemExit("V1.1 isolated module insertion check failed.")
if source.count("return MoodPricingEngineV11.calculateCumulativeHourlyTarget(minutes, hourlyRate);") != 1:
    raise SystemExit("Central calculation delegation check failed.")
if source.count("function calculateTimeCost(minutes, hourlyRate, options = {})") != 1:
    raise SystemExit("Existing calculateTimeCost API was unexpectedly changed or removed.")

required_call_sites = ["calculateTimeCost(ms / 60000, run.rate)","calculateTimeCost(plannedMins, curRate, { isOvertime: false, isInitialSession: false })","calculateTimeCost(plannedVal, rate, { isOvertime: false, isInitialSession: false })","calculateTimeCost(segMins, seg.rate)"]
for call_site in required_call_sites:
    if source.count(call_site) != 1:
        raise SystemExit("Existing billing caller missing or duplicated: " + call_site)

app_path.write_text(source, encoding="utf-8")
print("PASS: V1.1 engine injected once; existing central API delegates to it.")
print("PASS: calculateTimeCost and all other application code were left intact.")
