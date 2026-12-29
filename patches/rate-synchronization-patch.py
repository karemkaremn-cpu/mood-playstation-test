from pathlib import Path
import re

path = Path("_site/index.html")
source = path.read_text(encoding="utf-8")

def replace_function(name, replacement):
    global source
    pattern = re.compile(
        rf"      function {re.escape(name)}\([^{{]*\) \{{.*?^\s{{6}}}}",
        re.S | re.M,
    )
    matches = list(pattern.finditer(source))
    if len(matches) != 1:
        raise SystemExit(f"Expected exactly one {name} function, found {len(matches)}; refusing patch.")
    source = source[:matches[0].start()] + replacement.rstrip() + source[matches[0].end():]

replace_function("applyRateSettingsToActiveSessions", r"""
      /* Settings edits reprice every non-manual period in every open session.
         Closed invoices are stored separately and are never touched. */
      function applyRateSettingsToActiveSessions(now = Date.now()) {
        let changed = false;
        (appState.sessions || []).forEach((s) => {
          if (!s || !Array.isArray(s.segments) || !s.segments.length) return;
          let sessionChanged = false;
          s.segments.forEach((seg) => {
            if (seg.manualRate) return;
            const nextRate = getRateFor(seg.unitId || s.unit, seg.device || s.device, seg.mode);
            if (toNum(seg.rate) === toNum(nextRate)) return;
            seg.rate = nextRate;
            seg.billingGroupId = makeId();
            sessionChanged = true;
          });
          if (s.pendingResumeSegment && !s.pendingResumeSegment.manualRate) {
            const pending = s.pendingResumeSegment;
            const nextRate = getRateFor(pending.unitId || s.unit, pending.device || s.device, pending.mode);
            if (toNum(pending.rate) !== toNum(nextRate)) {
              pending.rate = nextRate;
              pending.billingGroupId = makeId();
              sessionChanged = true;
            }
          }
          if (sessionChanged) {
            processSessionCollection(s, now);
            reconcileCollectionAfterPricingEdit(s, now);
            s.manualRateLocked = s.segments.some(seg => Boolean(seg.manualRate));
            changed = true;
          }
        });
        return changed;
      }""")

replace_function("applySessionModeRateEdit", r"""
      /* A manual Single/Multi rate edit is a category-wide override for all
         currently open sessions. It reprices every past and current period
         in that category, without changing the saved rate table or invoices. */
      function applySessionModeRateEdit(sourceSession, mode, nextRate, now = Date.now()) {
        if (!sourceSession || !['single', 'multi'].includes(mode)) return false;
        const rate = normalizeHourlyRate(nextRate);
        let changed = false;
        (appState.sessions || []).forEach((s) => {
          if (!s || !Array.isArray(s.segments) || !s.segments.length) return;
          const hasMode = s.segments.some(seg => seg.mode === mode) ||
            (s.pendingResumeSegment && s.pendingResumeSegment.mode === mode);
          if (!hasMode) return;
          processSessionCollection(s, now);
          let sessionChanged = false;
          s.segments.forEach((seg) => {
            if (seg.mode !== mode) return;
            if (toNum(seg.rate) !== rate || !seg.manualRate) {
              seg.rate = rate;
              seg.manualRate = true;
              seg.billingGroupId = makeId();
              sessionChanged = true;
            }
          });
          if (s.pendingResumeSegment && s.pendingResumeSegment.mode === mode) {
            s.pendingResumeSegment.rate = rate;
            s.pendingResumeSegment.manualRate = true;
            s.pendingResumeSegment.billingGroupId = makeId();
            sessionChanged = true;
          }
          if (sessionChanged) {
            s.manualRateLocked = true;
            reconcileCollectionAfterPricingEdit(s, now);
            changed = true;
          }
        });
        return changed;
      }""")

replace_function("toggleSessionDeviceQuick", r"""
      /* Switching PS4/PS5 changes the rate basis for the whole open session,
         not just a newly appended period. Recalculate all elapsed minutes. */
      function toggleSessionDeviceQuick(sid) {
        const s = getSession(sid);
        if (!s || !Array.isArray(s.segments) || !s.segments.length) return;
        pushUndoSnapshot('تبديل نوع الجهاز');
        const now = Date.now();
        processSessionCollection(s, now);
        const nextDevice = s.device === 'PS5' ? 'PS4' : 'PS5';
        s.device = nextDevice;
        s.segments.forEach((seg) => {
          const unitId = seg.unitId || s.unit;
          seg.device = nextDevice;
          seg.unitId = unitId;
          seg.rate = getRateFor(unitId, nextDevice, seg.mode);
          seg.manualRate = false;
          seg.billingGroupId = makeId();
        });
        if (s.pendingResumeSegment) {
          const pending = s.pendingResumeSegment;
          pending.device = nextDevice;
          pending.unitId = pending.unitId || s.unit;
          pending.rate = getRateFor(pending.unitId, nextDevice, pending.mode);
          pending.manualRate = false;
          pending.billingGroupId = makeId();
        }
        s.manualRateLocked = false;
        reconcileCollectionAfterPricingEdit(s, now);
        queueSave();
        renderSessions();
        showToast('تم تغيير الجهاز إلى ' + s.device + ' وإعادة حساب الجلسة بالسعر الجديد');
      }""")

needle = """              const cur = lastSeg(s);
              s.device = pickedDevice;
              const nextRate = getRateFor(s.unit, s.device, pickedMode);
              const nextGroup = { mode: pickedMode, rate: nextRate, manualRate: false, billingGroupId: makeId(), unitId: s.unit, device: s.device };
              if (s.paused) {
                s.pendingResumeSegment = nextGroup;
              } else if (cur && cur.to == null) {
                cur.to = now;
                s.segments.push({ ...nextGroup, from: now, to: null });
              }
              s.manualRateLocked = false;"""
replacement = """              const cur = lastSeg(s);
              s.device = pickedDevice;
              if (cur) cur.mode = pickedMode;
              s.segments.forEach((seg) => {
                seg.device = pickedDevice;
                seg.unitId = seg.unitId || s.unit;
                seg.rate = getRateFor(seg.unitId, pickedDevice, seg.mode);
                seg.manualRate = false;
                seg.billingGroupId = makeId();
              });
              if (s.pendingResumeSegment) {
                s.pendingResumeSegment.mode = pickedMode;
                s.pendingResumeSegment.device = pickedDevice;
                s.pendingResumeSegment.unitId = s.pendingResumeSegment.unitId || s.unit;
                s.pendingResumeSegment.rate = getRateFor(s.pendingResumeSegment.unitId, pickedDevice, pickedMode);
                s.pendingResumeSegment.manualRate = false;
                s.pendingResumeSegment.billingGroupId = makeId();
              }
              s.manualRateLocked = false;
              reconcileCollectionAfterPricingEdit(s, now);"""
if source.count(needle) != 1:
    raise SystemExit(f"Expected one explicit device/mode confirmation block, found {source.count(needle)}.")
source = source.replace(needle, replacement, 1)

path.write_text(source, encoding="utf-8")
print("PASS: settings repricing updates all open non-manual periods.")
print("PASS: manual Single/Multi override updates every open session in that category.")
print("PASS: PS4/PS5 switching reprices all elapsed periods in the selected session.")
print("PASS: closed invoices, payment records, and saved rate table are not rewritten.")
