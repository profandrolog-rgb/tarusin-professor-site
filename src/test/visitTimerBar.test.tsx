import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

/** Имитация базы: одна строка замера на приём, дополнительные протоколы присоединяются к ней. */
const server = {
  rows: new Map<string, any>(),
  links: new Map<string, string>(),
  calls: [] as Array<[string, any]>,
  offline: false,
  otherDoctor: false,
  /** протокол того же пациента, в котором идёт приём этого врача */
  activeVisit: null as string | null,
  implausible: false,
  foreignAdmin: false,
  now: () => new Date().toISOString(),
};
const primary = (visitId: string) => (server.rows.has(visitId) ? visitId : server.links.get(visitId));
const answer = (visitId: string, extra: Record<string, unknown> = {}) => {
  if (server.otherDoctor) return { data: { timing: null, other_doctor: true, server_now: server.now(), own: false, is_admin: false }, error: null };
  const pid = primary(visitId);
  const t = pid ? server.rows.get(pid) : null;
  const act = !t && server.activeVisit ? server.rows.get(server.activeVisit) : null;
  return {
    data: {
      timing: t ?? null, server_now: server.now(), own: !!t && !server.foreignAdmin, is_admin: !!server.foreignAdmin,
      linked: !!t && pid !== visitId,
      protocols: t ? 1 + [...server.links.values()].filter((v) => v === pid).length : 0,
      active: act && !act.ended_at ? { started_at: act.started_at, visit_kind: act.visit_kind, planned_minutes: act.planned_minutes } : null,
      ...extra,
    },
    error: null,
  };
};
const late = (args: any, what: string) => (args._delay_seconds >= 5
  ? { needs_review: true, review_reason: `Отметка ${what} сохранена с опозданием на ${Math.max(1, Math.ceil(args._delay_seconds / 60))} мин: проверьте время` }
  : {});
const rpc = vi.fn(async (name: string, args: any) => {
  server.calls.push([name, args]);
  if (server.offline) throw new TypeError("Failed to fetch");
  const id = args._visit_id;
  const pid = primary(id);
  const cur = pid ? server.rows.get(pid) : undefined;
  if ((name === "visit_timing_start" || name === "visit_timing_manual_start") && !cur) {
    const act = server.activeVisit ? server.rows.get(server.activeVisit) : null;
    if (name === "visit_timing_start" && act && !act.ended_at) return answer(id, { skipped: "choice_required" });
    if (act && !act.ended_at) server.rows.set(server.activeVisit!, { ...act, ended_at: server.now(), end_source: "auto_next_visit" });
    server.rows.set(id, {
      id: "t-" + id, visit_id: id, doctor_id: "me", visit_kind: args._visit_kind, planned_minutes: args._planned_minutes,
      started_at: server.now(), start_source: name === "visit_timing_start" ? "auto_create" : "manual",
      ended_at: null, end_source: null, needs_review: false, review_reason: null, paid_amount: null, ...late(args, "начала"),
    });
  } else if (name === "visit_timing_attach" && !cur && server.activeVisit) {
    const act = server.rows.get(server.activeVisit);
    server.links.set(id, server.activeVisit);
    server.rows.set(server.activeVisit, { ...act, visit_kind: args._visit_kind, planned_minutes: args._planned_minutes });
  } else if (name === "visit_timing_manual_start" && cur && args._restart && !cur.ended_at) {
    server.rows.set(pid!, { ...cur, started_at: server.now(), start_source: "manual" });
  } else if (name === "visit_timing_end" && cur) {
    if (cur.ended_at) return answer(id, { skipped: "already_ended" });
    if (server.implausible) return answer(id, { skipped: "implausible" });
    server.rows.set(pid!, { ...cur, ended_at: new Date(Date.parse(cur.started_at) + 20 * 60_000).toISOString(), end_source: "manual", ...late(args, "окончания") });
  } else if (name === "visit_timing_correct" && cur) {
    if (!String(args._reason || "").trim()) return { data: null, error: { code: "22023", message: "reason required" } };
    server.rows.set(pid!, { ...cur, started_at: args._started_at ?? cur.started_at, ended_at: args._ended_at ?? cur.ended_at,
      start_source: args._started_at ? "correction" : cur.start_source,
      end_source: args._ended_at ? "correction" : cur.end_source, needs_review: false, review_reason: null });
  } else if (name === "visit_timing_set_plan" && cur) {
    server.rows.set(pid!, { ...cur, visit_kind: args._visit_kind, planned_minutes: args._planned_minutes });
  }
  return answer(id);
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (name: string, args: any) => rpc(name, args) } }));

import { VisitTimerBar } from "@/components/visits/VisitTimerBar";
import { markPending, moscowDate, readPending } from "@/lib/visits/visitTiming";

const today = () => moscowDate(new Date().toISOString());
const bar = (visitId = "v1", visitDate = today(), protocolType = "primary_short") =>
  render(<VisitTimerBar visitId={visitId} protocolType={protocolType} visitDate={visitDate} />);
const running = (visitId: string, over: Record<string, unknown> = {}) => ({
  id: "t-" + visitId, visit_id: visitId, doctor_id: "me", visit_kind: "primary", planned_minutes: 60,
  started_at: new Date(Date.now() - 300_000).toISOString(), start_source: "auto_create", ended_at: null, end_source: null,
  needs_review: false, review_reason: null, paid_amount: null, ...over,
});
const status = (root: HTMLElement = document.body) => within(root).getByTestId("visit-timer-status");
const names = () => server.calls.map((c) => c[0]);
const startBtn = () => screen.getByRole("button", { name: "Приём начат" });
const endBtn = () => screen.getByRole("button", { name: "Приём закончен" });

beforeEach(() => {
  server.rows.clear(); server.links.clear(); server.calls = []; server.offline = false; server.otherDoctor = false;
  server.activeVisit = null; server.implausible = false; server.foreignAdmin = false;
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
    expect(server.rows.get("v1")).toMatchObject({ start_source: "manual", visit_kind: "primary", planned_minutes: 60 });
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
    expect(server.calls[0][0]).toBe("visit_timing_start");
    expect(server.calls[0][1]).toMatchObject({ _visit_id: "v1", _source: "auto_create", _visit_kind: "primary", _planned_minutes: 30 });
    expect(server.calls[0][1]._delay_seconds).toBeLessThan(5);
    expect(server.rows.get("v1").needs_review).toBe(false);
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
    // отметка сохранена временем повтора — она неточная: «требует проверки», в точную статистику не входит
    await waitFor(() => expect(status()).toHaveTextContent("Требует проверки"));
    expect(server.rows.get("v1")).toMatchObject({ needs_review: true, ended_at: null });
    expect(server.calls.at(-1)?.[1]._delay_seconds).toBeGreaterThanOrEqual(10);
    expect(screen.getByText(/сохранена с опозданием/)).toBeInTheDocument();
    expect(screen.queryByText("Таймер не сохранён, повторяю в фоне.")).toBeNull();
    expect(readPending("v1")).toBeNull();
    expect(endBtn()).toBeEnabled(); // приём продолжается, его можно закончить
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

  it("администратор не исправляет чужой замер: «Исправить время» недоступно", async () => {
    server.rows.set("v1", { id: "t", visit_id: "v1", doctor_id: "other", visit_kind: "primary", planned_minutes: 30,
      started_at: new Date(Date.now() - 40 * 60_000).toISOString(), start_source: "manual",
      ended_at: new Date(Date.now() - 10 * 60_000).toISOString(), end_source: "manual",
      needs_review: false, review_reason: null, paid_amount: null });
    server.foreignAdmin = true;
    bar();
    await waitFor(() => expect(status()).toHaveTextContent("Завершён"));
    expect(screen.getByRole("button", { name: "Исправить время" })).toBeDisabled();
  });

  it("приём, требующий проверки: окончание не подставляется, предлагается исправление", async () => {
    server.rows.set("v1", { id: "t", visit_id: "v1", doctor_id: "me", visit_kind: "primary", planned_minutes: 30,
      started_at: new Date(Date.now() - 5 * 3600_000).toISOString(), start_source: "manual", ended_at: null, end_source: null,
      needs_review: true, review_reason: "Нет отметки окончания: приём длится дольше 1 ч 20 мин", paid_amount: null });
    bar();
    await waitFor(() => expect(status()).toHaveTextContent("Требует проверки"));
    expect(screen.getByText(/приём длится дольше 1 ч 20 мин/)).toBeInTheDocument();
    server.implausible = true;
    fireEvent.click(endBtn());
    await waitFor(() => expect(screen.getByText(/Время окончания не подставлено/)).toBeInTheDocument());
    expect(server.rows.get("v1").ended_at).toBeNull();
    expect(screen.getByRole("button", { name: "Исправить время" })).toBeEnabled();
  });

  it("консультация + УЗИ: автостарт не закрывает идущий приём, «Продолжить текущий приём» даёт один общий замер", async () => {
    server.rows.set("consult", running("consult"));
    server.activeVisit = "consult";
    markPending("uzi", { action: "auto_start", at: Date.now(), kind: "uzi", planned: 30 });
    bar("uzi", today(), "uzi_reproductive");
    const choice = await screen.findByRole("group", { name: "Выбор приёма для этого протокола" });
    expect(status()).toHaveTextContent("Не начат");
    expect(startBtn()).toBeDisabled(); // нужен явный выбор
    expect(server.rows.size).toBe(1);
    expect(server.rows.get("consult").ended_at).toBeNull();
    const started = server.rows.get("consult").started_at;
    fireEvent.click(within(choice).getByRole("button", { name: "Продолжить текущий приём" }));
    await waitFor(() => expect(status()).toHaveTextContent("Идёт"));
    expect(server.rows.size).toBe(1); // второй приём не создан
    expect(server.rows.get("consult")).toMatchObject({ started_at: started, ended_at: null, visit_kind: "consult_uzi", planned_minutes: 60 });
    expect(screen.getByTestId("visit-timer-shared")).toHaveTextContent("один приём, протоколов: 2");
    expect(screen.getByTestId("visit-timer-elapsed").textContent).toMatch(/^05:0\d$/); // отсчёт идёт от начала консультации
    expect(screen.queryByRole("group", { name: "Выбор приёма для этого протокола" })).toBeNull();
    fireEvent.click(endBtn());
    await waitFor(() => expect(status()).toHaveTextContent("Завершён"));
    expect(server.rows.get("consult").end_source).toBe("manual");
  });

  it("«Начать новый приём»: прежний приём закрывается, у протокола свой замер", async () => {
    server.rows.set("consult", running("consult"));
    server.activeVisit = "consult";
    bar("uzi", today(), "uzi_reproductive");
    const choice = await screen.findByRole("group", { name: "Выбор приёма для этого протокола" });
    fireEvent.click(within(choice).getByRole("button", { name: "Начать новый приём" }));
    await waitFor(() => expect(status()).toHaveTextContent("Идёт"));
    expect(server.rows.get("uzi")).toMatchObject({ start_source: "manual", visit_kind: "uzi", planned_minutes: 30 });
    expect(server.rows.get("consult").end_source).toBe("auto_next_visit");
    expect(server.links.size).toBe(0);
    expect(screen.queryByTestId("visit-timer-shared")).toBeNull();
  });

  it("выбор не предлагается в протоколе прошлой даты", async () => {
    server.rows.set("consult", running("consult"));
    server.activeVisit = "consult";
    bar("old", "2025-01-10");
    await waitFor(() => expect(status()).toHaveTextContent("Замер не вёлся"));
    expect(screen.queryByRole("group", { name: "Выбор приёма для этого протокола" })).toBeNull();
  });

  it("приём, закрытый автоматически, нажатием «Приём закончен» не меняется — только исправление с причиной", async () => {
    server.rows.set("v1", running("v1", { ended_at: new Date(Date.now() - 60_000).toISOString(), end_source: "auto_next_visit" }));
    const before = JSON.stringify(server.rows.get("v1"));
    bar();
    await waitFor(() => expect(status()).toHaveTextContent("Завершён"));
    expect(endBtn()).toBeDisabled();
    expect(startBtn()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Исправить время" })).toBeEnabled();
    expect(names()).toEqual(["visit_timing_get"]);
    expect(JSON.stringify(server.rows.get("v1"))).toBe(before);
  });

  it("окончание, сохранённое с опозданием, помечается на проверку", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.rows.set("v1", running("v1"));
    bar();
    await waitFor(() => expect(status()).toHaveTextContent("Идёт"));
    server.offline = true;
    fireEvent.click(endBtn());
    await waitFor(() => expect(screen.getByText("Таймер не сохранён, повторяю в фоне.")).toBeInTheDocument());
    server.offline = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    await waitFor(() => expect(status()).toHaveTextContent("Требует проверки"));
    expect(server.rows.get("v1")).toMatchObject({ needs_review: true, end_source: "manual" });
    expect(screen.getByText(/Отметка окончания сохранена с опозданием/)).toBeInTheDocument();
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
