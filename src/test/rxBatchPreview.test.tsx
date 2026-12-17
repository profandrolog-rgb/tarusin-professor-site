import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { PrescriptionPreview } from "@/components/prescriptions/PrescriptionPreview";
import { RxItemsPreviewDialog, type EditableRxItem } from "@/components/cabinet/RxItemsPreviewDialog";
import { useState } from "react";

vi.mock("@/lib/exportPdf", () => ({ exportNodeToPdf: vi.fn() }));
// Печать идёт через скрытый iframe (printHtmlDocument): перехватываем готовый HTML.
const printed = vi.hoisted(() => ({ html: "" }));
vi.mock("@/lib/printHtml", () => ({
  printHtmlDocument: vi.fn(async (h: string) => { printed.html = h; }),
}));
vi.mock("@/lib/prescriptions/normalizeRx", async (orig) => ({
  ...(await orig<typeof import("@/lib/prescriptions/normalizeRx")>()),
  normalizeRxItems: vi.fn(async () => null),
}));

const blank = (name: string) => ({
  prescription_date: "2026-12-09",
  doctor_name: "Профессор",
  prescription_type: "standard",
  patient: { full_name: "Иванов Иван", birth_date: "2010-01-01" },
  items: [{ medication_latin_name: name, dosage_form: "", dose: "", quantity: 1, frequency: "", duration: "" }],
});

describe("предпросмотр нескольких рецептов", () => {
  beforeEach(() => { printed.html = ""; });
  afterEach(() => vi.restoreAllMocks());

  it("показывает все 10 бланков, листает вперёд-назад и печатает только отмеченные", () => {
    const list = Array.from({ length: 10 }, (_, i) => blank(`Drug${i + 1}`));
    render(<PrescriptionPreview prescriptions={list} trigger={<button>Предпросмотр</button>} />);
    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр" }));

    expect(screen.getByText("Бланк 1 из 10")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-rx-blank]")).toHaveLength(10);

    fireEvent.click(screen.getByRole("button", { name: /Вперёд/ }));
    expect(screen.getByText("Бланк 2 из 10")).toBeInTheDocument();
    const second = document.querySelector<HTMLElement>('[data-rx-blank="1"]')!;
    expect(second.style.display).toBe("flex");
    expect(document.querySelector<HTMLElement>('[data-rx-blank="0"]')!.style.display).toBe("none");

    // правка на втором бланке сохраняется при листании
    within(second).getByRole("textbox", { name: "Препарат 1" }).textContent = "Исправлено";
    fireEvent.click(screen.getByRole("button", { name: /Назад/ }));
    expect(screen.getByText("Бланк 1 из 10")).toBeInTheDocument();

    // снять галочку с первого бланка
    fireEvent.click(screen.getByRole("checkbox", { name: "Печатать этот бланк" }));
    expect(screen.getByText("К печати: 9 из 10")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Печать выбранных (9)" }));

    expect(printed.html.match(/class="rx-sheet"/g)).toHaveLength(9);
    expect(printed.html).not.toContain("Drug1<");
    expect(printed.html).toContain("Исправлено");
    expect(printed.html).toContain("Drug10");
  });

  it("один рецепт — предпросмотр без листания, как раньше", () => {
    render(<PrescriptionPreview prescription={blank("Solo")} trigger={<button>Предпросмотр</button>} />);
    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр" }));
    expect(screen.queryByRole("button", { name: /Вперёд/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Печать" }));
    expect(printed.html).toContain("Solo");
    expect(printed.html).not.toContain("rx-sheet");
  });
});

describe("окно уточнения рецептов", () => {
  function Host() {
    const [items, setItems] = useState<EditableRxItem[]>(
      Array.from({ length: 10 }, (_, i) => ({
        _id: `id${i}`, _selected: true, _needsLookup: false,
        medication_ru_name: `Препарат ${i + 1}`, medication_latin_name: `Drug${i + 1}`,
        dosage_form: "tabulettae", dose: "", quantity: 1, frequency: "", duration: "", signa: null,
      })),
    );
    return <RxItemsPreviewDialog open onOpenChange={() => {}} items={items} onItemsChange={setItems} onConfirm={() => {}} />;
  }

  it("листает все 10 рецептов и даёт править любой", () => {
    render(<Host />);
    expect(screen.getByText("Рецепт 1 из 10")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Drug1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Рецепт 10" }));
    expect(screen.getByText("Рецепт 10 из 10")).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue("Drug10"), { target: { value: "Tamsulosini" } });
    fireEvent.click(screen.getByRole("button", { name: /Назад/ }));
    expect(screen.getByDisplayValue("Drug9")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Показать все списком" }));
    expect(screen.getByDisplayValue("Tamsulosini")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Drug1")).toBeInTheDocument();
  });
});
