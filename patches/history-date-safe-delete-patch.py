from pathlib import Path
p = Path('_site/index.html')
s = p.read_text()
old_time = """                  ${!isSale ? `<span class="hc-time">${formatClock(h.startedAt)} - ${formatClock(h.endedAt)} (${formatDuration(h.totalMin)})</span>` : ''}
"""
new_time = """                  ${!isSale ? `<span class="info-pill hc-date" title="تاريخ الجلسة">${escapeHtml(formatWorkDateArabic(h.workDate || getLocalDateKey(h.endedAt || h.time || Date.now())))}</span>` : ''}
                  ${!isSale ? `<span class="hc-time">${formatClock(h.startedAt)} - ${formatClock(h.endedAt)} (${formatDuration(h.totalMin)})</span>` : ''}
"""
if s.count(old_time) != 1: raise SystemExit('Expected one history time display')
s = s.replace(old_time, new_time)
old_end = """                    </div>
                  </div>` : ''}
              </article>`;
"""
new_end = """                    </div>
                    ${!isSale ? `
                      <div class="row-2-cols" style="margin-top:10px">
                        <button type="button" class="action-btn rose sm" data-delete-history="${escapeHtml(h.id)}">حذف سجل الجلسة</button>
                      </div>
                      <div class="inline-confirm-box" data-delete-confirm-area="${escapeHtml(h.id)}" style="display:none;margin-top:8px">
                        <span style="color:var(--ps-amber)">سيتم حذف سجل هذه الجلسة فقط، وإعادة حساب ملخص يومها إن كان مغلقاً. يمكنك التراجع فوراً عن الحذف.</span>
                        <div class="row-2-cols">
                          <button type="button" class="action-btn rose sm" data-confirm-delete-history="${escapeHtml(h.id)}">تأكيد الحذف</button>
                          <button type="button" class="action-btn sky sm" data-cancel-delete-history="${escapeHtml(h.id)}">إلغاء</button>
                        </div>
                      </div>` : ''}
                  </div>` : ''}
              </article>`;
"""
if s.count(old_end) != 1: raise SystemExit('Expected one history details ending')
s = s.replace(old_end, new_end)
needle = """      /* Finished sessions history */
      function renderHistory() {
"""
helper = """      /* Delete one ended session with undo and a matching closed-day snapshot update. */
      async function deleteFinishedSessionRecord(historyId) {
        const target = (appState.history || []).find((item) => String(item.id) === String(historyId) && item.kind !== 'sale');
        if (!target) return;
        const previousState = clone(appState);
        const recordDate = target.workDate || getLocalDateKey(target.endedAt || target.time || Date.now());
        try {
          pushUndoSnapshot('حذف سجل جلسة منتهية');
          appState.history = appState.history.filter((item) => String(item.id) !== String(historyId));
          const closureIndex = (appState.dailyClosures || []).findIndex((item) => item.workDate === recordDate);
          if (closureIndex >= 0) {
            const previousClosure = appState.dailyClosures[closureIndex];
            const refreshed = createDailyClosureRecord(recordDate, previousClosure.closedAt);
            refreshed.id = previousClosure.id || refreshed.id;
            refreshed.closedAt = previousClosure.closedAt;
            appState.dailyClosures[closureIndex] = refreshed;
          }
          const saved = await saveStateNow();
          if (!saved) throw new Error('history-delete-save-failed');
          expandedHistoryId = null;
          renderHistory();
          syncHeader();
          showToast('تم حذف سجل الجلسة وإعادة مطابقة ملخص يومها. يمكنك التراجع عن الحذف.');
        } catch (error) {
          appState = previousState;
          renderHistory();
          syncHeader();
          showToast('تعذر حفظ حذف الجلسة؛ لم يتم حذف السجل أو تغيير ملخص اليوم.');
        }
      }

      /* Finished sessions history */
      function renderHistory() {
"""
if s.count(needle) != 1: raise SystemExit('Could not find history renderer insertion point')
s = s.replace(needle, helper)
needle_bind = """        list.querySelectorAll('[data-toggle-hist]').forEach((el) => {
          el.addEventListener('click', () => {
            const hid = toNum(el.getAttribute('data-toggle-hist'));
            expandedHistoryId = expandedHistoryId === hid ? null : hid;
            renderHistory();
          });
        });

        refreshSummaryStats();
"""
new_bind = """        list.querySelectorAll('[data-toggle-hist]').forEach((el) => {
          el.addEventListener('click', () => {
            const hid = toNum(el.getAttribute('data-toggle-hist'));
            expandedHistoryId = expandedHistoryId === hid ? null : hid;
            renderHistory();
          });
        });
        list.querySelectorAll('[data-delete-history]').forEach((button) => {
          button.addEventListener('click', (event) => {
            event.stopPropagation();
            const id = button.getAttribute('data-delete-history');
            const area = list.querySelector('[data-delete-confirm-area="' + id + '"]');
            if (area) area.style.display = 'block';
          });
        });
        list.querySelectorAll('[data-cancel-delete-history]').forEach((button) => {
          button.addEventListener('click', (event) => {
            event.stopPropagation();
            const id = button.getAttribute('data-cancel-delete-history');
            const area = list.querySelector('[data-delete-confirm-area="' + id + '"]');
            if (area) area.style.display = 'none';
          });
        });
        list.querySelectorAll('[data-confirm-delete-history]').forEach((button) => {
          button.addEventListener('click', async (event) => {
            event.stopPropagation();
            if (button.disabled) return;
            button.disabled = true;
            button.textContent = 'جارٍ الحفظ...';
            await deleteFinishedSessionRecord(button.getAttribute('data-confirm-delete-history'));
          });
        });

        refreshSummaryStats();
"""
if s.count(needle_bind) != 1: raise SystemExit('Could not find history event binding block')
s = s.replace(needle_bind, new_bind)
p.write_text(s)
