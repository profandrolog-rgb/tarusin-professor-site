import { describe, expect, it } from "vitest";
import {
  DEFAULT_AMBULATORY_SURGERY, ambOperationDate, ambRecommendationLines, ambTimeText, buildAmbJournalPayload, parsePositiveInt,
} from "./ambulatorySurgery";

describe("Амбулаторная операция", () => {
  it("по умолчанию: противопоказаний нет, аллергия на анестетики не отмечена", () => {
    expect(DEFAULT_AMBULATORY_SURGERY.amb.contraindications).toBe("Противопоказаний нет");
    expect(DEFAULT_AMBULATORY_SURGERY.amb.anesthetic_allergy).toBe("Не отмечены");
  });
  it("по умолчанию рекомендована только ежедневная смена повязки", () => {
    expect(ambRecommendationLines(DEFAULT_AMBULATORY_SURGERY.amb)).toEqual(["Смена повязки ежедневно."]);
  });
  it("в рекомендации идут только отмеченные растворы, срок швов и нурофен с кратностью", () => {
    expect(ambRecommendationLines({
      rec_daily_dressing: true,
      rec_antiseptics: ["фукорцином", "раствором перекиси водорода 3%"],
      suture_removal_day: 7, nurofen_dose: 100, nurofen_times: 3, rec_extra: " Покой 3 дня. ",
    })).toEqual([
      "Смена повязки ежедневно.",
      "Обработка шва (раны) раствором перекиси водорода 3%, фукорцином.",
      "Снятие швов на 7 сутки.",
      "При болях — нурофен 100 мг до 3 раз в сутки.",
      "Покой 3 дня.",
    ]);
  });
  it("нурофен без кратности печатается одной дозой", () => {
    expect(ambRecommendationLines({ nurofen_dose: 200 })).toEqual(["При болях — нурофен 200 мг."]);
  });
  it("дата операции — указанная, иначе дата приёма", () => {
    expect(ambOperationDate({ operation_date: "2026-12-09" }, "2026-12-10T09:00:00Z")).toBe("2026-12-09");
    expect(ambOperationDate({ operation_date: "" }, "2026-12-10T09:00:00Z")).toBe("2026-12-10");
  });
  it("время операции печатается интервалом", () => {
    expect(ambTimeText({ time_start: "10:00", time_end: "10:40" })).toBe("10:00 – 10:40");
    expect(ambTimeText({})).toBe("");
  });
  it.each(["", "0", "-1", "1.5", "abc"])("не принимает недопустимое число %s", (value) => {
    expect(parsePositiveInt(value)).toBeNull();
  });

  const base = { patientName: "Иванов Иван", birthDate: "2015-03-01", visitDate: "2026-12-10" };
  it("в журнал не заносится без названия операции или диагноза", () => {
    expect(buildAmbJournalPayload({ ...base, data: { operation_name: "", amb: { diagnosis_after: "Фимоз" } } })).toBeNull();
    expect(buildAmbJournalPayload({ ...base, data: { operation_name: "Циркумцизия", amb: {} } })).toBeNull();
  });
  it("в журнал идёт диагноз после операции, протокол, хирург, ассистент и осложнения", () => {
    expect(buildAmbJournalPayload({
      ...base,
      data: { operation_name: "Циркумцизия", operation_date: "2026-12-09",
        amb: { diagnosis_before: "Фимоз?", diagnosis_after: "Рубцовый фимоз", operation_protocol: "Ход операции", assistant: "Петров", complications: "" } },
    })).toEqual({
      operation_date: "2026-12-09", patient_name: "Иванов Иван", patient_birth_date: "2015-03-01",
      diagnosis: "Рубцовый фимоз", operation_name: "Циркумцизия", protocol_notes: "Ход операции",
      surgeon_name: "Профессор, д.м.н. Тарусин Дмитрий Игоревич", assistant_name: "Петров", complications: null,
    });
  });
  it("без диагноза после операции в журнал идёт диагноз до операции", () => {
    expect(buildAmbJournalPayload({ ...base, data: { operation_name: "Циркумцизия", amb: { diagnosis_before: "Фимоз" } } })?.diagnosis).toBe("Фимоз");
  });
});
