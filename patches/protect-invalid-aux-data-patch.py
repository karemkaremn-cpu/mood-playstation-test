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
if s.count('statePrimaryNeedsRecovery = true;') < 4:
    raise SystemExit('Expected fail-closed recovery flags for inventory and offers')
p.write_text(s)
