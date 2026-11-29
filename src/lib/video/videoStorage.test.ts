import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveVideoSrc } from "./videoStorage";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/backendEndpoints", () => ({ runtimeBackendBase: () => "https://backend.example.test" }));
vi.mock("@/lib/research/uploadToYc", () => ({ uploadWithProgress: vi.fn() }));
vi.mock("@/lib/video/posters", () => ({ uploadPoster: vi.fn() }));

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
