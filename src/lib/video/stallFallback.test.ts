import { describe, expect, it } from "vitest";
import { stalledVideoFallback, VIDEO_STALL_MS } from "./stallFallback";

const api3 = "https://api3.tarusin.pro/functions/v1/article-video-signurl?operation=stream&objectKey=article-videos%2Fa.mp4";
const api2 = "https://api2.tarusin.pro/functions/v1/article-video-signurl?operation=stream&objectKey=article-videos%2Fa.mp4";
const video = (over: Partial<{ readyState: number; error: unknown; src: string }> = {}) =>
  ({ readyState: 0, error: null, src: api3, ...over }) as any;

describe("зависшее видео статьи", () => {
  it("ждёт 12 секунд", () => expect(VIDEO_STALL_MS).toBe(12_000));
  it("нет сведений о видео: тот же путь через запасной адрес", () => {
    expect(stalledVideoFallback(video(), api3, "tarusin.pro")).toBe(api2);
  });
  it("видео уже отвечает: адрес не меняется", () => {
    expect(stalledVideoFallback(video({ readyState: 1 }), api3, "tarusin.pro")).toBeNull();
  });
  it("плеер сообщил об ошибке: её обрабатывает общий переход, второй раз не переключаем", () => {
    expect(stalledVideoFallback(video({ error: { code: 2 } }), api3, "tarusin.pro")).toBeNull();
  });
  it("адрес в плеере уже сменён: не трогаем", () => {
    expect(stalledVideoFallback(video({ src: api2 }), api3, "tarusin.pro")).toBeNull();
  });
  it("запасной адрес последний: дальше переключать некуда", () => {
    expect(stalledVideoFallback(video({ src: api2 }), api2, "tarusin.pro")).toBeNull();
  });
  it("адрес вне цепочки (предпросмотр, прямая ссылка): не меняется", () => {
    expect(stalledVideoFallback(video({ src: "https://example.test/v.mp4" }), "https://example.test/v.mp4", "tarusin.pro")).toBeNull();
  });
});
