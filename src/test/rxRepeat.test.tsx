import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { format } from "date-fns";
import {
  standardRepeatItems,
  extemporaneousRepeatFields,
  repeatBannerTitle,
} from "@/lib/prescriptions/repeat";

// Поддельная база: запоминает каждое обращение, чтобы проверить, что исходный рецепт только читается.
const db = vi.hoisted(() => {
  const calls: { table: string; op: string; payload?: any; filters: [string, any][] }[] = [];
  const tables: Record<string, any[]> = {};
  const from = (table: string) => {
    const call = { table, op: "select", payload: undefined as any, filters: [] as [string, any][] };
    calls.push(call);
    let single = false;
    const run = () => {
      if (call.op === "insert") {
        const rows = (Array.isArray(call.payload) ? call.payload : [call.payload]).map((r: any, i: number) => ({ id: `new-${table}-${i}`, ...r }));
        return { data: single ? rows[0] : rows, error: null };
      }
      const rows = (tables[table] ?? []).filter((r) => call.filters.every(([k, v]) => r[k] === v));
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    const b: any = {
      select: () => b,
      order: () => b,
      limit: () => b,
      or: () => b,
      ilike: () => b,
      eq: (k: string, v: any) => { call.filters.push([k, v]); return b; },
      single: () => { single = true; return b; },
      maybeSingle: () => { single = true; return b; },
      insert: (payload: any) => { call.op = "insert"; call.payload = payload; return b; },
      update: (payload: any) => { call.op = "update"; call.payload = payload; return b; },
      upsert: (payload: any) => { call.op = "upsert"; call.payload = payload; return b; },
      delete: () => { call.op = "delete"; return b; },
      then: (ok: any, fail: any) => Promise.resolve(run()).then(ok, fail),
    };
    return b;
  };
  return { calls, tables, from };
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: db.from } }));
vi.mock("@/lib/printHtml", () => ({ printHtmlDocument: vi.fn(async () => {}) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ExtemporaneousForm } from "@/components/prescriptions/ExtemporaneousForm";
import { PrescriptionForm } from "@/components/prescriptions/PrescriptionForm";

const patient = { id: "pat-1", full_name: "Тестов Тест", birth_date: "2015-01-01" };
const today = format(new Date(), "yyyy-MM-dd");
const writes = () => db.calls.filter((c) => c.op !== "select");

beforeEach(() => {
  db.calls.length = 0;
  db.tables.prescriptions = [
    {
      id: "src-ext", patient_id: "pat-1", patients: patient, prescription_date: "2026-12-10",
      prescription_type: "extemporaneous", extemporaneous_form_type: "suppositoria",
      extemporaneous_doses: 10, extemporaneous_total_volume: null, signa: "Ректально. По 1 свече на ночь",
    },
    { id: "src-std", patient_id: "pat-1", patients: patient, prescription_date: "2026-12-09", prescription_type: "standard" },
  ];
  db.tables.extemporaneous_ingredients = [
    { prescription_id: "src-ext", ingredient_name: "Olei Cacao", amount: "1,5", unit: "г", sort_order: 1 },
    { prescription_id: "src-ext", ingredient_name: "Papaverini hydrochloridi", amount: "0,02", unit: "г", sort_order: 0 },
  ];
  db.tables.prescription_items = [
    { prescription_id: "src-std", medication_latin_name: "Tabulettas Tamsulosini", dosage_form: "таблетки", dose: "0,4 мг", quantity: 30, frequency: "по 1 табл. на ночь", duration: "30 дней", sort_order: 0 },
  ];
});

describe("перенос полей при повторе рецепта", () => {
  it("обычный рецепт: препарат, форма, доза, количество, кратность и длительность — в порядке бланка", () => {
    const items = standardRepeatItems([
      { medication_latin_name: "B", dosage_form: null, dose: null, quantity: 2, frequency: null, duration: null, sort_order: 1 },
      { medication_latin_name: "A", dosage_form: "таблетки", dose: "500 мг", quantity: 20, frequency: "3 р/день", duration: "7 дней", sort_order: 0 },
    ]);
    expect(items).toEqual([
      { medication_latin_name: "A", dosage_form: "таблетки", dose: "500 мг", quantity: 20, frequency: "3 р/день", duration: "7 дней" },
      { medication_latin_name: "B", dosage_form: "", dose: "", quantity: 2, frequency: "", duration: "" },
    ]);
  });

  it("экстемпоральный: форма, ингредиенты, количество доз, общий объём и D.S.", () => {
    expect(
      extemporaneousRepeatFields(
        { extemporaneous_form_type: "mixtura", extemporaneous_doses: 10, extemporaneous_total_volume: 150.5, signa: "Внутрь" },
        [
          { ingredient_name: "Aquae", amount: "100", unit: "мл", sort_order: 1 },
          { ingredient_name: "Natrii bromidi", amount: "3,0", unit: "г", sort_order: 0 },
        ],
      ),
    ).toEqual({
      formType: "mixtura",
      ingredients: [
        { ingredient_name: "Natrii bromidi", amount: "3,0", unit: "г" },
        { ingredient_name: "Aquae", amount: "100", unit: "мл" },
      ],
      doses: "10",
      totalVolume: "150,5",
      signa: "Внутрь",
    });
  });

  it("старый рецепт без доз и объёма переносится с пустыми полями", () => {
    const f = extemporaneousRepeatFields({ extemporaneous_form_type: "unguentum", signa: null }, []);
    expect(f.doses).toBe("");
    expect(f.totalVolume).toBe("");
    expect(f.signa).toBe("");
    expect(f.ingredients).toHaveLength(1);
  });

  it("подпись называет дату исходного рецепта", () => {
    expect(repeatBannerTitle("2026-12-10")).toBe("Повтор рецепта от 10.12.2026 — проверьте и сохраните");
  });
});

describe("повтор экстемпорального рецепта в форме", () => {
  it("заполняет форму, правка N 10 → N 12 сохраняется новым рецептом, исходный не меняется", async () => {
    const onRepeatEnd = vi.fn();
    render(<ExtemporaneousForm repeatPrescriptionId="src-ext" onRepeatEnd={onRepeatEnd} onSaved={() => {}} />);

    expect(await screen.findByText("Повтор рецепта от 10.12.2026 — проверьте и сохраните")).toBeInTheDocument();
    expect(screen.getByText("Тестов Тест")).toBeInTheDocument();
    const doses = screen.getByLabelText("D.t.d. N (количество доз)") as HTMLInputElement;
    expect(doses.value).toBe("10");
    expect(screen.getByDisplayValue("Papaverini hydrochloridi")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Olei Cacao")).toBeInTheDocument();
    expect(screen.getByDisplayValue("0,02")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Ректально. По 1 свече на ночь")).toBeInTheDocument();
    expect(screen.getByText("M.f. suppositoria")).toBeInTheDocument();
    expect(writes()).toHaveLength(0);

    fireEvent.change(doses, { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить рецепт" }));
    await waitFor(() => expect(writes()).toHaveLength(2));

    const [rx, ing] = writes();
    expect(rx).toMatchObject({ table: "prescriptions", op: "insert" });
    expect(rx.payload).toEqual({
      patient_id: "pat-1",
      prescription_date: today,
      prescription_type: "extemporaneous",
      extemporaneous_form_type: "suppositoria",
      signa: "Ректально. По 1 свече на ночь",
      extemporaneous_doses: 12,
      extemporaneous_total_volume: null,
    });
    expect(ing).toMatchObject({ table: "extemporaneous_ingredients", op: "insert" });
    expect(ing.payload.map((i: any) => [i.prescription_id, i.ingredient_name, i.amount, i.unit])).toEqual([
      ["new-prescriptions-0", "Papaverini hydrochloridi", "0,02", "г"],
      ["new-prescriptions-0", "Olei Cacao", "1,5", "г"],
    ]);
    // исходный рецепт ни разу не изменялся и не удалялся
    expect(db.calls.some((c) => ["update", "upsert", "delete"].includes(c.op))).toBe(false);
    expect(onRepeatEnd).toHaveBeenCalledTimes(1);
  });

  it("«Отменить повтор» очищает форму и ничего не записывает", async () => {
    const onRepeatEnd = vi.fn();
    render(<ExtemporaneousForm repeatPrescriptionId="src-ext" onRepeatEnd={onRepeatEnd} onSaved={() => {}} />);
    await screen.findByTestId("rx-repeat-banner");

    fireEvent.click(screen.getByRole("button", { name: "Отменить повтор" }));
    expect(screen.queryByTestId("rx-repeat-banner")).toBeNull();
    expect((screen.getByLabelText("D.t.d. N (количество доз)") as HTMLInputElement).value).toBe("");
    expect(screen.queryByDisplayValue("Olei Cacao")).toBeNull();
    expect(screen.queryByText("Тестов Тест")).toBeNull();
    expect(onRepeatEnd).toHaveBeenCalledTimes(1);
    expect(writes()).toHaveLength(0);
  });

  it("копия для другого пациента переносит пропись без пациента", async () => {
    render(<ExtemporaneousForm repeatPrescriptionId="src-ext" repeatWithoutPatient onSaved={() => {}} />);
    await screen.findByTestId("rx-repeat-banner");
    expect(screen.queryByText("Тестов Тест")).toBeNull();
    expect((screen.getByLabelText("D.t.d. N (количество доз)") as HTMLInputElement).value).toBe("10");
  });
});

describe("повтор обычного рецепта в форме", () => {
  it("заполняет форму, правка дозы сохраняется новым рецептом, исходный не меняется", async () => {
    render(
      <MemoryRouter>
        <PrescriptionForm repeatPrescriptionId="src-std" onSaved={() => {}} />
      </MemoryRouter>,
    );
    expect(await screen.findByText("Повтор рецепта от 09.12.2026 — проверьте и сохраните")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Tabulettas Tamsulosini")).toBeInTheDocument();
    expect(screen.getByDisplayValue("таблетки")).toBeInTheDocument();
    expect(screen.getByDisplayValue("30")).toBeInTheDocument();
    expect(screen.getByDisplayValue("по 1 табл. на ночь")).toBeInTheDocument();
    expect(screen.getByDisplayValue("30 дней")).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue("0,4 мг"), { target: { value: "0,2 мг" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить рецепт" }));
    await waitFor(() => expect(writes()).toHaveLength(2));

    const [rx, items] = writes();
    expect(rx.payload).toEqual({ patient_id: "pat-1", prescription_date: today, prescription_type: "standard" });
    expect(items.payload).toEqual([
      {
        prescription_id: "new-prescriptions-0",
        medication_latin_name: "Tabulettas Tamsulosini",
        dosage_form: "таблетки",
        dose: "0,2 мг",
        quantity: 30,
        frequency: "по 1 табл. на ночь",
        duration: "30 дней",
        sort_order: 0,
      },
    ]);
    expect(db.calls.some((c) => ["update", "upsert", "delete"].includes(c.op))).toBe(false);
  });
});
