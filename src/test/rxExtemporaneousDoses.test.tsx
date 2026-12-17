import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { PrescriptionPrint, formatRxDoses, formatRxVolume } from "@/components/prescriptions/PrescriptionPrint";

const base = {
  prescription_date: "2026-12-17",
  doctor_name: "Профессор, д.м.н. Тарусин Дмитрий Игоревич",
  prescription_type: "extemporaneous",
  patient: { full_name: "Тестов Тест", birth_date: "2015-01-01" },
  signa: "Ректально. По 1 свече 1 раз в день на ночь",
  extemporaneous_form_type: "suppositoria",
  ingredients: [
    { ingredient_name: "Papaverini hydrochloridi", amount: "0,02", unit: "г" },
    { ingredient_name: "Olei Cacao", amount: "1,5", unit: "г" },
  ],
};

const lines = (p: any, editable = false) => {
  const { container } = render(<PrescriptionPrint prescription={p} editable={editable} />);
  return Array.from(container.querySelectorAll(".prescription-print-area div"))
    .filter((d) => d.children.length === 0 || d.querySelector("span, strong"))
    .map((d) => (d.textContent || "").replace(/\s+/g, " ").trim());
};

describe("экстемпоральный рецепт: D.t.d. N. и ad … ml", () => {
  it("с количеством доз печатает «D.t.d. N. 10» между M.f. и D.S.", () => {
    const l = lines({ ...base, extemporaneous_doses: 10 });
    const mf = l.indexOf("M.f. suppositoria");
    const dtd = l.indexOf("D.t.d. N. 10");
    const ds = l.findIndex((x) => x.startsWith("D.S. "));
    expect(mf).toBeGreaterThan(-1);
    expect(dtd).toBeGreaterThan(mf);
    expect(ds).toBeGreaterThan(dtd);
  });

  it("без значений бланк такой же, как раньше: нет ни D.t.d., ни ad", () => {
    for (const p of [base, { ...base, extemporaneous_doses: null, extemporaneous_total_volume: null }]) {
      const text = lines(p).join("\n");
      expect(text).not.toContain("D.t.d.");
      expect(text).not.toMatch(/\bad\b.*ml/);
      expect(text).toContain("M.f. suppositoria");
      expect(text).toContain("D.S. Ректально");
    }
  });

  it("общий объём печатается строкой «ad 200 ml» после последнего ингредиента", () => {
    const l = lines({ ...base, extemporaneous_form_type: "mixtura", extemporaneous_total_volume: 200 });
    const last = l.indexOf("Olei Cacao 1,5 г");
    expect(l[last + 1]).toBe("ad 200 ml");
    expect(l.indexOf("M.f. mixturam")).toBeGreaterThan(last + 1);
    expect(l.join("\n")).not.toContain("D.t.d.");
  });

  it("в предпросмотре число доз и объём правятся как соседние строки", () => {
    const { getByRole } = render(
      <PrescriptionPrint prescription={{ ...base, extemporaneous_doses: 10, extemporaneous_total_volume: "150.5" }} editable />,
    );
    expect(getByRole("textbox", { name: "Количество доз" }).textContent).toBe("10");
    expect(getByRole("textbox", { name: "Общий объём" }).textContent).toBe("150,5");
  });

  it("некорректные значения строку не создают", () => {
    expect(formatRxDoses(0)).toBe("");
    expect(formatRxDoses("2.5")).toBe("");
    expect(formatRxDoses("")).toBe("");
    expect(formatRxDoses("12")).toBe("12");
    expect(formatRxVolume("0")).toBe("");
    expect(formatRxVolume("abc")).toBe("");
    expect(formatRxVolume("200,5")).toBe("200,5");
  });
});
