- Lab grouping: `parse-medical-pdf/labGroups.ts` is shared with the browser; screen, preview and print use `buildLabTables`+`fetchVisitLabs` so they cannot diverge. No regex lookbehind.

- Store ambulatory surgery fields in visit protocol JSON, keep operation name/date at the top level for postoperative lookup, and persist the journal row id for repeat-save updates, so existing clinical records and postoperative follow-ups stay compatible.

- Visit duration lives only in `visit_timings`/`visit_timing_events` and is written solely through `visit_timing_*` database functions with server time; `VisitTimerBar` and `requestAutoStart` stay separate from protocol save, import and print, so a timer failure can never block clinical work and patient_visits stays untouched.
