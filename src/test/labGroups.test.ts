import { describe, expect, it } from "vitest";
import { assignLabGroups, canonicalLabPanel, isLegacyLabGroup } from "../../supabase/functions/parse-medical-pdf/labGroups";
import { buildLabTables, labTableHeading } from "@/lib/visits/recognizedLabs";

describe("recognized lab grouping", () => {
  it("uses the study named by recognition, so blood leukocytes and semen leukocytes stay apart", () => {
    const groups = assignLabGroups([
      { panel: "Общий (клинический) анализ крови", name: "Лейкоциты", unit: "10^9/л" },
      { panel: "Спермограмма", name: "Лейкоциты", unit: "млн/мл" },
      { panel: "ОАМ", name: "Лейкоциты", unit: "в п/зр" },
    ]);
    expect(groups).toEqual(["Клинический анализ крови", "Спермограмма", "Общий анализ мочи"]);
  });

  it("keeps an unknown study name exactly as recognition returned it", () => {
    expect(canonicalLabPanel("Тест на что-то редкое")).toBeNull();
    expect(assignLabGroups([{ panel: "Тест на что-то редкое", name: "X" }])).toEqual(["Тест на что-то редкое"]);
  });

  it("classifies older scans without a study name by analyte and neighbours", () => {
    const rows = [
      { name: "Гемоглобин", unit: "г/л" },
      { name: "Лейкоциты", unit: "" },
      { name: "Тромбоциты", unit: "" },
      { name: "Объем эякулята", unit: "мл" },
      { name: "Лейкоциты", unit: "" },
      { name: "Концентрация сперматозоидов", unit: "млн/мл" },
      { name: "Тестостерон общий", unit: "нмоль/л" },
      { name: "Гликированный гемоглобин", unit: "%" },
      { name: "Удельный вес", unit: "" },
      { name: "Глюкоза", unit: "" },
      { name: "Кетоновые тела", unit: "" },
      { name: "Глюкоза", unit: "ммоль/л" },
    ].map((r) => ({ ...r, doc: "a.pdf" }));
    rows[rows.length - 1].doc = "b.pdf";
    expect(assignLabGroups(rows)).toEqual([
      "Клинический анализ крови", "Клинический анализ крови", "Клинический анализ крови",
      "Спермограмма", "Спермограмма", "Спермограмма",
      "Гормональный профиль", "Биохимический анализ крови",
      "Общий анализ мочи", "Общий анализ мочи", "Общий анализ мочи",
      "Биохимический анализ крови",
    ]);
  });

  it("follows a document named after one study, even for a lone misrecognised analyte", () => {
    const doc = "Spermogramma_14.11.2026.pdf";
    const rows = [
      { name: "pH", unit: "", doc },
      { name: "MCV", unit: "мл", doc },
      { name: "Консистенция", unit: "см", doc },
      { name: "Количество сперматозоидов в 1 мл эякулята", unit: "млн./мл", doc },
      { name: "Прогрессивная подвижность", unit: "%", doc },
      { name: "Жизнеспособность", unit: "%", doc },
      { name: "Дефекты головки", unit: "%", doc },
      { name: "MAR IgG-тест", unit: "%", doc: "Mar_14.11.2026.pdf" },
    ];
    expect(assignLabGroups(rows)).toEqual([...Array(7).fill("Спермограмма"), "Дополнительные исследования эякулята"]);
  });

  it("treats the old stored placeholders as no study name", () => {
    expect(isLegacyLabGroup("Загружено", "Лейкоциты")).toBe(true);
    expect(isLegacyLabGroup("Тестостерон", "Тестостерон общий")).toBe(true);
    expect(isLegacyLabGroup("Спермограмма", "Лейкоциты")).toBe(false);
  });

  it("builds one table per study in a fixed order and keeps recognition order inside", () => {
    const tables = buildLabTables([
      { test_group: "Спермограмма", test_name: "Объем", value: 3, test_date: "2026-12-01" },
      { test_group: "Загружено", test_name: "Тромбоциты", value: 250, test_date: "2026-12-01" },
      { test_group: "Спермограмма", test_name: "Лейкоциты", value: 0.2, test_date: "2026-12-01" },
      { test_group: "MCV", test_name: "MCV", value: 90, test_date: "2026-12-01" },
    ]);
    expect(tables.map((t) => [labTableHeading(t), t.rows.map((r) => r.name)])).toEqual([
      ["Клинический анализ крови · 01.12.2026", ["Тромбоциты", "MCV"]],
      ["Спермограмма · 01.12.2026", ["Объем", "Лейкоциты"]],
    ]);
  });

  it("turns repeated results into a comparison by date, matching within the same study only", () => {
    const tables = buildLabTables(
      [
        { test_group: "Спермограмма", test_name: "Лейкоциты", value: 0.2, test_date: "2026-12-04" },
        { test_group: "Спермограмма", test_name: "Объем", value: 5.2, test_date: "2026-12-04" },
        { test_group: "Гормональный профиль", test_name: "Тестостерон", value: 15, test_date: "2026-12-04" },
      ],
      [
        { test_group: "Спермограмма", test_name: "Лейкоциты", value: 1.5, test_date: "2026-09-01" },
        { test_group: "Клинический анализ крови", test_name: "Лейкоциты", value: 6.1, test_date: "2026-10-01" },
        { test_group: "Спермограмма", test_name: "Лейкоциты", value: 9, test_date: "2026-12-04" },
      ],
    );
    expect(tables.map((t) => [t.title, t.dates])).toEqual([
      ["Гормональный профиль", ["2026-12-04"]],
      ["Спермограмма", ["2026-09-01", "2026-12-04"]],
    ]);
    const sperm = tables[1].rows;
    expect(sperm[0].cells).toEqual({ "2026-09-01": 1.5, "2026-12-04": 0.2 });
    expect(sperm[1].cells).toEqual({ "2026-12-04": 5.2 });
  });

  it("keeps the dates of the visit and only the latest earlier dates", () => {
    const previous = ["01", "02", "03", "04", "05", "06"].map((m) => ({
      test_group: "Гормональный профиль", test_name: "Тестостерон", value: 10, test_date: `2026-${m}-01`,
    }));
    const [t] = buildLabTables(
      [{ test_group: "Гормональный профиль", test_name: "Тестостерон", value: 15, test_date: "2026-12-04" }],
      previous,
    );
    expect(t.dates).toEqual(["2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01", "2026-12-04"]);
  });
});
