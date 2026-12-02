import { describe, it, expect, vi } from "vitest";
import { printHtml, openRxTab } from "@/lib/prescriptions/printHtml";

describe("печать рецепта", () => {
  it("если окно открылось — печатает в нём актуальный HTML", () => {
    const write = vi.fn();
    const print = vi.fn();
    const w = { document: { open: vi.fn(), write, close: vi.fn() }, focus: vi.fn(), print, close: vi.fn() } as any;
    const ch = printHtml("Рецепт", "<b>Rp: Amoxicillini</b>", "", { open: () => w });
    expect(ch).toBe("window");
    expect(write.mock.calls[0][0]).toContain("<b>Rp: Amoxicillini</b>");
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("если браузер заблокировал окно — печать через iframe текущей страницы", () => {
    const fdoc = { open: vi.fn(), write: vi.fn(), close: vi.fn() };
    const fwin = { print: vi.fn(), focus: vi.fn(), addEventListener: vi.fn() };
    const frame: any = { setAttribute: vi.fn(), style: {}, contentWindow: fwin, contentDocument: fdoc, remove: vi.fn(), isConnected: true };
    const doc: any = { createElement: () => frame, body: { appendChild: vi.fn() } };
    const ch = printHtml("Рецепт", "<i>edited</i>", "", { open: () => null, doc });
    expect(ch).toBe("iframe");
    expect(doc.body.appendChild).toHaveBeenCalledWith(frame);
    expect(fdoc.write.mock.calls[0][0]).toContain("<i>edited</i>");
    expect(fwin.print).toHaveBeenCalledTimes(1);
  });

  it("без окна и без iframe — понятная ошибка, а не тишина", () => {
    const frame: any = { setAttribute: vi.fn(), style: {}, contentWindow: null, contentDocument: null, remove: vi.fn() };
    const doc: any = { createElement: () => frame, body: { appendChild: vi.fn() } };
    expect(() => printHtml("Рецепт", "x", "", { open: () => null, doc })).toThrow(/всплывающие окна/);
  });

  it("openRxTab сообщает о заблокированной вкладке", () => {
    expect(openRxTab("/admin/prescriptions", () => null)).toBe(false);
    const w = { opener: {} } as any;
    expect(openRxTab("/admin/prescriptions", () => w)).toBe(true);
    expect(w.opener).toBeNull();
  });
});
