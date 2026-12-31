// Подключение потока HLS к обычному <video> галереи. Плеер остаётся нашим:
// шторка, водяной знак, запрет меню и скачивания не меняются.
// Safari и iPhone играют HLS сами; остальным браузерам помогает hls.js.

import { VIDEO_STALL_MS } from "@/lib/video/stallFallback";

export interface AttachStreamOptions {
  /** Продолжить с этой секунды (после закрытия и повторного открытия плеера). */
  startAt?: number;
  /** Поток не продвигался stallMs или оборвался; position — секунда, на которой он остановился. */
  onFail: (position: number) => void;
  stallMs?: number;
  /** Сколько ждать сам модуль потока (он грузится с сайта вместе с фото страницы). */
  moduleMs?: number;
}

/** Модуль потока весит ~170 КБ и на медленной связи делит канал с фото страницы — ждём его дольше. */
export const STREAM_MODULE_MS = 30_000;

type HlsLike = {
  loadSource: (url: string) => void;
  attachMedia: (video: HTMLVideoElement) => void;
  on: (event: string, handler: (event: string, data: { fatal?: boolean; frag?: { stats?: { loaded?: number } } }) => void) => void;
  destroy: () => void;
};
type HlsCtor = { new (config?: Record<string, unknown>): HlsLike; isSupported: () => boolean; Events: Record<string, string> };

/** Браузер играет HLS без библиотеки (Safari, iPhone). */
export function playsHlsNatively(video: Pick<HTMLVideoElement, "canPlayType">): boolean {
  return !!video.canPlayType("application/vnd.apple.mpegurl") && typeof (window as { MediaSource?: unknown }).MediaSource === "undefined";
}

// Модуль hls.js грузится один раз на страницу; неудачную попытку можно повторить.
let hlsModule: Promise<HlsCtor> | null = null;
function loadHls(): Promise<HlsCtor> {
  if (!hlsModule) {
    hlsModule = import("hls.js")
      .then((module) => ((module as { default?: unknown }).default ?? module) as HlsCtor)
      .catch((error) => { hlsModule = null; throw error; });
  }
  return hlsModule;
}

/**
 * Заранее грузит модуль потока, чтобы нажатие на ролик не ждало его.
 * Вызывать только после шторки и только когда в галерее есть потоковая версия.
 */
export function preloadStreamPlayer(): void {
  if (typeof document === "undefined" || playsHlsNatively(document.createElement("video"))) return;
  void loadHls().catch(() => { /* повторим при открытии ролика */ });
}

// Признаки продвижения запуска: описание потока, список кусков, сами куски.
const PROGRESS_EVENTS = ["MANIFEST_LOADED", "MANIFEST_PARSED", "LEVEL_LOADED", "FRAG_LOADED", "BUFFER_APPENDED"];

/**
 * Подключает поток и запускает воспроизведение. Возвращает функцию отключения;
 * после неё элемент свободен для обычной ссылки на файл.
 */
export function attachStream(video: HTMLVideoElement, url: string, options: AttachStreamOptions): () => void {
  let done = false;
  let hls: HlsLike | null = null;
  let native = false;
  const startAt = options.startAt && options.startAt > 0 ? options.startAt : 0;
  const stallMs = options.stallMs ?? VIDEO_STALL_MS;
  let watchdog = 0;
  let loadingFrag: { stats?: { loaded?: number } } | null = null;
  let seenBytes = 0;
  const loadedBytes = () => loadingFrag?.stats?.loaded ?? 0;
  // Сторож запуска: бросает поток, только если stallMs подряд нет продвижения
  // (ни нового шага, ни новых байт текущего куска). После первых сведений о видео не нужен.
  const arm = (ms: number) => {
    window.clearTimeout(watchdog);
    seenBytes = loadedBytes();
    watchdog = window.setTimeout(() => {
      if (done || video.readyState !== 0) return;
      if (loadedBytes() !== seenBytes) arm(stallMs);
      else fail();
    }, ms);
  };
  const progress = () => { if (!done && video.readyState === 0) arm(stallMs); };

  const release = () => {
    if (done) return;
    done = true;
    window.clearTimeout(watchdog);
    video.removeEventListener("loadedmetadata", onMetadata);
    video.removeEventListener("error", onNativeError);
    video.removeEventListener("progress", progress);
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
  video.addEventListener("loadedmetadata", onMetadata);

  if (playsHlsNatively(video)) {
    native = true;
    video.addEventListener("error", onNativeError);
    video.addEventListener("progress", progress);
    arm(stallMs);
    video.src = url;
    video.load();
    return release;
  }

  arm(options.moduleMs ?? STREAM_MODULE_MS);
  void loadHls().then((Hls) => {
    if (done) return;
    if (!Hls.isSupported()) return fail();
    // startLevel 0: первый кусок — самое лёгкое качество (без пробной загрузки), дальше плеер повышает сам.
    hls = new Hls({ startPosition: startAt || -1, maxBufferLength: 30, startLevel: 0 });
    hls.on(Hls.Events.ERROR, (_event, data) => { if (data?.fatal) fail(); });
    for (const name of PROGRESS_EVENTS) {
      if (Hls.Events[name]) hls.on(Hls.Events[name], progress);
    }
    if (Hls.Events.FRAG_LOADING) {
      hls.on(Hls.Events.FRAG_LOADING, (_event, data) => { loadingFrag = data?.frag ?? null; progress(); });
    }
    progress();
    hls.loadSource(url);
    hls.attachMedia(video);
  }).catch(fail);

  return release;
}
