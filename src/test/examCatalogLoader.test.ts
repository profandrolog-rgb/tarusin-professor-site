import { describe, expect, it, vi } from "vitest";
import { ExamCatalogLoadError, loadWithRetry } from "@/lib/surgery/examCatalogLoader";

describe("загрузка справочника обследований путёвки", () => {
  it("повторяет после ошибки и возвращает список", async () => {
    const fetchOnce = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch" } })
      .mockResolvedValueOnce({ data: [{ id: "1" }], error: null });
    await expect(loadWithRetry(fetchOnce, { delayMs: 0 })).resolves.toEqual([{ id: "1" }]);
    expect(fetchOnce).toHaveBeenCalledTimes(2);
  });

  it("пустой ответ считает сбоем и повторяет", async () => {
    const fetchOnce = vi
      .fn()
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [{ id: "1" }], error: null });
    await expect(loadWithRetry(fetchOnce, { delayMs: 0 })).resolves.toHaveLength(1);
  });

  it("после трёх неудач сообщает причину, а не пустой список", async () => {
    const fetchOnce = vi.fn().mockRejectedValue(new Error("network down"));
    const p = loadWithRetry(fetchOnce, { delayMs: 0 });
    await expect(p).rejects.toBeInstanceOf(ExamCatalogLoadError);
    await expect(p).rejects.toThrow("network down");
    expect(fetchOnce).toHaveBeenCalledTimes(3);
  });
});
