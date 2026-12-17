import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import {
  PROTOCOL_TO_VISIT_KIND, VISIT_KINDS, defaultTimingPlan, elapsedMs, formatDuration, formatMoscowTime,
  fromMoscowInput, toMoscowInput, moscowDate, timingStatus, timingApi, requestAutoStart, runPending, mergedPlan, defaultPlannedFor,
  readPending, markPending, clearPending, TimingError, pausedMs, currentPauseMs, withPendingPause, readPendingAll,
  prepMs, isPrep, STATUS_LABEL,
} from "./visitTiming";
import { PROTOCOL_TYPES } from "./protocolTypes";

const row = (over: Record<string, unknown> = {}) => ({
  id: "t1", visit_id: "v1", doctor_id: "d1", visit_kind: "primary", planned_minutes: 30,
  started_at: "2026-12-13T09:00:00.000Z", start_source: "auto_create", ended_at: null, end_source: null,
  needs_review: false, review_reason: null, paid_amount: null, ...over,
});

beforeEach(() => { rpc.mockReset(); sessionStorage.clear(); });

describe("тип визита и план по типу протокола", () => {
  it("у каждого типа протокола из списка создания есть тип визита", () => {
    const kinds = VISIT_KINDS.map((k) => k.key);
    for (const p of PROTOCOL_TYPES) expect(kinds).toContain(PROTOCOL_TO_VISIT_KIND[p.key]);
  });
  it("первичная — первичный, осмотр с УЗИ — консультация+УЗИ, перевязка — перевязка, неизвестный — прочее", () => {
    expect(defaultTimingPlan("primary_short")).toEqual({ kind: "primary", planned: 60 });
    expect(defaultTimingPlan("repeat_with_uzi").kind).toBe("consult_uzi");
    expect(defaultTimingPlan("uzi_bladder").kind).toBe("uzi");
    expect(defaultTimingPlan("postop_day7").kind).toBe("postop");
    expect(defaultTimingPlan("postop_dressing").kind).toBe("dressing");
    expect(defaultTimingPlan("что-то новое")).toEqual({ kind: "other", planned: 30 });
  });
});

describe("плановый интервал по умолчанию", () => {
  it("первичный, комплекс варикоцеле и консультация+УЗИ — 60 минут; повторный — 30", () => {
    expect(defaultPlannedFor("primary")).toBe(60);
    expect(defaultPlannedFor("varicocele_complex")).toBe(60);
    expect(defaultPlannedFor("consult_uzi")).toBe(60);
    expect(defaultPlannedFor("repeat")).toBe(30);
    expect(defaultTimingPlan("repeat_with_uzi")).toEqual({ kind: "consult_uzi", planned: 60 });
    expect(defaultTimingPlan("repeat_with_labs")).toEqual({ kind: "repeat", planned: 30 });
  });
  it("УЗИ, добавленное к консультации, делает общий приём «Консультация + УЗИ» на 60 минут; план не уменьшается", () => {
    expect(mergedPlan({ started_at: "x", visit_kind: "repeat", planned_minutes: 30 }, "uzi_reproductive")).toEqual({ kind: "consult_uzi", planned: 60 });
    expect(mergedPlan({ started_at: "x", visit_kind: "uzi", planned_minutes: 30 }, "primary_short")).toEqual({ kind: "consult_uzi", planned: 60 });
    expect(mergedPlan({ started_at: "x", visit_kind: "repeat", planned_minutes: 60 }, "physio_session")).toEqual({ kind: "repeat", planned: 60 });
    expect(mergedPlan({ started_at: "x", visit_kind: "varicocele_complex", planned_minutes: 60 }, "uzi_urinary")).toEqual({ kind: "varicocele_complex", planned: 60 });
  });
});

describe("статус и прошедшее время", () => {
  it("статусы: нет замера, идёт, завершён, требует проверки, другой врач", () => {
    expect(timingStatus(null)).toBe("none");
    expect(timingStatus({ timing: null, otherDoctor: false })).toBe("none");
    expect(timingStatus({ timing: row() as any, otherDoctor: false })).toBe("running");
    expect(timingStatus({ timing: row({ ended_at: "2026-12-13T09:20:00Z", end_source: "manual" }) as any, otherDoctor: false })).toBe("ended");
    expect(timingStatus({ timing: row({ needs_review: true }) as any, otherDoctor: false })).toBe("review");
    expect(timingStatus({ timing: null, otherDoctor: true })).toBe("other_doctor");
  });
  it("время считается от серверного начала с поправкой на разницу часов устройства и сервера", () => {
    const start = Date.parse("2026-12-13T09:00:00Z");
    // часы устройства отстают от сервера на 5 минут
    const clientNow = start + 10 * 60_000 - 5 * 60_000;
    expect(elapsedMs(row() as any, clientNow, 5 * 60_000)).toBe(10 * 60_000);
    // завершённый приём не зависит от часов устройства
    expect(elapsedMs(row({ ended_at: "2026-12-13T09:25:00Z" }) as any, 0, 0)).toBe(25 * 60_000);
    expect(formatDuration(10 * 60_000 + 5000)).toBe("10:05");
    expect(formatDuration(3_725_000)).toBe("1:02:05");
  });
  it("время показывается и вводится по Москве (UTC+3), сутки — московские", () => {
    expect(formatMoscowTime("2026-12-13T09:00:00Z")).toBe("12:00");
    expect(moscowDate("2026-12-13T21:30:00Z")).toBe("2026-12-14");
    expect(toMoscowInput("2026-12-13T09:05:07Z")).toBe("2026-12-13T12:05:07");
    expect(fromMoscowInput("2026-12-13T12:05:07")).toBe("2026-12-13T09:05:07.000Z");
    expect(fromMoscowInput("2026-12-13T12:05")).toBe("2026-12-13T09:05:00.000Z");
    expect(fromMoscowInput("")).toBeNull();
  });
});

describe("вызовы функций базы", () => {
  it("поправка часов берётся из серверного времени ответа", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T09:00:00Z"));
    rpc.mockResolvedValue({ data: { timing: row(), server_now: "2026-12-13T09:02:00Z", own: true, is_admin: false }, error: null });
    const s = await timingApi.get("v1");
    expect(rpc).toHaveBeenCalledWith("visit_timing_get", { _visit_id: "v1" });
    expect(s.serverOffsetMs).toBe(120_000);
    expect(s.own).toBe(true);
    vi.useRealTimers();
  });
  it("ручная коррекция передаёт причину; окончание — источник manual", async () => {
    rpc.mockResolvedValue({ data: { timing: row(), server_now: new Date().toISOString() }, error: null });
    await timingApi.correct("v1", { startedAt: "a", endedAt: "b", kind: "repeat", planned: 60, reason: "забыл" });
    expect(rpc).toHaveBeenLastCalledWith("visit_timing_correct", {
      _visit_id: "v1", _started_at: "a", _ended_at: "b", _visit_kind: "repeat", _planned_minutes: 60, _reason: "забыл" });
    await timingApi.end("v1");
    expect(rpc).toHaveBeenLastCalledWith("visit_timing_end", { _visit_id: "v1", _source: "manual", _delay_seconds: 0 });
  });
  it("отказ в доступе и сбой сети различаются", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "forbidden" } });
    await expect(timingApi.end("v1")).rejects.toMatchObject({ kind: "denied" });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch" } });
    await expect(timingApi.end("v1")).rejects.toMatchObject({ kind: "network" });
    rpc.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(timingApi.end("v1")).rejects.toBeInstanceOf(TimingError);
  });
});

describe("автостарт при создании протокола", () => {
  it("новый протокол начинает подготовку (не приём) с типом визита и снимает отметку после ответа", async () => {
    rpc.mockResolvedValue({ data: { timing: row(), server_now: new Date().toISOString() }, error: null });
    requestAutoStart("v1", "primary_short");
    expect(readPending("v1")?.action).toBe("prep_start");
    expect(rpc).toHaveBeenCalledWith("visit_timing_prep_start", { _visit_id: "v1", _visit_kind: "primary", _planned_minutes: 60 });
    expect(rpc.mock.calls.map((c) => c[0])).not.toContain("visit_timing_start");
    await vi.waitFor(() => expect(readPending("v1")).toBeNull());
  });
  it("при сбое сети не бросает исключение и оставляет отметку для повтора", async () => {
    rpc.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(() => requestAutoStart("v2", "uzi_urinary")).not.toThrow();
    await Promise.resolve(); await Promise.resolve();
    expect(readPending("v2")?.action).toBe("prep_start");
  });
  it("не бросает исключение, даже если клиент базы падает синхронно", () => {
    rpc.mockImplementation(() => { throw new Error("boom"); });
    expect(() => requestAutoStart("v3", "primary_short")).not.toThrow();
  });
  it("отметка, отправленная при повторе, сообщает серверу своё опоздание", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T09:00:00Z"));
    rpc.mockResolvedValue({ data: { timing: row(), server_now: new Date().toISOString() }, error: null });
    const mark = { action: "end" as const, at: Date.now(), kind: "primary" as const, planned: 60 as const };
    vi.setSystemTime(new Date("2026-12-13T09:03:00Z"));
    await runPending("v1", mark);
    expect(rpc).toHaveBeenLastCalledWith("visit_timing_end", { _visit_id: "v1", _source: "manual", _delay_seconds: 180 });
    await runPending("v1", { ...mark, action: "manual_start" });
    expect(rpc.mock.calls.at(-1)?.[1]).toMatchObject({ _restart: false, _delay_seconds: 180 });
    vi.useRealTimers();
  });
  it("более новая отметка не снимается ответом на старую", () => {
    markPending("v1", { action: "auto_start", at: 1, kind: "other", planned: 30 });
    markPending("v1", { action: "end", at: 2, kind: "other", planned: 30 });
    clearPending("v1", 1);
    expect(readPending("v1")?.action).toBe("end");
    clearPending("v1", 2);
    expect(readPending("v1")).toBeNull();
  });
  it("импорт протоколов и печать таймер не запускают", () => {
    for (const f of ["src/components/visits/ProtocolImportDialog.tsx", "src/pages/AdminPatientVisitPrint.tsx", "src/pages/AdminPatientVisits.tsx"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/visitTiming|VisitTimerBar|visit_timing/);
    }
  });
  it("таймер не связан с сохранением протокола и внешней аналитикой", () => {
    const detail = readFileSync("src/pages/AdminPatientVisitDetail.tsx", "utf8");
    const save = detail.slice(detail.indexOf("const handleSave = async"), detail.indexOf("const handleSaveRef"));
    expect(save).not.toMatch(/visitTiming|requestAutoStart|timingApi|visit_timing/);
    for (const f of ["src/lib/visits/visitTiming.ts", "src/components/visits/VisitTimerBar.tsx", "src/lib/analytics/visitTimingReport.ts", "src/components/analytics/VisitTimingSection.tsx"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/siteMetrics|gtag|ym\(/);
    }
  });
});

describe("пауза приёма", () => {
  const T = (hhmmss: string) => `2026-12-13T${hhmmss}.000Z`;
  const at = (hhmmss: string) => Date.parse(T(hhmmss));

  it("время паузы не входит в длительность: идущий приём с одной завершённой паузой", () => {
    // начало 09:00, пауза 10 минут уже снята, сейчас 09:40 → 30 минут приёма
    const t = row({ paused_seconds: 600, paused_at: null });
    expect(elapsedMs(t as any, at("09:40:00"), 0)).toBe(30 * 60_000);
    expect(pausedMs(t as any, at("09:40:00"), 0)).toBe(10 * 60_000);
  });
  it("во время паузы отсчёт приёма стоит, а длительность паузы растёт", () => {
    const t = row({ paused_seconds: 0, paused_at: T("09:20:00") });
    expect(elapsedMs(t as any, at("09:25:00"), 0)).toBe(20 * 60_000);
    expect(elapsedMs(t as any, at("09:55:00"), 0)).toBe(20 * 60_000);
    expect(currentPauseMs(t as any, at("09:25:00"), 0)).toBe(5 * 60_000);
    expect(currentPauseMs(t as any, at("09:55:00"), 0)).toBe(35 * 60_000);
    expect(timingStatus({ timing: t as any, otherDoctor: false })).toBe("paused");
  });
  it("несколько пауз: итог = общее время минус сумма пауз", () => {
    // 09:00–10:00, паузы 5 + 7 + 3 минуты → 45 минут
    const t = row({ ended_at: T("10:00:00"), end_source: "manual", paused_seconds: (5 + 7 + 3) * 60, paused_at: null });
    expect(elapsedMs(t as any, 0, 0)).toBe(45 * 60_000);
    expect(timingStatus({ timing: t as any, otherDoctor: false })).toBe("ended");
  });
  it("пауза учитывает поправку часов устройства и не даёт отрицательной длительности", () => {
    const t = row({ paused_seconds: 0, paused_at: T("09:10:00") });
    // часы устройства отстают на 5 минут: на устройстве 09:10, на сервере 09:15
    expect(currentPauseMs(t as any, at("09:10:00"), 5 * 60_000)).toBe(5 * 60_000);
    expect(elapsedMs(row({ paused_seconds: 99_999 }) as any, at("09:10:00"), 0)).toBe(0);
  });
  it("замер без сведений о паузах считается как раньше", () => {
    expect(elapsedMs(row({ ended_at: T("09:25:00") }) as any, 0, 0)).toBe(25 * 60_000);
    expect(currentPauseMs(row() as any, at("09:30:00"), 0)).toBe(0);
  });
  it("нажатая, но не сохранённая пауза действует сразу и после перезагрузки вкладки", () => {
    const base = row({ paused_seconds: 120, paused_at: null }) as any;
    const mark = (action: "pause" | "resume", hhmmss: string) => ({ action, at: at(hhmmss), kind: "primary" as const, planned: 60 as const });
    const p = withPendingPause(base, mark("pause", "09:30:00"), 0);
    expect(p.paused_at).toBe(T("09:30:00"));
    expect(elapsedMs(p, at("09:45:00"), 0)).toBe(28 * 60_000);
    // снятие паузы без ответа сервера: пауза 09:30–09:40 добавляется к сумме
    const paused = row({ paused_seconds: 120, paused_at: T("09:30:00") }) as any;
    const r = withPendingPause(paused, mark("resume", "09:40:00"), 0);
    expect(r.paused_at).toBeNull();
    expect(r.paused_seconds).toBe(120 + 600);
    expect(elapsedMs(r, at("09:50:00"), 0)).toBe(38 * 60_000);
    // лишние отметки и завершённый приём не меняются
    expect(withPendingPause(paused, mark("pause", "09:41:00"), 0)).toBe(paused);
    expect(withPendingPause(base, mark("resume", "09:41:00"), 0)).toBe(base);
    const ended = row({ ended_at: T("09:50:00"), paused_seconds: 0, paused_at: null }) as any;
    expect(withPendingPause(ended, mark("pause", "09:55:00"), 0)).toBe(ended);
  });
  it("пауза и её снятие отправляются в функцию базы; сведения о паузах читаются из ответа", async () => {
    rpc.mockResolvedValue({ data: { timing: row(), pause: { paused_seconds: 90.5, paused_at: T("09:20:00") }, server_now: new Date().toISOString(), own: true }, error: null });
    const s = await timingApi.pause("v1", true);
    expect(rpc).toHaveBeenLastCalledWith("visit_timing_pause", { _visit_id: "v1", _paused: true, _delay_seconds: 0 });
    expect(s.timing?.paused_seconds).toBe(90.5);
    expect(s.timing?.paused_at).toBe(T("09:20:00"));
    await runPending("v1", { action: "resume", at: Date.now() - 30_000, kind: "primary", planned: 60 });
    expect(rpc.mock.calls.at(-1)?.[0]).toBe("visit_timing_pause");
    expect(rpc.mock.calls.at(-1)?.[1]).toMatchObject({ _paused: false, _delay_seconds: 30 });
    // ответ старой версии базы без блока pause
    rpc.mockResolvedValue({ data: { timing: row(), server_now: new Date().toISOString() }, error: null });
    const old = await timingApi.get("v1");
    expect(old.timing?.paused_seconds).toBe(0);
    expect(old.timing?.paused_at).toBeNull();
  });
  it("без связи пауза и её снятие не теряются: обе отметки ждут в очереди и уходят по порядку со своим временем", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(T("09:20:00")));
    markPending("v1", { action: "pause", at: Date.now(), kind: "primary", planned: 60 });
    vi.setSystemTime(new Date(T("09:30:00")));
    markPending("v1", { action: "resume", at: Date.now(), kind: "primary", planned: 60 });
    expect(readPendingAll("v1").map((m) => m.action)).toEqual(["pause", "resume"]);
    // на экране: пауза 09:20–09:30 уже вычтена, хотя сервер о ней ещё не знает
    const shown = withPendingPause(row({ paused_seconds: 0, paused_at: null }) as any, readPendingAll("v1"), 0);
    expect(shown.paused_at).toBeNull();
    expect(elapsedMs(shown, at("09:40:00"), 0)).toBe(30 * 60_000);
    // связь вернулась в 09:40: сначала пауза (20 минут назад), затем снятие (10 минут назад)
    vi.setSystemTime(new Date(T("09:40:00")));
    rpc.mockResolvedValue({ data: { timing: row(), server_now: new Date().toISOString() }, error: null });
    for (let m = readPending("v1"); m; m = readPending("v1")) { await runPending("v1", m); clearPending("v1", m.at); }
    expect(rpc.mock.calls.map((c) => c[1])).toEqual([
      { _visit_id: "v1", _paused: true, _delay_seconds: 1200 },
      { _visit_id: "v1", _paused: false, _delay_seconds: 600 },
    ]);
    expect(readPending("v1")).toBeNull();
    vi.useRealTimers();
  });
  it("пауза не заменяет неотправленное окончание приёма", () => {
    markPending("v1", { action: "end", at: 1, kind: "other", planned: 30 });
    markPending("v1", { action: "pause", at: 2, kind: "other", planned: 30 });
    expect(readPending("v1")?.action).toBe("end");
    sessionStorage.setItem("visitTiming:pending:v9", JSON.stringify({ action: "end", at: 5, kind: "other", planned: 30 }));
    expect(readPending("v9")?.action).toBe("end"); // отметка старого формата
  });
  it("пауза не связана с сохранением протокола", () => {
    const bar = readFileSync("src/components/visits/VisitTimerBar.tsx", "utf8");
    expect(bar).not.toMatch(/handleSave|autosave|patient_visits/i);
  });
});

describe("подготовка до прихода пациента", () => {
  const T = (hhmmss: string) => `2026-12-13T${hhmmss}.000Z`;
  const at = (hhmmss: string) => Date.parse(T(hhmmss));
  const mark = (action: "start_visit" | "auto_start_visit" | "pause", hhmmss: string) =>
    ({ action, at: at(hhmmss), kind: "primary" as const, planned: 60 as const });
  /** протокол открыт в 09:00, пациент ещё не вошёл */
  const prep = () => row({ in_prep: true, prep_started_at: T("09:00:00"), prep_seconds: 0, paused_seconds: 0, paused_at: null }) as any;

  it("пока идёт подготовка, приём не считается, а подготовка считается отдельно", () => {
    const t = prep();
    expect(isPrep(t)).toBe(true);
    expect(timingStatus({ timing: t, otherDoctor: false })).toBe("prep");
    expect(STATUS_LABEL.prep).toBe("Подготовка");
    expect(elapsedMs(t, at("09:25:00"), 0)).toBe(0);
    expect(prepMs(t, at("09:25:00"), 0)).toBe(25 * 60_000);
    expect(currentPauseMs(t, at("09:25:00"), 0)).toBe(0);
    // поправка часов устройства: на устройстве 09:20, на сервере 09:25
    expect(prepMs(t, at("09:20:00"), 5 * 60_000)).toBe(25 * 60_000);
  });
  it("после «Пациент вошёл» длительность считается от начала приёма; подготовка в неё не входит", () => {
    // подготовка 09:00–09:25, приём с 09:25, сейчас 09:55
    const t = row({ started_at: T("09:25:00"), in_prep: false, prep_started_at: T("09:00:00"), prep_seconds: 1500 }) as any;
    expect(isPrep(t)).toBe(false);
    expect(timingStatus({ timing: t, otherDoctor: false })).toBe("running");
    expect(elapsedMs(t, at("09:55:00"), 0)).toBe(30 * 60_000);
    expect(prepMs(t, at("09:55:00"), 0)).toBe(25 * 60_000);
  });
  it("подготовка + паузы: приём = от входа пациента до конца минус паузы; подготовка отдельно", () => {
    // протокол открыт 09:00, пациент вошёл 09:20, конец 10:10, паузы 5 + 10 минут → приём 35 минут, подготовка 20
    const t = row({
      started_at: T("09:20:00"), ended_at: T("10:10:00"), end_source: "manual",
      in_prep: false, prep_started_at: T("09:00:00"), prep_seconds: 1200, paused_seconds: 15 * 60, paused_at: null,
    }) as any;
    expect(elapsedMs(t, 0, 0)).toBe(35 * 60_000);
    expect(prepMs(t, 0, 0)).toBe(20 * 60_000);
    expect(pausedMs(t, 0, 0)).toBe(15 * 60_000);
    expect(timingStatus({ timing: t, otherDoctor: false })).toBe("ended");
    // идущий приём на паузе после подготовки: отсчёт стоит на 15 минутах (09:20–09:35)
    const p = row({ started_at: T("09:20:00"), in_prep: false, prep_started_at: T("09:00:00"), prep_seconds: 1200, paused_seconds: 0, paused_at: T("09:35:00") }) as any;
    expect(elapsedMs(p, at("09:50:00"), 0)).toBe(15 * 60_000);
    expect(timingStatus({ timing: p, otherDoctor: false })).toBe("paused");
  });
  it("старые и уже идущие замеры без подготовки считаются как раньше: подготовка = 0", () => {
    const old = row() as any; // ответ без сведений о подготовке
    expect(isPrep(old)).toBe(false);
    expect(prepMs(old, at("09:30:00"), 0)).toBe(0);
    expect(elapsedMs(old, at("09:30:00"), 0)).toBe(30 * 60_000);
    expect(timingStatus({ timing: old, otherDoctor: false })).toBe("running");
  });
  it("нажатое, но не сохранённое «Пациент вошёл» действует сразу; пауза во время подготовки не ставится", () => {
    const started = withPendingPause(prep(), mark("start_visit", "09:12:00"), 0);
    expect(started.in_prep).toBe(false);
    expect(started.started_at).toBe(T("09:12:00"));
    expect(started.prep_seconds).toBe(12 * 60);
    expect(elapsedMs(started, at("09:42:00"), 0)).toBe(30 * 60_000);
    // автоматическое начало действует так же
    expect(withPendingPause(prep(), mark("auto_start_visit", "09:12:00"), 0).in_prep).toBe(false);
    // начало, затем пауза — по порядку
    const both = withPendingPause(prep(), [mark("start_visit", "09:12:00"), mark("pause", "09:30:00")], 0);
    expect(elapsedMs(both, at("09:50:00"), 0)).toBe(18 * 60_000);
    // пауза в подготовке и повторное начало уже идущего приёма ничего не меняют
    const t = prep();
    expect(withPendingPause(t, mark("pause", "09:10:00"), 0)).toBe(t);
    const running = row({ in_prep: false }) as any;
    expect(withPendingPause(running, mark("start_visit", "09:30:00"), 0)).toBe(running);
  });
  it("отметки начала приёма и отмены уходят в свои функции базы; сведения о подготовке читаются из ответа", async () => {
    rpc.mockResolvedValue({
      data: { timing: row(), prep: { in_prep: true, prep_started_at: T("09:00:00"), prep_seconds: 61.5 }, server_now: new Date().toISOString(), own: true },
      error: null,
    });
    const s = await timingApi.get("v1");
    expect(s.timing).toMatchObject({ in_prep: true, prep_started_at: T("09:00:00"), prep_seconds: 61.5 });
    await runPending("v1", { action: "start_visit", at: Date.now(), kind: "primary", planned: 60 });
    expect(rpc).toHaveBeenLastCalledWith("visit_timing_start_visit", { _visit_id: "v1", _source: "manual", _delay_seconds: 0 });
    await runPending("v1", { action: "auto_start_visit", at: Date.now() - 20_000, kind: "primary", planned: 60 });
    expect(rpc).toHaveBeenLastCalledWith("visit_timing_start_visit", { _visit_id: "v1", _source: "auto_input", _delay_seconds: 20 });
    await timingApi.undoStartVisit("v1");
    expect(rpc).toHaveBeenLastCalledWith("visit_timing_undo_start_visit", { _visit_id: "v1" });
    // ответ старой версии базы без блока prep
    rpc.mockResolvedValue({ data: { timing: row(), server_now: new Date().toISOString() }, error: null });
    expect((await timingApi.get("v1")).timing).toMatchObject({ in_prep: false, prep_started_at: null, prep_seconds: 0 });
  });
});
