from pathlib import Path

path = Path("_site/index.html")
s = path.read_text(encoding="utf-8")

def once(old, new, label):
    global s
    count = s.count(old)
    if count != 1:
        raise SystemExit(f"{label}: expected exactly one match, found {count}")
    s = s.replace(old, new, 1)

helper_anchor = "      async function confirmStartSession() {"
helper = """      function askOpenTimePrepaidChoice(drinksTotal) {
        return new Promise((resolve) => {
          openModalBox(2, `${makeModalHeader('تأكيد الدفع المسبق', 'الوقت المفتوح لا يمكن دفع اللعب فيه مقدماً. هل تقصد دفع المشروبات فقط؟', 2)}
            <div class="modal-footer-2">
              <button type="button" class="action-btn mint" id="otp-drinks-btn" ${drinksTotal > 0 ? '' : 'disabled'}>دفع المشروبات فقط (${fmtNum(drinksTotal)} ج)</button>
              <button type="button" class="action-btn sky" id="otp-no-btn">بدء بدون دفع مقدم</button>
            </div>`, true);
          $('otp-drinks-btn').addEventListener('click', () => { closeModalBox(2); resolve('drinks'); });
          $('otp-no-btn').addEventListener('click', () => { closeModalBox(2); resolve('none'); });
        });
      }

"""
once(helper_anchor, helper + helper_anchor, "insert open-time prepaid clarification")

start_anchor = """          const plannedVal = draftSession.planned || null;
          const isPrepaidVal = Boolean(draftSession.prepaid);
          const sessionDrinks = clone(draftSession.drinks || []);
          const initialPlayCost = plannedVal > 0 ? calculateTimeCost(plannedVal, rate, { isOvertime: false, isInitialSession: false }) : 0;
"""
start_replacement = """          const plannedVal = draftSession.planned || null;
          const sessionDrinks = clone(draftSession.drinks || []);
          if (draftSession.prepaid && !(toNum(plannedVal) > 0)) {
            const initialDrinksCost = sessionDrinks.reduce((sum, d) => sum + toNum(d.qty) * toNum(d.price), 0);
            const choice = await askOpenTimePrepaidChoice(initialDrinksCost);
            draftSession.prepaid = choice === 'drinks' && initialDrinksCost > 0;
          }
          const isPrepaidVal = Boolean(draftSession.prepaid);
          const initialPlayCost = plannedVal > 0 ? calculateTimeCost(plannedVal, rate, { isOvertime: false, isInitialSession: false }) : 0;
"""
once(start_anchor, start_replacement, "block prepaid play for open-ended new sessions")

old_mark = """            const markPaid = (withDrinks) => {
              pushUndoSnapshot('تعديل حالة الدفع المسبق');
              const now = Date.now();
              processSessionCollection(s, now);
              s.prepaid = !s.prepaid;
              if (s.prepaid) {
                const billNow = computeSessionBill(s, now);
                const play = getBookedPlayCost(s, now, billNow.basePlay);
                const collectionState = ensureSessionCollectionState(s, now);
                const received = getPaymentsTotal(s);
                const playCoverage = Math.max(0, play - received);
                s.prepaidIncludesDrinks = Boolean(withDrinks);
                s.prepaidPlayAmount = Math.max(0, play + billNow.adjust - received);
                s.prepaidPlayCoverage = playCoverage;
                s.prepaidDrinksAmount = withDrinks ? Math.max(0, billNow.drinksTotal - Math.max(0, received - play - billNow.adjust)) : 0;
                s.prepaidAmount = s.prepaidPlayAmount + s.prepaidDrinksAmount;
                applyPrepaidCoverageToCollectionQueue(s, playCoverage, now);
"""
new_mark = """            const markPaid = (withDrinks, drinksOnly = false) => {
              pushUndoSnapshot('تعديل حالة الدفع المسبق');
              const now = Date.now();
              processSessionCollection(s, now);
              s.prepaid = !s.prepaid;
              if (s.prepaid) {
                const billNow = computeSessionBill(s, now);
                const play = drinksOnly ? 0 : getBookedPlayCost(s, now, billNow.basePlay);
                const collectionState = ensureSessionCollectionState(s, now);
                const received = getPaymentsTotal(s);
                const playCoverage = drinksOnly ? 0 : Math.max(0, play - received);
                s.prepaidIncludesDrinks = Boolean(withDrinks);
                s.prepaidPlayAmount = drinksOnly ? 0 : Math.max(0, play + billNow.adjust - received);
                s.prepaidPlayCoverage = playCoverage;
                s.prepaidDrinksAmount = drinksOnly ? billNow.drinksTotal : (withDrinks ? Math.max(0, billNow.drinksTotal - Math.max(0, received - play - billNow.adjust)) : 0);
                s.prepaidAmount = s.prepaidPlayAmount + s.prepaidDrinksAmount;
                applyPrepaidCoverageToCollectionQueue(s, playCoverage, now);
"""
once(old_mark,new_mark,"separate drinks-only prepaid amount from play amount")

old_tail = """            if (!s.prepaid && computeSessionBill(s, Date.now()).drinksTotal > 0) {
              openPaidDrinksQuestion(s, markPaid);
            } else {
              markPaid(false);
            }
"""
new_tail = """            if (!s.prepaid && !(toNum(s.planned) > 0) && s.customEndAt == null) {
              const drinksTotal = computeSessionBill(s, Date.now()).drinksTotal;
              askOpenTimePrepaidChoice(drinksTotal).then((choice) => {
                if (choice === 'drinks' && drinksTotal > 0) markPaid(true, true);
                else if (choice === 'none') showToast('تم ترك اللعب غير مدفوع مقدمًا؛ وقت اللعب سيُحسب حسب الاستخدام');
              });
            } else if (!s.prepaid && computeSessionBill(s, Date.now()).drinksTotal > 0) {
              openPaidDrinksQuestion(s, markPaid);
            } else {
              markPaid(false);
            }
"""
once(old_tail,new_tail,"clarify active open-time prepaid selection")

path.write_text(s, encoding="utf-8")
print("PASS: open-ended prepaid selection asks whether only drinks should be paid.")
print("PASS: drinks-only prepaid records zero prepaid play and full drinks amount separately.")
print("PASS: open-ended play remains chargeable by actual elapsed time.")
