# Amperaa v3 — Test Report

## Session 1 (iteration_3 + follow-up fixes)
- Backend: new tests/test_v3_i18n_analytics.py 16/16 pass. Regression test_amperaa_api.py + test_core.py: 27/28 pass, plus 1 flaky fixture that passes on rerun.
- Seed safety checked by hand: a changed password survives a backend restart; user ids unchanged; original password restored.
- UI (375px and 1440px): language pill EN/HI/GU, translated strings and suggestions, choice persists after reload; header Info and Review icons; bottom nav without Info; attribution toggle; console brand link; date filter presets and custom.
- Fixed after the report: analytics range stored per view (super vs each store); custom inputs fill from bounds and Apply is disabled outside the store bounds; a reset button appears on range errors; template language must be en/hi/gu (select in the form); super dashboard "top stores" uses the selected range; new stores get the v3 defaults. These fixes were checked with curl and a screenshot, but no full test run was repeated.
