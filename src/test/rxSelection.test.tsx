import { useState } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RxItemsPreviewDialog, type EditableRxItem } from "@/components/cabinet/RxItemsPreviewDialog";
import { normalizeRxItems } from "@/lib/prescriptions/normalizeRx";
import { toast } from "sonner";
vi.mock("sonner", () => ({ toast: { error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/prescriptions/normalizeRx", async (orig) => ({
  ...(await orig<typeof import("@/lib/prescriptions/normalizeRx")>()),
  normalizeRxItems: vi.fn(),
}));
const drug = (id: string): EditableRxItem => ({
  _id: id, _selected: true, _needsLookup: false,
  medication_ru_name: `Препарат ${id}`, medication_latin_name: `Drug${id}`,
  dosage_form: "tabulettae", dose: "", quantity: 1, frequency: "", duration: "",
});
function Host({ confirm }: { confirm: ReturnType<typeof vi.fn> }) {
  const [items, setItems] = useState([drug("1"), drug("2"), drug("3")]);
  return <RxItemsPreviewDialog open onOpenChange={() => {}} items={items} onItemsChange={setItems} onConfirm={confirm} />;
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });
describe("выбор препаратов перед выпиской", () => {
  it("создаёт рецепты только для отмеченных препаратов, включая неоткрытый бланк", () => {
    const confirm = vi.fn(); render(<Host confirm={confirm} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Выписать рецепт: Препарат 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Открыть форму рецептов (2)" }));
    expect(confirm.mock.calls[0][0].map((d: EditableRxItem) => d.medication_ru_name)).toEqual(["Препарат 1", "Препарат 3"]);
  });
  it("позднее уточнение не возвращает снятую галочку", async () => {
    let resolve!: (v: any) => void;
    vi.mocked(normalizeRxItems).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    const confirm = vi.fn(); render(<Host confirm={confirm} />);
    fireEvent.click(screen.getByRole("button", { name: "Уточнить все" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Выписать рецепт: Препарат 2" }));
    await act(async () => resolve([1, 2, 3].map(id => ({ ...drug(String(id)), source: "cache", confidence: 1 }))));
    expect(screen.getByRole("checkbox", { name: "Выписать рецепт: Препарат 2" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Открыть форму рецептов (2)" }));
    expect(confirm.mock.calls[0][0]).toHaveLength(2);
  });
  it("ошибка уточнения сохраняет выбор и разрешает повторный запуск", async () => {
    vi.mocked(normalizeRxItems).mockRejectedValueOnce(new Error("transport"));
    render(<Host confirm={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Выписать рецепт: Препарат 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Уточнить все" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole("checkbox", { name: "Выписать рецепт: Препарат 2" })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Уточнить все" })).toBeEnabled();
  });
});
