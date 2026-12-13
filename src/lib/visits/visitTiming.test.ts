import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import {
  PROTOCOL_TO_VISIT_KIND, VISIT_KINDS, defaultTimingPlan, elapsedMs, formatDuration, formatMoscowTime,
  fromMoscowInput, toMoscowInput, moscowDate, timingStatus, timingApi, requestAutoStart, runPending, mergedPlan, defaultPlannedFor,
  readPending, markPending, clearPending, TimingError,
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
  it("отправляет автоматический старт с типом визита и снимает отметку после ответа", async () => {
    rpc.mockResolvedValue({ data: { timing: row(), server_now: new Date().toISOString() }, error: null });
    requestAutoStart("v1", "primary_short");
    expect(readPending("v1")?.action).toBe("auto_start");
    expect(rpc).toHaveBeenCalledWith("visit_timing_start", {
      _visit_id: "v1", _source: "auto_create", _visit_kind: "primary", _planned_minutes: 60, _delay_seconds: 0 });
    await vi.waitFor(() => expect(readPending("v1")).toBeNull());
  });
  it("при сбое сети не бросает исключение и оставляет отметку для повтора", async () => {
    rpc.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(() => requestAutoStart("v2", "uzi_urinary")).not.toThrow();
    await Promise.resolve(); await Promise.resolve();
    expect(readPending("v2")?.action).toBe("auto_start");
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
