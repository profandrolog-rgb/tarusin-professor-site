import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

/** Имитация базы: одна строка замера на визит, как гарантирует unique(visit_id). */
const server = {
  rows: new Map<string, any>(),
  calls: [] as Array<[string, any]>,
  offline: false,
  otherDoctor: false,
  now: () => new Date().toISOString(),
};
const answer = (visitId: string) => ({
  data: server.otherDoctor
    ? { timing: null, other_doctor: true, server_now: server.now(), own: false, is_admin: false }
    : { timing: server.rows.get(visitId) ?? null, server_now: server.now(), own: server.rows.has(visitId), is_admin: false },
  error: null,
});
const rpc = vi.fn(async (name: string, args: any) => {
  server.calls.push([name, args]);
  if (server.offline) throw new TypeError("Failed to fetch");
  const id = args._visit_id;
  const cur = server.rows.get(id);
  if ((name === "visit_timing_start" || name === "visit_timing_manual_start") && !cur) {
    server.rows.set(id, {
      id: "t-" + id, visit_id: id, doctor_id: "me", visit_kind: args._visit_kind, planned_minutes: args._planned_minutes,
      started_at: server.now(), start_source: name === "visit_timing_start" ? "auto_create" : "manual",
      ended_at: null, end_source: null, needs_review: false, review_reason: null, paid_amount: null,
    });
  } else if (name === "visit_timing_manual_start" && cur && args._restart && !cur.ended_at) {
    server.rows.set(id, { ...cur, started_at: server.now(), start_source: "manual" });
  } else if (name === "visit_timing_end" && cur && !cur.ended_at) {
    server.rows.set(id, { ...cur, ended_at: new Date(Date.parse(cur.started_at) + 20 * 60_000).toISOString(), end_source: "manual" });
  } else if (name === "visit_timing_correct" && cur) {
    if (!String(args._reason || "").trim()) return { data: null, error: { code: "22023", message: "reason required" } };
    server.rows.set(id, { ...cur, started_at: args._started_at ?? cur.started_at, ended_at: args._ended_at ?? cur.ended_at,
      start_source: args._started_at ? "correction" : cur.start_source,
      end_source: args._ended_at ? "correction" : cur.end_source, needs_review: false, review_reason: null });
  } else if (name === "visit_timing_set_plan" && cur) {
    server.rows.set(id, { ...cur, visit_kind: args._visit_kind, planned_minutes: args._planned_minutes });
  }
  return answer(id);
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (name: string, args: any) => rpc(name, args) } }));

import { VisitTimerBar } from "@/components/visits/VisitTimerBar";
import { markPending, moscowDate, readPending } from "@/lib/visits/visitTiming";

const today = () => moscowDate(new Date().toISOString());
const bar = (visitId = "v1", visitDate = today()) =>
  render(<VisitTimerBar visitId={visitId} protocolType="primary_short" visitDate={visitDate} />);
const status = (root: HTMLElement = document.body) => within(root).getByTestId("visit-timer-status");
const names = () => server.calls.map((c) => c[0]);
const startBtn = () => screen.getByRole("button", { name: "Приём начат" });
const endBtn = () => screen.getByRole("button", { name: "Приём закончен" });

beforeEach(() => {
  server.rows.clear(); server.calls = []; server.offline = false; server.otherDoctor = false;
  rpc.mockClear(); sessionStorage.clear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("блок «Длительность приёма»", () => {
  it("ручной старт и ручное окончание", async () => {
    bar();
    await waitFor(() => expect(status()).toHaveTextContent("Не начат"));
    expect(endBtn()).toBeDisabled();
    fireEvent.click(startBtn());
    await waitFor(() => expect(status()).toHaveTextContent("Идёт"));
    expect(server.rows.get("v1")).toMatchObject({ start_source: "manual", visit_kind: "primary", planned_minutes: 30 });
    expect(screen.getByText("(вручную)")).toBeInTheDocument();
    fireEvent.click(endBtn());
    await waitFor(() => expect(status()).toHaveTextContent("Завершён"));
    expect(screen.getByTestId("visit-timer-elapsed")).toHaveTextContent("20:00");
    expect(names()).toEqual(["visit_timing_get", "visit_timing_manual_start", "visit_timing_end"]);
  });

  it("автостарт после создания: отметка из создания протокола отправляется при открытии", async () => {
    markPending("v1", { action: "auto_start", at: Date.now(), kind: "primary", planned: 30 });
    bar();
    await waitFor(() => expect(status()).toHaveTextContent("Идёт"));
    expect(server.calls[0]).toEqual(["visit_timing_start", { _visit_id: "v1", _source: "auto_create", _visit_kind: "primary", _planned_minutes: 30 }]);
    expect(screen.getByText("(автоматически)")).toBeInTheDocument();
    expect(readPending("v1")).toBeNull();
  });

  it("повторное открытие завершённого протокола только читает состояние", async () => {
    server.rows.set("v1", { id: "t", visit_id: "v1", doctor_id: "me", visit_kind: "repeat", planned_minutes: 60,
      started_at: "2026-12-01T09:00:00Z", start_source: "manual", ended_at: "2026-12-01T09:25:00Z", end_source: "manual",
      needs_review: false, review_reason: null, paid_amount: null });
    const before = JSON.stringify(server.rows.get("v1"));
    bar("v1", "2026-12-01");
    await waitFor(() => expect(status()).toHaveTextContent("Завершён"));
    expect(names()).toEqual(["visit_timing_get"]);
    expect(JSON.stringify(server.rows.get("v1"))).toBe(before);
    expect(startBtn()).toBeDisabled();
    expect(endBtn()).toBeDisabled(); // ручное окончание не перезаписывается
    expect(screen.getByLabelText("Тип визита")).toHaveValue("repeat");
  });

  it("исторический визит без замера: «Замер не вёлся», запуск недоступен", async () => {
    bar("old", "2025-01-10");
    await waitFor(() => expect(status()).toHaveTextContent("Замер не вёлся"));
    expect(startBtn()).toBeDisabled();
    expect(names()).toEqual(["visit_timing_get"]);
  });

  it("после перезагрузки идущий таймер восстанавливается из базы и тикает от серверного начала", async () => {
    server.rows.set("v1", { id: "t", visit_id: "v1", doctor_id: "me", visit_kind: "primary", planned_minutes: 30,
      started_at: new Date(Date.now() - 125_000).toISOString(), start_source: "auto_create", ended_at: null, end_source: null,
      needs_review: false, review_reason: null, paid_amount: null });
    bar();
    await waitFor(() => expect(status()).toHaveTextContent("Идёт"));
    expect(screen.getByTestId("visit-timer-elapsed").textContent).toMatch(/^02:0[5-7]$/);
    expect(names()).toEqual(["visit_timing_get"]);
  });

  it("две вкладки одного визита: один старт, вкладки не затирают друг друга", async () => {
    markPending("v1", { action: "auto_start", at: Date.now(), kind: "primary", planned: 30 });
    const a = bar(); const b = bar();
    await waitFor(() => { expect(status(a.container)).toHaveTextContent("Идёт"); expect(status(b.container)).toHaveTextContent("Идёт"); });
    const started = server.rows.get("v1").started_at;
    fireEvent.click(within(b.container).getByRole("button", { name: "Приём закончен" }));
    await waitFor(() => expect(status(b.container)).toHaveTextContent("Завершён"));
    expect(server.rows.size).toBe(1);
    expect(server.rows.get("v1").started_at).toBe(started);
  });

  it("сбой сети: страница не падает, тихая пометка, повтор в фоне сохраняет отметку", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    bar();
    await waitFor(() => expect(status()).toHaveTextContent("Не начат"));
    server.offline = true;
    fireEvent.click(startBtn());
    await waitFor(() => expect(screen.getByText("Таймер не сохранён, повторяю в фоне.")).toBeInTheDocument());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(readPending("v1")?.action).toBe("manual_start");
    server.offline = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    await waitFor(() => expect(status()).toHaveTextContent("Идёт"));
    expect(screen.queryByText("Таймер не сохранён, повторяю в фоне.")).toBeNull();
    expect(readPending("v1")).toBeNull();
  });

  it("сбой при загрузке: блок остаётся, кнопка «Повторить» читает состояние", async () => {
    server.offline = true;
    bar();
    await waitFor(() => expect(screen.getByText("Таймер не загружен, повторяю в фоне.")).toBeInTheDocument());
    server.offline = false;
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() => expect(status()).toHaveTextContent("Не начат"));
  });

  it("чужой приём: отметки недоступны", async () => {
    server.otherDoctor = true;
    bar();
    await waitFor(() => expect(status()).toHaveTextContent("Замер ведёт другой врач"));
    expect(startBtn()).toBeDisabled();
    expect(endBtn()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Исправить время" })).toBeDisabled();
  });

  it("приём, требующий проверки: окончание не подставляется, предлагается исправление", async () => {
    server.rows.set("v1", { id: "t", visit_id: "v1", doctor_id: "me", visit_kind: "primary", planned_minutes: 30,
      started_at: new Date(Date.now() - 5 * 3600_000).toISOString(), start_source: "manual", ended_at: null, end_source: null,
      needs_review: true, review_reason: "Нет отметки окончания: приём длится дольше 3 ч", paid_amount: null });
    bar();
    await waitFor(() => expect(status()).toHaveTextContent("Требует проверки"));
    expect(screen.getByText(/приём длится дольше 3 ч/)).toBeInTheDocument();
    expect(endBtn()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Исправить время" })).toBeEnabled();
  });

  it("исправление времени требует причину и отправляет её", async () => {
    server.rows.set("v1", { id: "t", visit_id: "v1", doctor_id: "me", visit_kind: "primary", planned_minutes: 30,
      started_at: "2026-12-13T09:00:00.000Z", start_source: "manual", ended_at: "2026-12-13T09:30:00.000Z", end_source: "manual",
      needs_review: false, review_reason: null, paid_amount: null });
    bar("v1", "2026-12-13");
    await waitFor(() => expect(status()).toHaveTextContent("Завершён"));
    fireEvent.click(screen.getByRole("button", { name: "Исправить время" }));
    const save = screen.getByRole("button", { name: "Сохранить исправление" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Окончание"), { target: { value: "2026-12-13T12:45:00" } });
    fireEvent.change(screen.getByLabelText("Причина исправления (обязательно)"), { target: { value: "забыл отметить окончание" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const call = server.calls.find((c) => c[0] === "visit_timing_correct")!;
    expect(call[1]).toMatchObject({ _started_at: null, _ended_at: "2026-12-13T09:45:00.000Z", _reason: "забыл отметить окончание" });
    expect(screen.getAllByText("(исправлено)").length).toBeGreaterThan(0);
  });

  it("смена типа визита и плана сохраняется для идущего приёма", async () => {
    bar();
    await waitFor(() => expect(status()).toHaveTextContent("Не начат"));
    fireEvent.change(screen.getByLabelText("Тип визита"), { target: { value: "varicocele_complex" } });
    fireEvent.change(screen.getByLabelText("Плановый интервал"), { target: { value: "60" } });
    expect(names()).toEqual(["visit_timing_get"]); // до старта в базу ничего не пишется
    fireEvent.click(startBtn());
    await waitFor(() => expect(status()).toHaveTextContent("Идёт"));
    expect(server.rows.get("v1")).toMatchObject({ visit_kind: "varicocele_complex", planned_minutes: 60 });
    fireEvent.change(screen.getByLabelText("Тип визита"), { target: { value: "repeat" } });
    await waitFor(() => expect(server.rows.get("v1").visit_kind).toBe("repeat"));
  });
});
