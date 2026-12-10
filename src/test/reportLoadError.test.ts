import { beforeEach, describe, expect, it, vi } from "vitest";

const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a) } }));

describe("reportLoadError", () => {
  beforeEach(() => {
    toastError.mockReset();
    vi.resetModules();
  });

  it("в рабочем разделе показывает, что не загрузилось, и не повторяется 15 с", async () => {
    window.history.pushState({}, "", "/admin/visits");
    const { reportLoadError } = await import("@/lib/reportLoadError");
    reportLoadError("lab_results", { message: "Failed to fetch" });
    reportLoadError("lab_results", { message: "Failed to fetch" });
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError.mock.calls[0][0]).toBe("Не загрузилось: анализы");
  });

  it("запись — «Не сохранилось»", async () => {
    window.history.pushState({}, "", "/cabinet");
    const { reportLoadError } = await import("@/lib/reportLoadError");
    reportLoadError("patients", { message: "x" }, { write: true });
    expect(toastError.mock.calls[0][0]).toBe("Не сохранилось: пациенты");
  });

  it("на публичной странице посетителя не беспокоит", async () => {
    window.history.pushState({}, "", "/articles/fimoz");
    const { reportLoadError } = await import("@/lib/reportLoadError");
    reportLoadError("articles", { message: "x" });
    expect(toastError).not.toHaveBeenCalled();
  });

  it("без ошибки — тишина", async () => {
    window.history.pushState({}, "", "/admin");
    const { reportLoadError } = await import("@/lib/reportLoadError");
    reportLoadError("patients", null);
    expect(toastError).not.toHaveBeenCalled();
  });
});
