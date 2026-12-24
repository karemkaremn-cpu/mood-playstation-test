from pathlib import Path
p = Path('_site/index.html')
s = p.read_text()
s = s.replace(
"""          if (valid.length !== arr.length) { stateRecoveryWarning = true; preserveRecoveryBackup(INV_KEY, raw); }
          return valid;
        } catch (err) {
          if (raw != null) { stateRecoveryWarning = true; preserveRecoveryBackup(INV_KEY, raw); }
""",
"""          if (valid.length !== arr.length) {
            stateRecoveryWarning = true;
            statePrimaryNeedsRecovery = true;
            preserveRecoveryBackup(INV_KEY, raw);
          }
          return valid;
        } catch (err) {
          if (raw != null) {
            stateRecoveryWarning = true;
            statePrimaryNeedsRecovery = true;
            preserveRecoveryBackup(INV_KEY, raw);
          }
""")
s = s.replace(
"""          if (valid.length !== arr.length) { stateRecoveryWarning = true; preserveRecoveryBackup(OFFERS_KEY, raw); }
          return valid;
        } catch (err) {
          if (raw != null) { stateRecoveryWarning = true; preserveRecoveryBackup(OFFERS_KEY, raw); }
""",
"""          if (valid.length !== arr.length) {
            stateRecoveryWarning = true;
            statePrimaryNeedsRecovery = true;
            preserveRecoveryBackup(OFFERS_KEY, raw);
          }
          return valid;
        } catch (err) {
          if (raw != null) {
            stateRecoveryWarning = true;
            statePrimaryNeedsRecovery = true;
            preserveRecoveryBackup(OFFERS_KEY, raw);
          }
""")
old_closures = """            const dailyClosures = Array.isArray(parsed.dailyClosures) ? parsed.dailyClosures.filter((entry) =>
              isObject(entry) && typeof entry.workDate === 'string' && typeof entry.closedAt === 'number' &&
              isObject(entry.summary) && Object.values(entry.summary).every((value) => Number.isFinite(Number(value)))) : []; 
"""
new_closures = """            const dailyClosures = Array.isArray(parsed.dailyClosures) ? parsed.dailyClosures.filter((entry) =>
              isObject(entry) && typeof entry.workDate === 'string' && /^\\d{4}-\\d{2}-\\d{2}$/.test(entry.workDate) &&
              (() => { const [y, m, d] = entry.workDate.split('-').map(Number); const dt = new Date(Date.UTC(y, m - 1, d)); return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d; })() &&
              Number.isFinite(Number(entry.closedAt)) && Number(entry.closedAt) >= 0 &&
              isObject(entry.summary) && Object.keys(entry.summary).length > 0 &&
              Object.values(entry.summary).every((value) => Number.isFinite(Number(value)))) : [];
"""
if s.count(old_closures) != 1:
    raise SystemExit(f'Expected one daily-closure loader filter, found {s.count(old_closures)}')
s = s.replace(old_closures, new_closures)
if s.count('statePrimaryNeedsRecovery = true;') < 4:
    raise SystemExit('Expected fail-closed recovery flags for inventory and offers')
p.write_text(s)
