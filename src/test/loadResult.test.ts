import { describe, expect, it, vi } from "vitest";
import { LoadFailedError, rowOrThrow, rowsOrThrow, withRetry } from "@/lib/loadResult";

describe("loadResult", () => {
  it("ошибка запроса — исключение, а не пустой список", () => {
    expect(() => rowsOrThrow({ data: null, error: { message: "Failed to fetch" } }, "Анализы")).toThrow(LoadFailedError);
    expect(rowsOrThrow({ data: null, error: null }, "Анализы")).toEqual([]);
    expect(rowsOrThrow({ data: [1, 2], error: null }, "Анализы")).toEqual([1, 2]);
    expect(rowOrThrow({ data: null, error: null }, "Визит")).toBeNull();
    expect(() => rowOrThrow({ data: null, error: { message: "x" } }, "Визит")).toThrow("Визит: x");
  });

  it("повтор сглаживает разовый сбой", async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValue("ok");
    await expect(withRetry(fn, { delayMs: 0 })).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("после всех попыток отдаёт последнюю ошибку", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("down"));
    await expect(withRetry(fn, { attempts: 3, delayMs: 0 })).rejects.toThrow("down");
    expect(fn).toHaveBeenCalledTimes(3);
  });
});
