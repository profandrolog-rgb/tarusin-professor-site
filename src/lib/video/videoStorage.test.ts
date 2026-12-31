import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARTICLE_VIDEO_AUTH_LOST_MESSAGE } from "./streamAdmin";
import { resolveVideoSrc, uploadArticleVideo } from "./videoStorage";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), refreshSession: vi.fn(), upload: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: mocks.invoke }, auth: { refreshSession: mocks.refreshSession } },
}));
vi.mock("@/lib/backendEndpoints", () => ({ runtimeBackendBase: () => "https://backend.example.test" }));
vi.mock("@/lib/research/uploadToYc", () => ({ uploadWithProgress: mocks.upload }));
vi.mock("@/lib/video/posters", () => ({ uploadPoster: vi.fn() }));

const httpError = (status: number, reason: string) => ({
  message: "Edge Function returned a non-2xx status code",
  context: new Response(JSON.stringify({ error: reason }), { status, headers: { "Content-Type": "application/json" } }),
});
const videoFile = () => new File(["video"], "new.mp4", { type: "video/mp4" });

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.refreshSession.mockReset().mockResolvedValue({ data: {}, error: null });
  mocks.upload.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe("Постоянный адрес видео Яндекса", () => {
  it("не меняется после истечения часа и не содержит временную подпись", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-29T14:00:00Z"));
    const ref = { cloud: "yandex" as const, key: "article-videos/example.mp4" };
    const first = await resolveVideoSrc(ref);
    expect(first).toBe("https://backend.example.test/functions/v1/article-video-signurl?operation=stream&objectKey=article-videos%2Fexample.mp4");
    vi.advanceTimersByTime(3601_000);
    expect(await resolveVideoSrc(ref)).toBe(first);
    expect(new URL(first).searchParams.has("X-Amz-Signature")).toBe(false);
  });

  it("сохраняет ключ ранее загруженного видео", async () => {
    const key = "article-videos/old-file with space.mp4";
    const url = new URL(await resolveVideoSrc({ cloud: "yandex", key }));
    expect(url.searchParams.get("objectKey")).toBe(key);
  });
});

describe("Ошибки article-video-signurl при загрузке", () => {
  it("401 → обновление входа → успешная загрузка", async () => {
    mocks.invoke
      .mockResolvedValueOnce({ data: null, error: httpError(401, "unauthorized") })
      .mockResolvedValueOnce({ data: { ok: true, url: "https://storage.yandexcloud.net/signed-upload", objectKey: "article-videos/new.mp4" }, error: null });
    await expect(uploadArticleVideo({ file: videoFile(), cloud: "yandex" })).resolves.toEqual({ cloud: "yandex", key: "article-videos/new.mp4" });
    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
  });

  it("401 → 401: понятное сообщение, файл не передаётся", async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: httpError(401, "unauthorized") });
    await expect(uploadArticleVideo({ file: videoFile(), cloud: "yandex" })).rejects.toThrow(ARTICLE_VIDEO_AUTH_LOST_MESSAGE);
    expect(mocks.refreshSession).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("403: понятное сообщение о правах", async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: httpError(403, "forbidden") });
    await expect(uploadArticleVideo({ file: videoFile(), cloud: "yandex" })).rejects.toThrow("Нет прав на загрузку видео");
    expect(mocks.refreshSession).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("5xx: русское сообщение с причиной сервера", async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: httpError(500, "storage timeout") });
    await expect(uploadArticleVideo({ file: videoFile(), cloud: "yandex" })).rejects.toThrow("Сервер не ответил, попробуйте ещё раз: storage timeout");
    expect(mocks.refreshSession).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
