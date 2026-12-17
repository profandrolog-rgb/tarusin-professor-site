/**
 * Расчёты отчёта «Длительность приёмов». Вход — обезличенные строки
 * (без пациента, визита и диагноза); наружу (в метрики сайта) ничего не отправляется.
 */
import { formatMoscowTime, visitKindLabel, SOURCE_LABEL } from "@/lib/visits/visitTiming";

export interface TimingRow {
  seq: number;
  day: string; // YYYY-MM-DD, сутки по Москве
  doctor_no: number;
  visit_kind: string;
  planned_minutes: number;
  started_at: string;
  ended_at: string | null;
  /** длительность приёма: от начала приёма до конца минус паузы */
  duration_minutes: number | null;
  /** подготовка до начала приёма (протокол открыт, пациент ещё не вошёл); в длительность не входит */
  prep_minutes?: number | null;
  start_source: string;
  end_source: string | null;
  needs_review: boolean;
  paid_amount: number | null;
}

export type Grouping = "day" | "week" | "month";

/** Полный замер: есть окончание и нет пометки проверки. Только такие входят в средние и медианы. */
export const isComplete = (r: TimingRow): boolean =>
  !!r.ended_at && !r.needs_review && typeof r.duration_minutes === "number" && r.duration_minutes > 0;

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
export const mean = (values: number[]): number | null =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const round1 = (n: number | null): number | null => (n === null ? null : Math.round(n * 10) / 10);

export function periodKey(day: string, grouping: Grouping): string {
  if (grouping === "day") return day;
  if (grouping === "month") return day.slice(0, 7);
  const d = new Date(`${day}T00:00:00Z`);
  const shift = (d.getUTCDay() + 6) % 7; // понедельник — начало недели
  d.setUTCDate(d.getUTCDate() - shift);
  return d.toISOString().slice(0, 10);
}

export interface DurationStats {
  visits: number;
  complete: number;
  totalMinutes: number;
  avgMinutes: number | null;
  medianMinutes: number | null;
}

export function durationStats(rows: TimingRow[]): DurationStats {
  const d = rows.filter(isComplete).map((r) => r.duration_minutes as number);
  return {
    visits: rows.length,
    complete: d.length,
    totalMinutes: round1(d.reduce((a, b) => a + b, 0)) as number,
    avgMinutes: round1(mean(d)),
    medianMinutes: round1(median(d)),
  };
}

function groupBy<T>(rows: T[], keyOf: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = keyOf(r);
    const list = m.get(k);
    if (list) list.push(r); else m.set(k, [r]);
  }
  return m;
}

export function statsByPeriod(rows: TimingRow[], grouping: Grouping): Array<DurationStats & { period: string }> {
  return [...groupBy(rows, (r) => periodKey(r.day, grouping)).entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, list]) => ({ period, ...durationStats(list) }));
}

export interface KindStats extends DurationStats {
  kind: string;
  label: string;
  /** средний плановый интервал полных замеров, мин */
  avgPlanned: number | null;
  /** средняя разница «факт − план», мин (плюс — дольше плана) */
  avgOverPlan: number | null;
  /** доля полных замеров дольше плана, 0..1 */
  overPlanShare: number | null;
}

export function statsByKind(rows: TimingRow[]): KindStats[] {
  return [...groupBy(rows, (r) => r.visit_kind).entries()]
    .map(([kind, list]) => {
      const c = list.filter(isComplete);
      const diffs = c.map((r) => (r.duration_minutes as number) - r.planned_minutes);
      return {
        kind, label: visitKindLabel(kind), ...durationStats(list),
        avgPlanned: round1(mean(c.map((r) => r.planned_minutes))),
        avgOverPlan: round1(mean(diffs)),
        overPlanShare: c.length ? diffs.filter((d) => d > 0).length / c.length : null,
      };
    })
    .sort((a, b) => b.visits - a.visits);
}

/** Гистограмма длительности полных замеров: шаг 10 мин, всё дольше 90 мин — в последнем столбце. */
export function durationHistogram(rows: TimingRow[], step = 10, max = 90): Array<{ bucket: string; count: number }> {
  const buckets: Array<{ bucket: string; count: number }> = [];
  for (let from = 0; from < max; from += step) buckets.push({ bucket: `${from}–${from + step}`, count: 0 });
  buckets.push({ bucket: `>${max}`, count: 0 });
  for (const r of rows.filter(isComplete)) {
    const d = r.duration_minutes as number;
    const i = d >= max ? buckets.length - 1 : Math.floor(d / step);
    buckets[i].count += 1;
  }
  return buckets;
}

export interface GapStats {
  /** короткие интервалы между соседними приёмами одного дня (не длиннее порога) */
  shortCount: number;
  shortTotalMinutes: number;
  shortAvgMinutes: number | null;
  shortMedianMinutes: number | null;
  /** длинные перерывы (дольше порога) — считаются отдельно */
  breakCount: number;
  breakTotalMinutes: number;
}

/**
 * Интервалы между окончанием приёма и началом следующего приёма того же врача в те же сутки (Москва).
 * Предыдущий приём должен быть полным; наложения (следующий начат раньше окончания) не учитываются.
 */
export function gapStats(rows: TimingRow[], breakThresholdMinutes: number): GapStats {
  const short: number[] = [];
  const breaks: number[] = [];
  for (const list of groupBy(rows, (r) => `${r.doctor_no}|${r.day}`).values()) {
    const sorted = [...list].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      if (!isComplete(prev)) continue;
      const gap = (Date.parse(sorted[i].started_at) - Date.parse(prev.ended_at as string)) / 60000;
      if (gap < 0) continue;
      (gap > breakThresholdMinutes ? breaks : short).push(gap);
    }
  }
  const sum = (a: number[]) => round1(a.reduce((x, y) => x + y, 0)) as number;
  return {
    shortCount: short.length, shortTotalMinutes: sum(short),
    shortAvgMinutes: round1(mean(short)), shortMedianMinutes: round1(median(short)),
    breakCount: breaks.length, breakTotalMinutes: sum(breaks),
  };
}

export interface PrepStats { withPrep: number; totalMinutes: number; avgMinutes: number | null; medianMinutes: number | null }

/** Подготовка считается отдельно от приёма: только по замерам, где она была. */
export function prepStats(rows: TimingRow[]): PrepStats {
  const p = rows.map((r) => r.prep_minutes).filter((m): m is number => typeof m === "number" && m > 0);
  return {
    withPrep: p.length, totalMinutes: round1(p.reduce((a, b) => a + b, 0)) as number,
    avgMinutes: round1(mean(p)), medianMinutes: round1(median(p)),
  };
}

export interface SourceShares { total: number; manual: number; auto: number; corrected: number; incomplete: number }

/** Каждый замер попадает ровно в одну группу: неполный → исправленный → автоматический → ручной. */
export function sourceShares(rows: TimingRow[]): SourceShares {
  const s: SourceShares = { total: rows.length, manual: 0, auto: 0, corrected: 0, incomplete: 0 };
  for (const r of rows) {
    if (!isComplete(r)) s.incomplete += 1;
    else if (r.start_source === "correction" || r.end_source === "correction") s.corrected += 1;
    else if (r.start_source === "auto_create" || r.end_source === "auto_next_visit" || r.end_source === "auto_close") s.auto += 1;
    else s.manual += 1;
  }
  return s;
}

/**
 * Доход за час — только если у каждого полного замера есть сумма фактической оплаты.
 * Учёта оплат пока нет, поэтому сейчас всегда null («нет данных об оплате»). Сметы не подставляются.
 */
export function revenuePerHour(rows: TimingRow[]): number | null {
  const c = rows.filter(isComplete);
  if (!c.length || c.some((r) => typeof r.paid_amount !== "number" || !(r.paid_amount > 0))) return null;
  const minutes = c.reduce((a, r) => a + (r.duration_minutes as number), 0);
  if (minutes <= 0) return null;
  return Math.round((c.reduce((a, r) => a + (r.paid_amount as number), 0) / minutes) * 60);
}

export const CSV_HEADERS = [
  "№", "Дата", "Тип визита", "План, мин", "Начало (МСК)", "Конец (МСК)",
  "Длительность, мин", "Подготовка, мин", "Начало отмечено", "Окончание отмечено", "Требует проверки",
] as const;

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Обезличенный CSV: порядковый номер вместо любых идентификаторов, без ФИО и диагнозов. */
export function timingCsv(rows: TimingRow[]): string {
  const sorted = [...rows].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
  const lines = [CSV_HEADERS.join(";")];
  sorted.forEach((r, i) => {
    lines.push([
      i + 1, r.day, visitKindLabel(r.visit_kind), r.planned_minutes,
      formatMoscowTime(r.started_at), r.ended_at ? formatMoscowTime(r.ended_at) : "",
      typeof r.duration_minutes === "number" ? String(r.duration_minutes).replace(".", ",") : "",
      typeof r.prep_minutes === "number" && r.prep_minutes > 0 ? String(r.prep_minutes).replace(".", ",") : "0",
      SOURCE_LABEL[r.start_source] ?? r.start_source,
      r.end_source ? (SOURCE_LABEL[r.end_source] ?? r.end_source) : "",
      r.needs_review ? "да" : "нет",
    ].map(csvCell).join(";"));
  });
  return lines.join("\n");
}

export const formatMinutes = (m: number | null | undefined): string => {
  if (m === null || m === undefined) return "—";
  if (m < 60) return `${String(Math.round(m * 10) / 10).replace(".", ",")} мин`;
  const h = Math.floor(m / 60);
  return `${h} ч ${Math.round(m - h * 60)} мин`;
};
