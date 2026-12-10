- Lab grouping: `parse-medical-pdf/labGroups.ts` is shared with the browser; screen, preview and print use `buildLabTables`+`fetchVisitLabs` so they cannot diverge. No regex lookbehind.

- Store ambulatory surgery fields in visit protocol JSON, keep operation name/date at the top level for postoperative lookup, and persist the journal row id for repeat-save updates, so existing clinical records and postoperative follow-ups stay compatible.
