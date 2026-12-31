import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } } }));
vi.mock("@/lib/backendEndpoints", () => ({ runtimeBackendBase: () => "https://backend.example.test" }));
vi.mock("@/lib/research/uploadToYc", () => ({ uploadWithProgress: vi.fn() }));
vi.mock("@/lib/video/posters", () => ({ uploadPoster: vi.fn() }));

import { isStreamUrl, resolvePlayback } from "./streamSource";

const ref = { cloud: "yandex" as const, key: "article-videos/a.mp4" };
const hls = "https://packman.video.cloud.yandex.net/vod/x/ysign1=abc/master.m3u8";
const file = "https://storage.yandexcloud.net/bucket/article-videos/a.mp4?X-Amz-Signature=abc";

beforeEach(() => invoke.mockReset());

describe("источник для плеера галереи", () => {
  it("копия готова и включена: сервер отдаёт поток", async () => {
    invoke.mockResolvedValueOnce({ data: { ok: true, kind: "hls", url: hls }, error: null });
    expect(await resolvePlayback(ref)).toEqual({ kind: "hls", url: hls });
    expect(invoke).toHaveBeenCalledWith("article-video-signurl", { body: { operation: "play", objectKey: ref.key } });
  });

  it("копии нет, она выключена или не готова: исходный файл одним запросом", async () => {
    invoke.mockResolvedValueOnce({ data: { ok: true, kind: "file", url: file }, error: null });
    expect(await resolvePlayback(ref)).toEqual({ kind: "file", url: file });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("сервер ещё без новой операции: прежняя ссылка на файл", async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { message: "invalid operation" } });
    invoke.mockResolvedValueOnce({ data: { url: file }, error: null });
    expect(await resolvePlayback(ref)).toEqual({ kind: "file", url: file });
    expect(invoke).toHaveBeenLastCalledWith("article-video-signurl", { body: { operation: "get", objectKey: ref.key } });
  });

  it("поток с постороннего адреса не принимается", async () => {
    invoke.mockResolvedValueOnce({ data: { ok: true, kind: "hls", url: "https://evil.example/master.m3u8" }, error: null });
    invoke.mockResolvedValueOnce({ data: { url: file }, error: null });
    expect(await resolvePlayback(ref)).toEqual({ kind: "file", url: file });
  });

  it("поток — только https-адрес Cloud Video с описанием m3u8", () => {
    expect(isStreamUrl(hls)).toBe(true);
    expect(isStreamUrl(file)).toBe(false);
    expect(isStreamUrl("http://packman.video.cloud.yandex.net/master.m3u8")).toBe(false);
    expect(isStreamUrl("https://video.cloud.yandex.net.evil.example/master.m3u8")).toBe(false);
  });
});
