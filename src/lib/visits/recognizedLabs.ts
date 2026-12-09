import {
  assignLabGroups,
  isLegacyLabGroup,
  labGroupRank,
} from "../../../supabase/functions/parse-medical-pdf/labGroups";

export interface GroupableLab {
  test_group?: string | null;
  test_name: string;
  value?: number | null;
  unit?: string | null;
  reference_min?: number | null;
  reference_max?: number | null;
  test_date?: string | null;
  needs_review?: boolean | null;
  source_document?: string | null;
}

export interface LabTableRow {
  name: string;
  unit: string | null;
  reference_min: number | null;
  reference_max: number | null;
  needs_review: boolean;
  /** Value per date key (ISO date, "" when the date is unknown). */
  cells: Record<string, number | null>;
}

export interface LabTable {
  title: string;
  /** Oldest first; more than one date means a comparison table. */
  dates: string[];
  rows: LabTableRow[];
}

const titlesOf = (rows: readonly GroupableLab[]) =>
  assignLabGroups(
    rows.map((r) => ({
      panel: isLegacyLabGroup(r.test_group, r.test_name) ? null : r.test_group,
      name: r.test_name,
      unit: r.unit,
      doc: r.source_document,
    })),
  );

/**
 * One table per study (blood count, spermogram, …) for the labs of a visit.
 * Analytes keep recognition order (rows must come ordered by created_at).
 * When an analyte of the same study also has results on other dates — in this visit or in
 * `previous` (the patient's other results) — the table gets one column per date.
 */
export function buildLabTables(
  current: readonly GroupableLab[],
  previous: readonly GroupableLab[] = [],
  maxDates = 5,
): LabTable[] {
  const tables = new Map<string, { title: string; first: number; rows: Map<string, LabTableRow>; own: Set<string> }>();
  const curTitles = titlesOf(current);
  current.forEach((r, i) => {
    let t = tables.get(curTitles[i]);
    if (!t) tables.set(curTitles[i], (t = { title: curTitles[i], first: i, rows: new Map(), own: new Set() }));
    let row = t.rows.get(r.test_name);
    if (!row) {
      t.rows.set(r.test_name, (row = {
        name: r.test_name, unit: r.unit || null,
        reference_min: r.reference_min ?? null, reference_max: r.reference_max ?? null,
        needs_review: false, cells: {},
      }));
    }
    const date = r.test_date || "";
    row.cells[date] = r.value ?? null;
    if (r.needs_review) row.needs_review = true;
    t.own.add(date);
  });

  const prevTitles = titlesOf(previous);
  previous.forEach((r, i) => {
    const row = tables.get(prevTitles[i])?.rows.get(r.test_name);
    const date = r.test_date || "";
    // Results of this visit win; an undated older result cannot be placed on a time axis.
    if (!row || !date || date in row.cells || r.value == null) return;
    row.cells[date] = r.value;
    row.unit ??= r.unit || null;
    row.reference_min ??= r.reference_min ?? null;
    row.reference_max ??= r.reference_max ?? null;
  });

  return Array.from(tables.values())
    .sort((a, b) => labGroupRank(a.title) - labGroupRank(b.title) || a.first - b.first)
    .map((t) => {
      const rows = Array.from(t.rows.values());
      const all = Array.from(new Set(rows.flatMap((r) => Object.keys(r.cells)))).sort();
      const older = all.filter((d) => !t.own.has(d));
      const keep = new Set([...t.own, ...older.slice(Math.max(0, older.length - Math.max(0, maxDates - t.own.size)))]);
      return { title: t.title, dates: all.filter((d) => keep.has(d)), rows };
    });
}

export function isLabValueOut(value: number | null | undefined, row: { reference_min: number | null; reference_max: number | null }) {
  return value != null && (
    (row.reference_min != null && value < row.reference_min) ||
    (row.reference_max != null && value > row.reference_max)
  );
}

/** 2026-12-09 → 09.12.2026; unknown date → «без даты». */
export function formatLabDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : "без даты";
}

export function labTableHeading(t: LabTable): string {
  return t.dates.length === 1 && t.dates[0] ? `${t.title} · ${formatLabDate(t.dates[0])}` : t.title;
}
