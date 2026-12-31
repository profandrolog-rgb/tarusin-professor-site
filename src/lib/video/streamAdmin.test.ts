import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } } }));

import { fetchStreamStatuses, isStreamPending, streamStatusLabel, syncStreams, type StreamInfo } from "./streamAdmin";

const info = (over: Partial<StreamInfo>): StreamInfo => ({
  objectKey: "article-videos/a.mp4", status: "queued", enabled: false, percent: 0, durationSeconds: null, error: null, ...over,
});

beforeEach(() => invoke.mockReset());

describe("статусы потоковой версии в редакторе", () => {
  it("у ролика без копии надписи нет", () => expect(streamStatusLabel(undefined)).toBeNull());
  it("передача и обработка: играет исходный файл", () => {
    expect(streamStatusLabel(info({ status: "queued" }))?.text).toBe("Обрабатывается, пока играет исходный файл");
    expect(streamStatusLabel(info({ status: "uploading", percent: 37 }))?.text).toBe("Обрабатывается (передано 37%), пока играет исходный файл");
    expect(streamStatusLabel(info({ status: "processing", percent: 100 }))?.text).toBe("Обрабатывается, пока играет исходный файл");
  });
  it("готово и включено — быстрая версия", () => {
    expect(streamStatusLabel(info({ status: "ready", enabled: true, durationSeconds: 460 }))).toEqual({ text: "Готово, показывается быстрая версия (7:40)", tone: "ok" });
  });
  it("готово, но выключено врачом — исходный файл", () => {
    expect(streamStatusLabel(info({ status: "ready", enabled: false }))?.text).toBe("Готово, быстрая версия выключена: играет исходный файл");
  });
  it("ошибка — с причиной", () => {
    expect(streamStatusLabel(info({ status: "error", error: "Яндекс не смог обработать файл" }))).toEqual({
      text: "Ошибка, играет исходный файл: Яндекс не смог обработать файл", tone: "error",
    });
  });
  it("обновлять нужно только пока копия готовится", () => {
    expect(isStreamPending(info({ status: "uploading" }))).toBe(true);
    expect(isStreamPending(info({ status: "ready" }))).toBe(false);
    expect(isStreamPending(info({ status: "error" }))).toBe(false);
    expect(isStreamPending(undefined)).toBe(false);
  });
});

describe("запросы редактора", () => {
  it("сохранение галереи не ставит старые ролики в очередь: create=false", async () => {
    invoke.mockResolvedValue({ data: { ok: true, streams: [] }, error: null });
    await syncStreams({ articleId: "id-1", ownerSlug: "inline-id-1" }, [{ objectKey: "article-videos/old.mp4", caption: "Этап" }], false);
    expect(invoke).toHaveBeenCalledWith("article-video-signurl", {
      body: { operation: "stream_enqueue", articleId: "id-1", ownerSlug: "inline-id-1", items: [{ objectKey: "article-videos/old.mp4", caption: "Этап" }], create: false },
    });
  });
  it("полные https-ссылки и пустой список на сервер не уходят", async () => {
    expect(await syncStreams({ ownerSlug: "s" }, [{ objectKey: "https://example.test/v.mp4", caption: "" }], true)).toEqual([]);
    expect(await fetchStreamStatuses(["https://example.test/v.mp4"])).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });
  it("ошибка сервера доходит до редактора текстом", async () => {
    invoke.mockResolvedValue({ data: { error: "Исходный файл не найден в хранилище" }, error: null });
    await expect(syncStreams({ ownerSlug: "s" }, [{ objectKey: "article-videos/x.mp4", caption: "" }], true)).rejects.toThrow("Исходный файл не найден");
  });
});
