from pathlib import Path
p = Path('_site/index.html')
s = p.read_text()
old_footer = """            <div class="modal-footer-2">
              <button type="button" class="action-btn rose" id="wd-cancel-btn">إلغاء</button>
"""
new_footer = """            <div id="wd-closed-day-warning"></div>
            <div class="modal-footer-2">
              <button type="button" class="action-btn rose" id="wd-cancel-btn">إلغاء</button>
"""
if s.count(old_footer) != 1:
    raise SystemExit(f'Expected one work-date modal footer, found {s.count(old_footer)}')
s = s.replace(old_footer, new_footer)
old_handler = """          if ($('wd-apply-btn')) {
            $('wd-apply-btn').addEventListener('click', () => {
              const chosen = `${selYear}-${pad2(selMonth)}-${pad2(selDay)}`;
              appState.workDate = chosen;
              expandedSessionId = null;
              expandedHistoryId = null;
              queueSave();
              closeModalBox(1);
              syncHeader();
              renderSessions();
              renderHistory();
              showToast('تم تغيير تاريخ يوم العمل إلى ' + formatWorkDateArabic(chosen));
            });
          }
"""
new_handler = """          if ($('wd-apply-btn')) {
            $('wd-apply-btn').addEventListener('click', async () => {
              const chosen = `${selYear}-${pad2(selMonth)}-${pad2(selDay)}`;
              const existingClosure = (appState.dailyClosures || []).find((item) => item.workDate === chosen);
              const applyChosenDate = async () => {
                const previousWorkDate = appState.workDate;
                appState.workDate = chosen;
                const saved = await saveStateNow();
                if (!saved) {
                  appState.workDate = previousWorkDate;
                  syncHeader();
                  renderSessions();
                  renderHistory();
                  showToast('تعذر حفظ تاريخ يوم العمل؛ لم يتم تغيير التاريخ.');
                  return false;
                }
                expandedSessionId = null;
                expandedHistoryId = null;
                closeModalBox(1);
                syncHeader();
                renderSessions();
                renderHistory();
                showToast('تم تغيير تاريخ يوم العمل إلى ' + formatWorkDateArabic(chosen));
                return true;
              };
              if (existingClosure && chosen !== currentKey) {
                const warning = $('wd-closed-day-warning');
                if (!warning) return;
                warning.innerHTML = `
                  <div class="inline-confirm-box" style="margin-top:10px">
                    <span style="color:var(--ps-amber)">تنبيه: هذا اليوم سبق إغلاقه. إعادة فتحه تسمح بإضافة معاملات جديدة، وسيُحدّث ملخصه عند إغلاقه مرة أخرى. لن تُحذف سجلاته السابقة. هل تريد المتابعة؟</span>
                    <div class="row-2-cols">
                      <button type="button" class="action-btn rose sm" id="wd-reopen-cancel">رجوع</button>
                      <button type="button" class="action-btn sky sm" id="wd-reopen-confirm">تأكيد فتح اليوم</button>
                    </div>
                  </div>`;
                $('wd-reopen-cancel')?.addEventListener('click', () => { warning.innerHTML = ''; });
                $('wd-reopen-confirm')?.addEventListener('click', async (event) => {
                  const button = event.currentTarget;
                  if (button.disabled) return;
                  button.disabled = true;
                  button.textContent = 'جارٍ الحفظ...';
                  const applied = await applyChosenDate();
                  if (!applied) { button.disabled = false; button.textContent = 'تأكيد فتح اليوم'; }
                });
                return;
              }
              await applyChosenDate();
            });
          }
"""
if s.count(old_handler) != 1:
    raise SystemExit(f'Expected one work-date apply handler, found {s.count(old_handler)}')
p.write_text(s.replace(old_handler, new_handler))
