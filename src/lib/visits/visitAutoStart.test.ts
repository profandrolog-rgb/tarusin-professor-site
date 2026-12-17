import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  AUTO_START_EVENT, autoStartDisabled, autoStartField, disableAutoStart, isManualTextInput, notifyClinicalInput,
} from "./visitAutoStart";

const base = {
  complaints: "", anamnesis: "", recommendations: "", diagnosis_text: "",
  somatic: { skin: "чистые" }, local_status: { external_genitalia: "" },
  sexual_formula: { P: "0", G: "1" }, assignments: { drugs: [] }, additional_notes: "", visit_notes: "",
};

beforeEach(() => sessionStorage.clear());

describe("какие поля начинают приём", () => {
  it("жалобы, локальный статус, соматический статус, половая формула и психоэмоциональный статус — начинают", () => {
    expect(autoStartField(base, { ...base, complaints: "Б" })).toBe("жалобы");
    expect(autoStartField(base, { ...base, local_status: { external_genitalia: "раз" } })).toBe("локальный статус");
    expect(autoStartField({ ...base, local_status: "старый текст" }, { ...base, local_status: "старый текст." })).toBe("локальный статус");
    expect(autoStartField(base, { ...base, somatic: { skin: "чистые, " } })).toBe("соматический статус");
    expect(autoStartField(base, { ...base, general_status: "у" })).toBe("соматический статус");
    expect(autoStartField(base, { ...base, sexual_formula: { P: "0", G: "1", formula_note: "п" } })).toBe("половую формулу");
    expect(autoStartField(base, { ...base, sexual_formula_text: "P1" })).toBe("половую формулу");
    expect(autoStartField(base, { ...base, psych_status: "с" })).toBe("психоэмоциональный статус");
    expect(autoStartField(base, { ...base, psych_status_full: "с" })).toBe("психоэмоциональный статус");
  });
  it("анамнез, анализы, документы, назначения, рекомендации, диагноз и заметки — не начинают", () => {
    const quiet: Record<string, unknown> = {
      anamnesis: "Из документа от 01.12.2026: …", recommendations: "Контроль через 3 месяца", diagnosis_text: "N43.3",
      assignments: { drugs: [{ name: "x" }] }, additional_notes: "заметка", visit_notes: "личное",
      labs_summary: "ОАК в норме", imported_fields: { a: 1 }, dynamics: "без динамики", next_visit_date: "2027-01-10",
      abdominal_uzi: { liver: "норма" }, print_labs_table: false, psych_age_group: "teen", metabolic_map_checklist: ["a"],
    };
    for (const [key, value] of Object.entries(quiet)) {
      expect(autoStartField(base, { ...base, [key]: value }), key).toBeNull();
    }
    expect(autoStartField(base, { ...base })).toBeNull();
    expect(autoStartField(null, null)).toBeNull();
    // тот же объект статуса, собранный заново, изменением не считается
    expect(autoStartField(base, { ...base, somatic: { skin: "чистые" } })).toBeNull();
  });
  it("приём начинает только ручной ввод текста: программные изменения, галочки и списки — нет", () => {
    const el = (tag: string, type?: string) => { const e = document.createElement(tag); if (type) e.setAttribute("type", type); return e; };
    expect(isManualTextInput({ isTrusted: true, target: el("textarea") })).toBe(true);
    expect(isManualTextInput({ isTrusted: true, target: el("input", "text") })).toBe(true);
    expect(isManualTextInput({ isTrusted: true, target: el("input") })).toBe(true);
    // ИИ, шаблоны и импорт меняют данные без настоящего события ввода
    expect(isManualTextInput({ isTrusted: false, target: el("textarea") })).toBe(false);
    expect(isManualTextInput(new Event("input"))).toBe(false);
    expect(isManualTextInput({ isTrusted: true, target: el("input", "checkbox") })).toBe(false);
    expect(isManualTextInput({ isTrusted: true, target: el("input", "file") })).toBe(false);
    expect(isManualTextInput({ isTrusted: true, target: el("input", "date") })).toBe(false);
    expect(isManualTextInput({ isTrusted: true, target: el("select") })).toBe(false);
    expect(isManualTextInput({ isTrusted: true, target: el("button") })).toBe(false);
    expect(isManualTextInput(null)).toBe(false);
  });
  it("сигнал уходит блоку таймера; после «Отменить» автоматическое начало для протокола выключено", () => {
    const got: unknown[] = [];
    const on = (e: Event) => got.push((e as CustomEvent).detail);
    window.addEventListener(AUTO_START_EVENT, on);
    notifyClinicalInput("v1", "жалобы");
    window.removeEventListener(AUTO_START_EVENT, on);
    expect(got).toEqual([{ visitId: "v1", field: "жалобы" }]);
    expect(autoStartDisabled("v1")).toBe(false);
    disableAutoStart("v1");
    expect(autoStartDisabled("v1")).toBe(true);
    expect(autoStartDisabled("v2")).toBe(false);
  });
  it("импорт, распознавание анализов и шаблоны сами приём не начинают", () => {
    for (const f of [
      "src/components/visits/ProtocolImportDialog.tsx", "src/components/visits/SmartTemplates.tsx",
      "src/components/visits/HistoryDocumentsDialog.tsx", "src/components/visits/DiagnosisRecommendationsPicker.tsx",
      "src/components/visits/AssignmentsPanel.tsx", "src/components/visits/sections/ClinicalHistorySection.tsx",
    ]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/visitAutoStart|notifyClinicalInput|visit_timing/);
    }
    // сигнал подаётся только из формы протокола и только при ручном вводе
    const detail = readFileSync("src/pages/AdminPatientVisitDetail.tsx", "utf8");
    expect(detail.match(/notifyClinicalInput\(/g)).toHaveLength(1);
    expect(detail).toMatch(/if \(typedByHand\.current\) \{\s*const field = autoStartField\(/);
  });
});
