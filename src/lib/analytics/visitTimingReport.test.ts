import { describe, it, expect } from "vitest";
import {
  median, durationStats, statsByPeriod, statsByKind, durationHistogram, gapStats, sourceShares,
  revenuePerHour, timingCsv, periodKey, isComplete, CSV_HEADERS, prepStats, type TimingRow,
} from "./visitTimingReport";

let seq = 0;
/** начало и конец — московское время в сутках day */
const r = (day: string, start: string, end: string | null, over: Partial<TimingRow> = {}): TimingRow => {
  const iso = (t: string) => new Date(`${day}T${t}:00+03:00`).toISOString();
  const s = iso(start);
  const e = end ? iso(end) : null;
  return {
    seq: ++seq, day, doctor_no: 1, visit_kind: "primary", planned_minutes: 30,
    started_at: s, ended_at: e, duration_minutes: e ? (Date.parse(e) - Date.parse(s)) / 60000 : null,
    start_source: "manual", end_source: e ? "manual" : null, needs_review: false, paid_amount: null, ...over,
  };
};

const rows: TimingRow[] = [
  r("2026-12-07", "10:00", "10:20"),                                                   // 20
  r("2026-12-07", "10:25", "11:05", { visit_kind: "consult_uzi" }),                    // 40, интервал 5
  r("2026-12-07", "12:00", "12:30", { start_source: "auto_create", end_source: "auto_next_visit" }), // 30, перерыв 55
  r("2026-12-07", "12:30", null),                                                      // нет окончания
  r("2026-12-09", "09:00", "10:40", { planned_minutes: 60, visit_kind: "varicocele_complex", end_source: "correction" }), // 100
  r("2026-12-15", "09:00", "09:10", { needs_review: true }),                           // требует проверки
];

describe("медиана и средние", () => {
  it("медиана чётного и нечётного набора", () => {
    expect(median([])).toBeNull();
    expect(median([30, 10, 20])).toBe(20);
    expect(median([40, 10, 20, 30])).toBe(25);
  });
  it("неполные замеры (нет окончания или требует проверки) не входят в среднюю и медиану", () => {
    expect(rows.filter(isComplete)).toHaveLength(4);
    const s = durationStats(rows);
    expect(s).toMatchObject({ visits: 6, complete: 4, totalMinutes: 190, avgMinutes: 47.5, medianMinutes: 35 });
  });
});

describe("группировка", () => {
  it("по дням, неделям (с понедельника) и месяцам", () => {
    expect(periodKey("2026-12-09", "week")).toBe("2026-12-07");
    expect(periodKey("2026-12-13", "week")).toBe("2026-12-07"); // воскресенье — та же неделя
    expect(periodKey("2026-12-15", "month")).toBe("2026-12");
    expect(statsByPeriod(rows, "day").map((p) => [p.period, p.visits, p.complete])).toEqual([
      ["2026-12-07", 4, 3], ["2026-12-09", 1, 1], ["2026-12-15", 1, 0]]);
    expect(statsByPeriod(rows, "week").map((p) => [p.period, p.visits])).toEqual([["2026-12-07", 5], ["2026-12-14", 1]]);
    expect(statsByPeriod(rows, "month")).toHaveLength(1);
  });
  it("по типам визита со сравнением с плановым интервалом", () => {
    const k = statsByKind(rows);
    const primary = k.find((x) => x.kind === "primary")!;
    expect(primary).toMatchObject({ visits: 4, complete: 2, avgMinutes: 25, medianMinutes: 25, avgPlanned: 30, avgOverPlan: -5, overPlanShare: 0 });
    const complex = k.find((x) => x.kind === "varicocele_complex")!;
    expect(complex).toMatchObject({ label: "Комплекс варикоцеле", avgOverPlan: 40, overPlanShare: 1 });
  });
  it("гистограмма: шаг 10 минут, длинные — в последнем столбце", () => {
    const h = durationHistogram(rows);
    expect(h.find((b) => b.bucket === "20–30")?.count).toBe(1);
    expect(h.find((b) => b.bucket === "30–40")?.count).toBe(1);
    expect(h.find((b) => b.bucket === "40–50")?.count).toBe(1);
    expect(h[h.length - 1]).toEqual({ bucket: ">90", count: 1 });
    expect(h.reduce((a, b) => a + b.count, 0)).toBe(4);
  });
});

describe("интервалы между соседними приёмами одного дня", () => {
  it("короткие интервалы и длинные перерывы считаются отдельно, порог настраивается", () => {
    // 10:20→10:25 = 5; 11:05→12:00 = 55; 12:30→12:30 = 0
    expect(gapStats(rows, 20)).toMatchObject({ shortCount: 2, shortTotalMinutes: 5, shortMedianMinutes: 2.5, breakCount: 1, breakTotalMinutes: 55 });
    expect(gapStats(rows, 60)).toMatchObject({ shortCount: 3, shortTotalMinutes: 60, breakCount: 0 });
  });
  it("разные врачи и разные дни не образуют интервал; после неполного замера интервал не считается", () => {
    const g = gapStats([
      r("2026-12-07", "10:00", "10:20"), r("2026-12-07", "10:30", "10:50", { doctor_no: 2 }),
      r("2026-12-08", "10:00", "10:20"),
      r("2026-12-10", "10:00", null), r("2026-12-10", "10:30", "10:50"),
    ], 20);
    expect(g.shortCount + g.breakCount).toBe(0);
  });
});

describe("источники отметок и доход", () => {
  it("доли: вручную, автоматически, исправлены, неполные — каждая строка в одной группе", () => {
    expect(sourceShares(rows)).toEqual({ total: 6, manual: 2, auto: 1, corrected: 1, incomplete: 2 });
  });
  it("доход за час — «нет данных», пока нет оплат; сметы не подставляются", () => {
    expect(revenuePerHour(rows)).toBeNull();
    const paid = [r("2026-12-07", "10:00", "10:30", { paid_amount: 3000 }), r("2026-12-07", "11:00", "11:30", { paid_amount: 5000 })];
    expect(revenuePerHour(paid)).toBe(8000);
    expect(revenuePerHour([...paid, r("2026-12-07", "12:00", "12:30")])).toBeNull(); // оплата не у всех
  });
});

describe("обезличенный CSV", () => {
  it("только порядковый номер, дата, тип, план, время, источники и пометка проверки", () => {
    const withIds = rows.map((x) => ({ ...x, visit_id: "VISIT-SECRET", patient_id: "PATIENT-SECRET", full_name: "Тестов Тест", diagnosis: "Диагноз" }));
    const csv = timingCsv(withIds as TimingRow[]);
    const lines = csv.split("\n");
    expect(lines[0]).toBe(CSV_HEADERS.join(";"));
    expect(lines).toHaveLength(7);
    expect(lines[1]).toBe("1;2026-12-07;Первичный;30;10:00;10:20;20;0;вручную;вручную;нет");
    expect(lines[4]).toBe("4;2026-12-07;Первичный;30;12:30;;;0;вручную;;нет");
    expect(lines[6].endsWith(";да")).toBe(true);
    expect(csv).not.toMatch(/SECRET|Тестов|Диагноз|doctor/);
    expect(lines.every((l) => l.split(";").length === CSV_HEADERS.length)).toBe(true);
  });
});

describe("подготовка до прихода пациента", () => {
  // протокол открыт 09:40, пациент вошёл 10:00, конец 10:30: приём 30 минут, подготовка 20 — отдельно
  const withPrep = [
    r("2026-12-16", "10:00", "10:30", { prep_minutes: 20 }),
    r("2026-12-16", "11:00", "11:20", { prep_minutes: 5.5 }),
    r("2026-12-16", "12:00", "12:40"),
  ];
  it("время подготовки не входит в длительность приёма и считается отдельно", () => {
    const d = durationStats(withPrep);
    expect(d.totalMinutes).toBe(90);
    expect(d.avgMinutes).toBe(30);
    expect(prepStats(withPrep)).toEqual({ withPrep: 2, totalMinutes: 25.5, avgMinutes: 12.8, medianMinutes: 12.8 });
    expect(prepStats(rows)).toEqual({ withPrep: 0, totalMinutes: 0, avgMinutes: null, medianMinutes: null });
  });
  it("в CSV подготовка — отдельная колонка рядом с длительностью", () => {
    expect(CSV_HEADERS).toContain("Подготовка, мин");
    expect(CSV_HEADERS.indexOf("Подготовка, мин")).toBe(CSV_HEADERS.indexOf("Длительность, мин") + 1);
    const lines = timingCsv(withPrep).split("\n");
    expect(lines[1]).toBe("1;2026-12-16;Первичный;30;10:00;10:30;30;20;вручную;вручную;нет");
    expect(lines[2]).toBe("2;2026-12-16;Первичный;30;11:00;11:20;20;5,5;вручную;вручную;нет");
    expect(lines[3]).toBe("3;2026-12-16;Первичный;30;12:00;12:40;40;0;вручную;вручную;нет");
  });
});
