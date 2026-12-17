import { describe, it, expect, vi } from "vitest";
import { printHtml, openRxTab } from "@/lib/prescriptions/printHtml";

describe("печать рецепта", () => {
  it("печатает актуальный (отредактированный) HTML через iframe страницы, не открывая окно", async () => {
    const open = vi.spyOn(window, "open");
    const print = vi.fn().mockResolvedValue(undefined);
    await printHtml("Рецепт", "<b>Rp: Amoxicillini</b>", "body{margin:0}", { print });
    expect(print).toHaveBeenCalledTimes(1);
    expect(print.mock.calls[0][0]).toContain("<b>Rp: Amoxicillini</b>");
    expect(print.mock.calls[0][0]).toContain("<title>Рецепт</title>");
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("сбой печати — отклонённый промис с понятной ошибкой, а не тишина", async () => {
    const print = vi.fn().mockRejectedValue(new Error("Не удалось подготовить печать"));
    await expect(printHtml("Рецепт", "x", "", { print })).rejects.toThrow(/подготовить печать/);
  });

  it("openRxTab сообщает о заблокированной вкладке", () => {
    expect(openRxTab("/admin/prescriptions", () => null)).toBe(false);
    const w = { opener: {} } as any;
    expect(openRxTab("/admin/prescriptions", () => w)).toBe(true);
    expect(w.opener).toBeNull();
  });
});
