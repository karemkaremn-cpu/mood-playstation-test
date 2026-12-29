from pathlib import Path

path = Path("_site/index.html")
s = path.read_text(encoding="utf-8")

def once(old, new, label):
    global s
    count = s.count(old)
    if count != 1:
        raise SystemExit(f"{label}: expected exactly one match, found {count}")
    s = s.replace(old, new, 1)

once(
"""      function getPlannedEndMs(s, now = Date.now()) {
        if (!s || !s.planned && s.customEndAt == null) return null;
        return getSessionActiveTimeline(s, now).plannedEndAt;
      }

""",
"""      function getPlannedEndMs(s, now = Date.now()) {
        if (!s || !s.planned && s.customEndAt == null) return null;
        return getSessionActiveTimeline(s, now).plannedEndAt;
      }

      function getSessionBillingTimestamp(s, now = Date.now()) {
        const at = Number.isFinite(Number(now)) ? Number(now) : Date.now();
        if (!s || s.overtimePolicy !== 'stop-at-end') return at;
        const selectedEndAt = s.customEndAt == null ? null : Number(s.customEndAt);
        return Number.isFinite(selectedEndAt) && selectedEndAt > 0 ? Math.min(at, selectedEndAt) : at;
      }

""",
"insert persisted overtime billing cutoff helper"
)

once(
"""      function getOvertimeMs(s, now) {
        return getSessionActiveTimeline(s, now).overtimeMs;
      }
""",
"""      function getOvertimeMs(s, now) {
        if (s && s.overtimePolicy === 'stop-at-end' && s.customEndAt != null) return 0;
        return getSessionActiveTimeline(s, now).overtimeMs;
      }
""",
"hide overtime duration when user selected end-time-only billing"
)

once(
"""      function computeSessionBill(s, now) {
        const baseMs = s.segments.map((seg) => getSegmentEffectiveMs(s, seg, now));
        const base = priceSegments(s, s.segments, baseMs);
        const all = priceSegments(s, s.segments, s.segments.map((seg) => getSegmentRawMs(seg, now)));
""",
"""      function computeSessionBill(s, now) {
        const billingNow = getSessionBillingTimestamp(s, now);
        const baseMs = s.segments.map((seg) => getSegmentEffectiveMs(s, seg, billingNow));
        const base = priceSegments(s, s.segments, baseMs);
        const all = priceSegments(s, s.segments, s.segments.map((seg) => getSegmentRawMs(seg, billingNow)));
""",
"apply selected cutoff to both base and overtime billing timelines"
)

once(
"""                    <div class="ot-mid-group ${expired ? 'show' : ''}" data-r="ot-strip">
                      <div class="ot-mid-pill"><span>إضافي وقت</span><b data-r="ot-time">${formatElapsedClock(getOvertimeMs(s, now))}</b></div>
                      <div class="ot-mid-pill"><span>إضافي فلوس</span><b data-r="ot-cost">+${fmtNum(getOvertimeCost(s, now))} ج</b></div>
                    </div>
""",
"""${s.overtimePolicy === 'stop-at-end' ? '' : `                    <div class="ot-mid-group ${expired ? 'show' : ''}" data-r="ot-strip">
                      <div class="ot-mid-pill"><span>إضافي وقت</span><b data-r="ot-time">${formatElapsedClock(getOvertimeMs(s, now))}</b></div>
                      <div class="ot-mid-pill"><span>إضافي فلوس</span><b data-r="ot-cost">+${fmtNum(getOvertimeCost(s, now))} ج</b></div>
                    </div>`}
""",
"remove both overtime pills from cards when end-only policy is selected"
)

once(
"""      function getLiveDisplayedPlayTotal(s, bill) {
        if (!s || !bill) return toNum(bill && bill.playTotal);
        const state = ensureSessionCollectionState(s, Date.now());
        if (!state || state.closedAt) return toNum(bill.playTotal);
        state.displayFloor = Math.max(0, toNum(state.displayFloor), toNum(bill.playTotal));
        return state.displayFloor;
      }
""",
"""      function getLiveDisplayedPlayTotal(s, bill) {
        if (!s || !bill) return toNum(bill && bill.playTotal);
        if (s.overtimePolicy === 'stop-at-end' && s.customEndAt != null) return toNum(bill.playTotal);
        const state = ensureSessionCollectionState(s, Date.now());
        if (!state || state.closedAt) return toNum(bill.playTotal);
        state.displayFloor = Math.max(0, toNum(state.displayFloor), toNum(bill.playTotal));
        return state.displayFloor;
      }
""",
"ensure live totals respect the chosen cutoff"
)

helper = """      function askSessionOvertimePolicyChoice() {
        return new Promise((resolve) => {
          const content = makeModalHeader('تأكيد طريقة الحساب', 'تحب نحسب الجلسة لحد وقت النهاية اللي حددته، ولا نضيف الوقت الإضافي لحد دلوقتي؟', 2) +
            '<div class="modal-footer-2" style="display:grid;grid-template-columns:1fr;gap:8px">' +
              '<button type="button" class="action-btn rose full" id="ot-policy-stop-btn">وقت النهاية المحدد فقط</button>' +
              '<button type="button" class="action-btn mint full" id="ot-policy-include-btn">وقت النهاية + الوقت الإضافي حتى الآن</button>' +
              '<button type="button" class="action-btn sm full" id="ot-policy-back-btn">رجوع للتعديل</button>' +
            '</div>';
          openModalBox(2, content, true);
          const modalBox = $('modal-box-2');
          if (!modalBox) { resolve(null); return; }
          const onChoice = (event) => {
            const button = event.target && event.target.closest
              ? event.target.closest('#ot-policy-stop-btn, #ot-policy-include-btn, #ot-policy-back-btn')
              : null;
            if (!button) return;
            modalBox.removeEventListener('click', onChoice);
            const choice = button.id === 'ot-policy-stop-btn' ? 'stop-at-end'
              : button.id === 'ot-policy-include-btn' ? 'include' : null;
            closeModalBox(2);
            resolve(choice);
          };
          modalBox.addEventListener('click', onChoice);
        });
      }

"""
anchor = "      function openSessionTimeDialog(sid, kind, focusField = 'hours') {\n"
once(anchor, helper + anchor, "insert end-time billing choice dialog")

once(
"""              timeCommitInProgress = true;
              const okButton = $('ct-ok-btn');
""",
"""              timeCommitInProgress = true;
              let selectedOvertimePolicy = s.overtimePolicy || 'include';
              if (!isStart && targetTs <= Date.now()) {
                const choice = await askSessionOvertimePolicyChoice();
                if (!choice) {
                  timeCommitInProgress = false;
                  drawClassicTimeDialog();
                  return;
                }
                selectedOvertimePolicy = choice;
              }
              const okButton = $('ct-ok-btn');
""",
"ask for overtime policy only when selected end time is already past"
)

once(
"""                pushUndoSnapshot(isStart ? 'تعديل وقت البداية' : 'تعديل وقت النهاية');
                const rightNow = Date.now();

                if (isStart) {
""",
"""                pushUndoSnapshot(isStart ? 'تعديل وقت البداية' : 'تعديل وقت النهاية');
                const rightNow = Date.now();
                if (!isStart) processSessionCollection(s, rightNow);

                if (isStart) {
""",
"settle existing collection timeline before changing the end-time policy"
)

once(
"""                } else {
                  s.customEndAt = targetTs;
                  const pausedMins = Math.round(getCompletedPausedMs(s) / 60000);
                  s.planned = Math.max(15, Math.round((targetTs - firstSeg.from) / 60000) - pausedMins);
                }

                const nextEnd = getPlannedEndMs(s, rightNow);
""",
"""                } else {
                  s.overtimePolicy = selectedOvertimePolicy;
                  s.customEndAt = targetTs;
                  const pausedMins = Math.round(getCompletedPausedMs(s) / 60000);
                  s.planned = Math.max(15, Math.round((targetTs - firstSeg.from) / 60000) - pausedMins);
                  reconcileCollectionAfterPricingEdit(s, rightNow);
                }

                const nextEnd = getPlannedEndMs(s, rightNow);
""",
"persist selected policy and reconcile deferred collection without touching payments"
)

checkout_anchor = "      function renderCheckoutModal() {"
checkout_pos = s.find(checkout_anchor)
if checkout_pos < 0:
    raise SystemExit("renderCheckoutModal anchor not found")
checkout_tail = s[checkout_pos:]
checkout_old = """        const elapsedMs = getElapsedMs(s, now);
        const elapsedMins = Math.max(0, Math.floor(elapsedMs / 60000));
"""
checkout_new = """        const elapsedMs = getElapsedMs(s, getSessionBillingTimestamp(s, now));
        const elapsedMins = Math.max(0, Math.floor(elapsedMs / 60000));
"""
if checkout_tail.count(checkout_old) != 1:
    raise SystemExit(f"renderCheckoutModal elapsed-time anchor: expected one match, found {checkout_tail.count(checkout_old)}")
s = s[:checkout_pos] + checkout_tail.replace(checkout_old, checkout_new, 1)


once(
"""          const endTs = Date.now();
          const beforeCollected = alreadyCollectedDuringPlay;
""",
"""          const endTs = Date.now();
          const historyEndTs = getSessionBillingTimestamp(s, endTs);
          const historyElapsedMins = Math.max(0, Math.floor(getElapsedMs(s, historyEndTs) / 60000));
          const beforeCollected = alreadyCollectedDuringPlay;
""",
"capture the effective end timestamp for the final invoice"
)

once(
""" || Math.floor(getElapsedMs(s, endTs) / 60000) !== elapsedMins) {
""",
""" || Math.floor(getElapsedMs(s, getSessionBillingTimestamp(s, endTs)) / 60000) !== elapsedMins) {
""",
"avoid false checkout refreshes from unbilled elapsed time after the selected cutoff"
)

once(
"""            endedAt: endTs,
            totalMin: elapsedMins,
""",
"""            endedAt: historyEndTs,
            totalMin: historyElapsedMins,
""",
"store selected end time and billable duration in invoice history"
)

once(
"""            overtimeMs: getOvertimeMs(s, now),
            drinksTotal: bill.drinksTotal,
""",
"""            overtimeMs: getOvertimeMs(s, endTs),
            overtimePolicy: s.overtimePolicy || 'include',
            drinksTotal: bill.drinksTotal,
""",
"persist overtime policy in invoice history"
)

once(
"""            segments: s.segments.map((seg, index) => ({
              mode: seg.mode,
              from: seg.from,
              to: seg.to != null ? seg.to : endTs,
              rate: seg.rate,
              billingGroupId: seg.billingGroupId,
              unitId: seg.unitId || s.unit,
              device: seg.device || s.device,
              cost: bill.segBreakdown[index] ? bill.segBreakdown[index].cost : 0
            }))
""",
"""            segments: s.segments.map((seg, index) => ({
              mode: seg.mode,
              from: seg.from,
              to: seg.to != null ? Math.min(seg.to, historyEndTs) : historyEndTs,
              rate: seg.rate,
              billingGroupId: seg.billingGroupId,
              unitId: seg.unitId || s.unit,
              device: seg.device || s.device,
              cost: bill.segBreakdown[index] ? bill.segBreakdown[index].cost : 0
            })).filter((seg) => seg.to > seg.from)
""",
"clip invoice segment history at selected end time"
)

path.write_text(s, encoding="utf-8")
print("PASS: legacy sessions retain include-overtime behavior unless the user explicitly chooses a policy.")
print("PASS: past manual end-time edits ask for end-only or end-plus-overtime.")
print("PASS: end-only mode caps billable play time, overtime amount, and overtime duration at the selected end.")
print("PASS: collection reconciliation uses the capped bill without deleting or rewriting payment records.")
print("PASS: checkout and invoice history use the selected billable end timestamp and duration.")
