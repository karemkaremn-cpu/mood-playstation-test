// Defensive structural validation for persisted and restored business data.
export function validateBusinessState(value) {
  const obj = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const finiteNonNegative = x => Number.isFinite(Number(x)) && Number(x) >= 0;
  const validDateKey = x => {
    if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
    const [year, month, day] = x.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  };
  const validOptionalPositiveInteger = x => x == null || (Number.isSafeInteger(Number(x)) && Number(x) > 0);
  if (!obj(value) || !Array.isArray(value.sessions) || !Array.isArray(value.history) || !Array.isArray(value.customers)) {
    return { ok: false, reason: 'invalid-root' };
  }
  if ((value.workDate != null && !validDateKey(value.workDate)) ||
      (value.lastAutoDateKey != null && !validDateKey(value.lastAutoDateKey))) return { ok: false, reason: 'invalid-work-date' };
  if (!validOptionalPositiveInteger(value.nextSessionNumber)) return { ok: false, reason: 'invalid-session-sequence' };
  if (!value.history.every(obj) || !value.customers.every(obj)) return { ok: false, reason: 'invalid-record-list' };
  if (value.dailyClosures != null && (!Array.isArray(value.dailyClosures) || !value.dailyClosures.every(entry =>
    obj(entry) && validDateKey(entry.workDate) && finiteNonNegative(entry.closedAt) &&
    obj(entry.summary) && Object.values(entry.summary).length > 0 &&
    Object.values(entry.summary).every(v => Number.isFinite(Number(v)))))) return { ok: false, reason: 'invalid-daily-closures' };
  if (value.expenses != null && (!Array.isArray(value.expenses) || !value.expenses.every(entry =>
    obj(entry) && typeof entry.title === 'string' && entry.title.trim().length > 0 &&
    finiteNonNegative(entry.amount) && (entry.time == null || finiteNonNegative(entry.time)) &&
    (entry.workDate == null || validDateKey(entry.workDate))))) return { ok: false, reason: 'invalid-expenses' };
  if (value.menu != null && (!Array.isArray(value.menu) || !value.menu.every(item =>
    obj(item) && typeof item.name === 'string' && item.name.trim().length > 0 && finiteNonNegative(item.price)))) {
    return { ok: false, reason: 'invalid-menu' };
  }
  if (!value.customers.every(customer => typeof customer.name === 'string' &&
    (customer.points == null || finiteNonNegative(customer.points)) &&
    (customer.phone == null || typeof customer.phone === 'string'))) return { ok: false, reason: 'invalid-customers' };
  for (const entry of value.history) {
    for (const key of ['startedAt','endedAt','totalMin','playTotal','overtimeCost','overtimeMs','drinksTotal','grand','paid','remaining','cashReceived','refunded']) {
      if (entry[key] != null && !finiteNonNegative(entry[key])) return { ok: false, reason: 'invalid-history-values' };
    }
    if (entry.workDate != null && !validDateKey(entry.workDate)) return { ok: false, reason: 'invalid-history-date' };
  }
  for (const record of [...value.sessions, ...value.history]) {
    if (record.sessionNo != null && !validOptionalPositiveInteger(record.sessionNo)) return { ok: false, reason: 'invalid-session-number' };
  }
  for (const session of value.sessions) {
    if (!obj(session) || !Array.isArray(session.segments) || session.segments.length === 0) return { ok: false, reason: 'invalid-session' };
    for (let i = 0; i < session.segments.length; i++) {
      const seg = session.segments[i];
      if (!obj(seg) || !finiteNonNegative(seg.from) || !['single','multi'].includes(seg.mode) ||
          (seg.to != null && (!finiteNonNegative(seg.to) || Number(seg.to) < Number(seg.from))) ||
          (seg.rate != null && !finiteNonNegative(seg.rate)) || (i < session.segments.length - 1 && seg.to == null) ||
          (i > 0 && Number(seg.from) < Number(session.segments[i - 1].to))) return { ok: false, reason: 'invalid-segment' };
    }
    if (session.drinks != null && (!Array.isArray(session.drinks) || !session.drinks.every(d => obj(d) &&
      (d.qty == null || finiteNonNegative(d.qty)) && (d.price == null || finiteNonNegative(d.price))))) return { ok: false, reason: 'invalid-drinks' };
    if (session.payments != null && (!Array.isArray(session.payments) || !session.payments.every(p => obj(p) && finiteNonNegative(p.amount)))) return { ok: false, reason: 'invalid-payments' };
    const queue = session.collectionState?.deferredQueue;
    if (queue != null && (!Array.isArray(queue) || !queue.every(q => obj(q) && ['amount','remaining','appearedAt','dueAt','immediateRemaining'].every(k => finiteNonNegative(q[k]))))) return { ok: false, reason: 'invalid-deferred-queue' };
  }
  return { ok: true };
}
