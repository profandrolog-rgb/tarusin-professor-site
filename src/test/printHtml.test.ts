import { describe, it, expect, vi } from "vitest";
import { printHtml, openRxTab } from "@/lib/prescriptions/printHtml";
import { printHtmlDocument } from "@/lib/printHtml";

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

describe("печать через скрытый iframe", () => {
  it("после печати фокус возвращается на кнопку, с которой печать запущена", async () => {
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    btn.focus();
    const desc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow")!;
    const print = vi.fn();
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
      configurable: true,
      get() {
        const w = desc.get!.call(this);
        // как в браузере: печать уводит фокус в iframe
        if (w) { w.print = print; w.focus = () => (document.activeElement as HTMLElement | null)?.blur(); }
        return w;
      },
    });
    try {
      await printHtmlDocument("<html><head></head><body>Бланк</body></html>");
    } finally {
      Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", desc);
    }
    expect(print).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(btn);
    document.getElementById("tp-print-frame")?.remove();
    btn.remove();
  });
});
