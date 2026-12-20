import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { format } from "date-fns";

// Поддельная база с вымышленными пациентами. Ответ на чтение строки по id можно придержать (hold).
const db = vi.hoisted(() => {
  const calls: { table: string; op: string; payload?: any; filters: [string, any][] }[] = [];
  const tables: Record<string, any[]> = {};
  const held: Record<string, Promise<void>> = {};
  const from = (table: string) => {
    const call = { table, op: "select", payload: undefined as any, filters: [] as [string, any][] };
    calls.push(call);
    let single = false;
    let like = "";
    const run = async () => {
      if (call.op === "insert") {
        const rows = (Array.isArray(call.payload) ? call.payload : [call.payload]).map((r: any, i: number) => ({ id: `new-${table}-${i}`, ...r }));
        return { data: single ? rows[0] : rows, error: null };
      }
      const id = call.filters.find(([k]) => k === "id")?.[1];
      if (id && held[`${table}:${id}`]) await held[`${table}:${id}`];
      const rows = (tables[table] ?? []).filter(
        (r) => call.filters.every(([k, v]) => r[k] === v) && (!like || String(r.full_name).includes(like)),
      );
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    const b: any = {
      select: () => b,
      order: () => b,
      limit: () => b,
      or: () => b,
      ilike: (_k: string, v: string) => { like = v.replace(/%/g, ""); return b; },
      eq: (k: string, v: any) => { call.filters.push([k, v]); return b; },
      single: () => { single = true; return b; },
      maybeSingle: () => { single = true; return b; },
      insert: (payload: any) => { call.op = "insert"; call.payload = payload; return b; },
      update: (payload: any) => { call.op = "update"; call.payload = payload; return b; },
      upsert: (payload: any) => { call.op = "upsert"; call.payload = payload; return b; },
      delete: () => { call.op = "delete"; return b; },
      then: (ok: any, fail: any) => run().then(ok, fail),
    };
    return b;
  };
  return { calls, tables, held, from };
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: db.from } }));
vi.mock("@/lib/printHtml", () => ({ printHtmlDocument: vi.fn(async () => {}) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { PrescriptionForm } from "@/components/prescriptions/PrescriptionForm";
import { ExtemporaneousForm } from "@/components/prescriptions/ExtemporaneousForm";

// Все пациенты вымышленные.
const source = { id: "pat-src", full_name: "Исходников Пётр", birth_date: "2010-02-02" };
const cabinet = { id: "pat-cab", full_name: "Кабинетов Олег", birth_date: "2012-03-03" };
const other = { id: "pat-other", full_name: "Другов Илья", birth_date: "2014-04-04" };
const today = format(new Date(), "yyyy-MM-dd");
const writes = () => db.calls.filter((c) => c.op !== "select");
const cabinetLookups = () =>
  db.calls.filter((c) => c.table === "patients" && c.filters.some(([k, v]) => k === "id" && v === "pat-cab"));
const saveButton = () => screen.getByRole("button", { name: "Сохранить рецепт" }) as HTMLButtonElement;

/** Придержать ответ базы на чтение строки; возвращает функцию, которая его отпускает. */
function hold(table: string, id: string) {
  let release!: () => void;
  db.held[`${table}:${id}`] = new Promise<void>((r) => { release = r; });
  return async () => { await act(async () => { release(); await Promise.resolve(); }); };
}

type Repeat = { repeatPrescriptionId?: string | null; repeatWithoutPatient?: boolean };

/** Форма, как на странице рецептов: конец повтора снимает его со страницы. */
function mount(initial: Repeat, url = "/admin/prescriptions?patientId=pat-cab") {
  const ui = (r: Repeat) => (
    <MemoryRouter initialEntries={[url]}>
      <PrescriptionForm {...r} onRepeatEnd={() => set({})} onSaved={() => {}} />
    </MemoryRouter>
  );
  const view = render(ui(initial));
  const set = (r: Repeat) => view.rerender(ui(r));
  return set;
}

async function pickPatient(query: string, fullName: string) {
  fireEvent.change(screen.getByPlaceholderText("Поиск по ФИО (минимум 2 символа)..."), { target: { value: query } });
  const option = await screen.findByText(fullName);
  fireEvent.mouseDown(option);
}

beforeEach(() => {
  db.calls.length = 0;
  for (const k of Object.keys(db.held)) delete db.held[k];
  sessionStorage.clear();
  localStorage.clear();
  db.tables.patients = [source, cabinet, other];
  db.tables.prescriptions = [
    { id: "src-a", patient_id: "pat-src", patients: source, prescription_date: "2026-12-09", prescription_type: "standard" },
    { id: "src-b", patient_id: "pat-src", patients: source, prescription_date: "2026-12-10", prescription_type: "standard" },
    {
      id: "src-ext", patient_id: "pat-src", patients: source, prescription_date: "2026-12-11",
      prescription_type: "extemporaneous", extemporaneous_form_type: "suppositoria",
      extemporaneous_doses: 10, extemporaneous_total_volume: null, signa: "Ректально",
    },
  ];
  db.tables.prescription_items = [
    { prescription_id: "src-a", medication_latin_name: "Tabulettas Tamsulosini", dosage_form: "таблетки", dose: "0,4 мг", quantity: 30, frequency: "на ночь", duration: "30 дней", sort_order: 0 },
    { prescription_id: "src-b", medication_latin_name: "Tabulettas Drotaverini", dosage_form: "таблетки", dose: "40 мг", quantity: 20, frequency: "2 р/день", duration: "5 дней", sort_order: 0 },
  ];
  db.tables.extemporaneous_ingredients = [
    { prescription_id: "src-ext", ingredient_name: "Olei Cacao", amount: "1,5", unit: "г", sort_order: 0 },
  ];
});

describe("копия рецепта для другого пациента (обычная форма)", () => {
  it("копия из истории при сохранённом контексте кабинета: препараты заполнены, пациент пуст, сохранить нельзя", async () => {
    mount({ repeatPrescriptionId: "src-a", repeatWithoutPatient: true });
    await screen.findByTestId("rx-repeat-banner");

    expect(screen.getByDisplayValue("Tabulettas Tamsulosini")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Поиск по ФИО (минимум 2 символа)...")).toBeInTheDocument();
    expect(screen.queryByText("Кабинетов Олег")).toBeNull();
    expect(screen.queryByText("Исходников Пётр")).toBeNull();
    expect(screen.getByTestId("rx-copy-patient-required")).toBeInTheDocument();
    expect(saveButton().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /Предпросмотр/ })).toBeNull();
    // автоподстановка из кабинета в копии даже не запрашивалась
    expect(cabinetLookups()).toHaveLength(0);

    fireEvent.click(saveButton());
    expect(writes()).toHaveLength(0);
  });

  it("отложенный ответ автоподстановки, пришедший после начала копии, поле не заполняет", async () => {
    const release = hold("patients", "pat-cab");
    const set = mount({});
    await waitFor(() => expect(cabinetLookups()).toHaveLength(1));

    set({ repeatPrescriptionId: "src-a", repeatWithoutPatient: true });
    await screen.findByTestId("rx-repeat-banner");
    await release();

    expect(screen.queryByText("Кабинетов Олег")).toBeNull();
    expect(saveButton().disabled).toBe(true);
    expect(cabinetLookups()).toHaveLength(1);
    expect(writes()).toHaveLength(0);
  });

  it("отложенный ответ прежнего исходника не заполняет новую копию", async () => {
    const release = hold("prescriptions", "src-a");
    const set = mount({ repeatPrescriptionId: "src-a" });
    set({ repeatPrescriptionId: "src-b", repeatWithoutPatient: true });
    await screen.findByText("Повтор рецепта от 10.12.2026 — проверьте и сохраните");
    await release();

    expect(screen.getByDisplayValue("Tabulettas Drotaverini")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Tabulettas Tamsulosini")).toBeNull();
    expect(screen.queryByText("Исходников Пётр")).toBeNull();
    expect(saveButton().disabled).toBe(true);
  });

  it("ручной выбор пациента сохраняет только новый рецепт для выбранного, исходник не меняется", async () => {
    mount({ repeatPrescriptionId: "src-a", repeatWithoutPatient: true });
    await screen.findByTestId("rx-repeat-banner");

    await pickPatient("Друг", "Другов Илья");
    expect(screen.queryByTestId("rx-copy-patient-required")).toBeNull();
    expect(saveButton().disabled).toBe(false);

    fireEvent.click(saveButton());
    await waitFor(() => expect(writes()).toHaveLength(2));
    const [rx, items] = writes();
    expect(rx).toMatchObject({ table: "prescriptions", op: "insert" });
    expect(rx.payload).toEqual({ patient_id: "pat-other", prescription_date: today, prescription_type: "standard" });
    expect(items).toMatchObject({ table: "prescription_items", op: "insert" });
    expect(items.payload.map((i: any) => [i.prescription_id, i.medication_latin_name])).toEqual([
      ["new-prescriptions-0", "Tabulettas Tamsulosini"],
    ]);
    expect(db.calls.some((c) => ["update", "upsert", "delete"].includes(c.op))).toBe(false);
  });

  it("новая копия с другим исходником сбрасывает выбранного пациента", async () => {
    const set = mount({ repeatPrescriptionId: "src-a", repeatWithoutPatient: true });
    await screen.findByTestId("rx-repeat-banner");
    await pickPatient("Друг", "Другов Илья");
    expect(saveButton().disabled).toBe(false);

    set({ repeatPrescriptionId: "src-b", repeatWithoutPatient: true });
    // уже до загрузки нового исходника прежний выбор не действует
    expect(screen.queryByText("Другов Илья")).toBeNull();
    expect(saveButton().disabled).toBe(true);
    await screen.findByDisplayValue("Tabulettas Drotaverini");
    expect(screen.queryByText("Другов Илья")).toBeNull();
    expect(saveButton().disabled).toBe(true);
    expect(writes()).toHaveLength(0);
  });

  it("«Отменить повтор» сбрасывает выбор и препараты; дальше форма — обычный новый рецепт", async () => {
    mount({ repeatPrescriptionId: "src-a", repeatWithoutPatient: true });
    await screen.findByTestId("rx-repeat-banner");
    await pickPatient("Друг", "Другов Илья");

    fireEvent.click(screen.getByRole("button", { name: "Отменить повтор" }));
    expect(screen.queryByTestId("rx-repeat-banner")).toBeNull();
    expect(screen.queryByText("Другов Илья")).toBeNull();
    expect(screen.queryByDisplayValue("Tabulettas Tamsulosini")).toBeNull();
    // копия закончена — возвращается обычная подстановка пациента из кабинета
    expect(await screen.findByText("Кабинетов Олег")).toBeInTheDocument();
    expect(writes()).toHaveLength(0);
  });

  it("после сохранения копии выбранный пациент не переходит в следующий рецепт", async () => {
    mount({ repeatPrescriptionId: "src-a", repeatWithoutPatient: true }, "/admin/prescriptions");
    await screen.findByTestId("rx-repeat-banner");
    await pickPatient("Друг", "Другов Илья");
    fireEvent.click(saveButton());
    await waitFor(() => expect(writes()).toHaveLength(2));

    fireEvent.click(await screen.findByRole("button", { name: "Новый рецепт" }));
    expect(screen.getByPlaceholderText("Поиск по ФИО (минимум 2 символа)...")).toBeInTheDocument();
    expect(screen.queryByText("Другов Илья")).toBeNull();
  });
});

describe("обычные сценарии не изменились", () => {
  it("новый рецепт из кабинета: пациент подставляется сам", async () => {
    mount({});
    expect(await screen.findByText("Кабинетов Олег")).toBeInTheDocument();
    expect(screen.queryByTestId("rx-copy-patient-required")).toBeNull();
  });

  it("повтор для того же пациента: пациент исходника, поздний ответ кабинета его не заменяет, сохранение — ему же", async () => {
    const release = hold("patients", "pat-cab");
    mount({ repeatPrescriptionId: "src-a" });
    await screen.findByTestId("rx-repeat-banner");
    expect(screen.getByText("Исходников Пётр")).toBeInTheDocument();
    await release();
    expect(screen.getByText("Исходников Пётр")).toBeInTheDocument();
    expect(screen.queryByText("Кабинетов Олег")).toBeNull();

    fireEvent.click(saveButton());
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[0].payload.patient_id).toBe("pat-src");
    expect(db.calls.some((c) => ["update", "upsert", "delete"].includes(c.op))).toBe(false);
  });
});

describe("копия для другого пациента (экстемпоральная форма)", () => {
  it("пациент пуст и сохранить нельзя, после ручного выбора рецепт создаётся для выбранного", async () => {
    render(<ExtemporaneousForm repeatPrescriptionId="src-ext" repeatWithoutPatient onSaved={() => {}} />);
    await screen.findByTestId("rx-repeat-banner");
    expect(screen.queryByText("Исходников Пётр")).toBeNull();
    expect(saveButton().disabled).toBe(true);

    await pickPatient("Друг", "Другов Илья");
    fireEvent.click(saveButton());
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[0].payload.patient_id).toBe("pat-other");
    expect(db.calls.some((c) => ["update", "upsert", "delete"].includes(c.op))).toBe(false);
  });
});
