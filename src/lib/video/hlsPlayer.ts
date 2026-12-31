// Подключение потока HLS к обычному <video> галереи. Плеер остаётся нашим:
// шторка, водяной знак, запрет меню и скачивания не меняются.
// Safari и iPhone играют HLS сами; остальным браузерам помогает hls.js.

import { VIDEO_STALL_MS } from "@/lib/video/stallFallback";

export interface AttachStreamOptions {
  /** Продолжить с этой секунды (после закрытия и повторного открытия плеера). */
  startAt?: number;
  /** Поток не запустился за stallMs или оборвался; position — секунда, на которой он остановился. */
  onFail: (position: number) => void;
  stallMs?: number;
}

type HlsLike = {
  loadSource: (url: string) => void;
  attachMedia: (video: HTMLVideoElement) => void;
  on: (event: string, handler: (event: string, data: { fatal?: boolean }) => void) => void;
  destroy: () => void;
};
type HlsCtor = { new (config?: Record<string, unknown>): HlsLike; isSupported: () => boolean; Events: Record<string, string> };

/** Браузер играет HLS без библиотеки (Safari, iPhone). */
export function playsHlsNatively(video: Pick<HTMLVideoElement, "canPlayType">): boolean {
  return !!video.canPlayType("application/vnd.apple.mpegurl") && typeof (window as { MediaSource?: unknown }).MediaSource === "undefined";
}

/**
 * Подключает поток и запускает воспроизведение. Возвращает функцию отключения;
 * после неё элемент свободен для обычной ссылки на файл.
 */
export function attachStream(video: HTMLVideoElement, url: string, options: AttachStreamOptions): () => void {
  let done = false;
  let hls: HlsLike | null = null;
  let native = false;
  const startAt = options.startAt && options.startAt > 0 ? options.startAt : 0;

  const release = () => {
    if (done) return;
    done = true;
    window.clearTimeout(watchdog);
    video.removeEventListener("loadedmetadata", onMetadata);
    video.removeEventListener("error", onNativeError);
    try { hls?.destroy(); } catch { /* уже отключён */ }
    hls = null;
    if (native) {
      video.removeAttribute("src");
      video.load();
    }
  };
  const fail = () => {
    if (done) return;
    // Позицию читаем до отключения: оно сбрасывает плеер в начало.
    const position = video.currentTime || startAt;
    release();
    options.onFail(position);
  };
  const onMetadata = () => {
    window.clearTimeout(watchdog);
    if (native && startAt) video.currentTime = startAt;
    void video.play().catch(() => { /* останется обычная кнопка воспроизведения */ });
  };
  const onNativeError = () => { if (native) fail(); };
  const watchdog = window.setTimeout(() => {
    if (video.readyState === 0) fail();
  }, options.stallMs ?? VIDEO_STALL_MS);
  video.addEventListener("loadedmetadata", onMetadata);

  if (playsHlsNatively(video)) {
    native = true;
    video.addEventListener("error", onNativeError);
    video.src = url;
    video.load();
    return release;
  }

  void import("hls.js").then((module) => {
    if (done) return;
    const Hls = ((module as { default?: unknown }).default ?? module) as HlsCtor;
    if (!Hls.isSupported()) return fail();
    hls = new Hls({ startPosition: startAt || -1, maxBufferLength: 30 });
    hls.on(Hls.Events.ERROR, (_event, data) => { if (data?.fatal) fail(); });
    hls.loadSource(url);
    hls.attachMedia(video);
  }).catch(fail);

  return release;
}
