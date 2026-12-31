import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const instances: Array<{ handlers: Record<string, (e: string, d: { fatal?: boolean; frag?: { stats: { loaded: number } } }) => void>; destroy: ReturnType<typeof vi.fn>; loadSource: ReturnType<typeof vi.fn>; attachMedia: ReturnType<typeof vi.fn>; config: unknown }> = [];
vi.mock("hls.js", () => {
  class FakeHls {
    static isSupported = () => true;
    static Events = { ERROR: "hlsError", MANIFEST_LOADED: "hlsManifestLoaded", LEVEL_LOADED: "hlsLevelLoaded", FRAG_LOADING: "hlsFragLoading", FRAG_LOADED: "hlsFragLoaded" };
    handlers: Record<string, (e: string, d: { fatal?: boolean; frag?: { stats: { loaded: number } } }) => void> = {};
    destroy = vi.fn();
    loadSource = vi.fn();
    attachMedia = vi.fn();
    constructor(public config: unknown) { instances.push(this as never); }
    on(event: string, handler: (e: string, d: { fatal?: boolean; frag?: { stats: { loaded: number } } }) => void) { this.handlers[event] = handler; }
  }
  return { default: FakeHls };
});

import { attachStream } from "./hlsPlayer";

const url = "https://packman.video.cloud.yandex.net/vod/x/master.m3u8";
const flush = async () => { await vi.advanceTimersByTimeAsync(0); await vi.advanceTimersByTimeAsync(0); };

function makeVideo(readyState = 0) {
  const video = document.createElement("video");
  Object.defineProperty(video, "readyState", { get: () => readyState, configurable: true });
  video.play = vi.fn().mockResolvedValue(undefined);
  video.load = vi.fn();
  video.canPlayType = vi.fn().mockReturnValue("") as never;
  return video;
}

beforeEach(() => { instances.length = 0; vi.useFakeTimers(); });
afterEach(() => vi.useRealTimers());

describe("потоковая версия в плеере галереи", () => {
  it("подключает поток к тому же <video>", async () => {
    const video = makeVideo();
    attachStream(video, url, { onFail: vi.fn() });
    await flush();
    expect(instances).toHaveLength(1);
    expect(instances[0].loadSource).toHaveBeenCalledWith(url);
    expect(instances[0].attachMedia).toHaveBeenCalledWith(video);
  });

  it("поток не запустился за 12 секунд: отказ и освобождение плеера", async () => {
    const onFail = vi.fn();
    attachStream(makeVideo(0), url, { onFail });
    await flush();
    await vi.advanceTimersByTimeAsync(11_999);
    expect(onFail).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(instances[0].destroy).toHaveBeenCalled();
  });

  it("поток продвигается (описание, список кусков): сторож ждёт 12 секунд от последнего шага", async () => {
    const onFail = vi.fn();
    attachStream(makeVideo(0), url, { onFail });
    await flush();
    await vi.advanceTimersByTimeAsync(10_000);
    instances[0].handlers.hlsManifestLoaded("hlsManifestLoaded", {});
    await vi.advanceTimersByTimeAsync(10_000);
    instances[0].handlers.hlsLevelLoaded("hlsLevelLoaded", {});
    await vi.advanceTimersByTimeAsync(11_999);
    expect(onFail).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it("медленный кусок: пока байты идут, поток не бросаем; встали на 12 секунд — отказ", async () => {
    const onFail = vi.fn();
    attachStream(makeVideo(0), url, { onFail });
    await flush();
    const frag = { stats: { loaded: 0 } };
    instances[0].handlers.hlsFragLoading("hlsFragLoading", { frag });
    for (let i = 1; i <= 5; i++) {
      await vi.advanceTimersByTimeAsync(11_000);
      frag.stats.loaded = i * 40_000;
    }
    await vi.advanceTimersByTimeAsync(11_000);
    expect(onFail).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(24_000);
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it("первый кусок берётся в самом лёгком качестве", async () => {
    attachStream(makeVideo(), url, { onFail: vi.fn() });
    await flush();
    expect((instances[0].config as { startLevel: number }).startLevel).toBe(0);
  });

  it("поток отвечает: через 12 секунд ничего не меняется", async () => {
    const onFail = vi.fn();
    const video = makeVideo(1);
    attachStream(video, url, { onFail });
    await flush();
    video.dispatchEvent(new Event("loadedmetadata"));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onFail).not.toHaveBeenCalled();
    expect(video.play).toHaveBeenCalled();
  });

  it("неустранимая ошибка потока — отказ один раз; мелкие сбои плеер переживает сам", async () => {
    const onFail = vi.fn();
    attachStream(makeVideo(1), url, { onFail });
    await flush();
    instances[0].handlers.hlsError("hlsError", { fatal: false });
    expect(onFail).not.toHaveBeenCalled();
    instances[0].handlers.hlsError("hlsError", { fatal: true });
    instances[0].handlers.hlsError("hlsError", { fatal: true });
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it("закрытие плеера отключает поток без отказа", async () => {
    const onFail = vi.fn();
    const detach = attachStream(makeVideo(0), url, { onFail });
    await flush();
    detach();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(instances[0].destroy).toHaveBeenCalled();
    expect(onFail).not.toHaveBeenCalled();
  });

  it("повторное открытие продолжает с прежнего места", async () => {
    attachStream(makeVideo(), url, { onFail: vi.fn(), startAt: 42 });
    await flush();
    expect((instances[0].config as { startPosition: number }).startPosition).toBe(42);
  });

  it("обрыв посреди просмотра сообщает позицию до сброса плеера", async () => {
    const onFail = vi.fn();
    const video = makeVideo(3);
    let time = 73;
    Object.defineProperty(video, "currentTime", { get: () => time, set: (v) => { time = v; }, configurable: true });
    attachStream(video, url, { onFail });
    await flush();
    instances[0].destroy.mockImplementation(() => { time = 0; });
    instances[0].handlers.hlsError("hlsError", { fatal: true });
    expect(onFail).toHaveBeenCalledWith(73);
  });
});
