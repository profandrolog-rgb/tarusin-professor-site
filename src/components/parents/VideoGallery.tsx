import { useEffect, useMemo, useRef, useState } from "react";
import { Film, Play, X } from "lucide-react";
import ClinicalCurtain, { getClinicalAcknowledgedCookie } from "@/components/gallery/ClinicalCurtain";
import { useOptionalAuth } from "@/hooks/useAuth";
import {
  VIDEO_RATIO_META,
  type VideoGalleryEntry,
  type VideoGalleryOptions,
} from "@/lib/markdown/videoGalleryMarkers";
import {
  DIRECT_VIDEO_TTL_MS,
  isDirectVideoUrl,
  isYandexDirectUrl,
  resolveVideoSrc,
  signDirectVideo,
  type VideoRef,
} from "@/lib/video/videoStorage";
import { stalledVideoFallback, VIDEO_STALL_MS } from "@/lib/video/stallFallback";
import { attachStream, preloadStreamPlayer } from "@/lib/video/hlsPlayer";
import { resolvePlayback, STREAM_URL_TTL_MS, type PlaybackSource } from "@/lib/video/streamSource";

interface Props {
  caption: string;
  entries: VideoGalleryEntry[];
  options: VideoGalleryOptions;
}

/** Режим просмотра: всплывающий контейнер или плеер поверх всей страницы. */
type Player = { index: number; autoCloseOnEnd: boolean };

const videoCaptionStyle: React.CSSProperties = {
  fontSize: "clamp(10px, 2.6vw, 13px)",
  lineHeight: 1.25,
  color: "#666",
  fontStyle: "italic",
  textAlign: "center",
  marginTop: 6,
  marginBottom: 2,
  paddingInline: 2,
  overflowWrap: "anywhere",
  hyphens: "auto",
};

const watermarkStyle: React.CSSProperties = {
  position: "absolute",
  right: 12,
  bottom: 12,
  fontSize: 13,
  fontWeight: 600,
  color: "rgba(255, 255, 255, 0.7)",
  textShadow: "0 1px 3px rgba(0,0,0,0.5)",
  pointerEvents: "none",
  userSelect: "none",
  letterSpacing: 0.2,
};

const playerWatermarkStyle: React.CSSProperties = {
  ...watermarkStyle,
  top: 64,
  bottom: "auto",
  zIndex: 1,
};

const noContextMenu = (e: React.MouseEvent) => e.preventDefault();
const noDragStart = (e: React.DragEvent) => e.preventDefault();

/** Плитка видео: обложка, кнопка запуска, подпись; просмотр — по режиму галереи. */
const VideoGallery = ({ caption, entries, options }: Props) => {
  const [player, setPlayer] = useState<Player | null>(null);
  const [src, setSrc] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>("");

  const meta = VIDEO_RATIO_META[options.ratio] ?? VIDEO_RATIO_META["16:9"];

  // Шторка снята, если галерея открытая либо предупреждение уже принято.
  // Админ и редактор работают с галереями по существу — шторка их не блокирует.
  const auth = useOptionalAuth();
  const isStaff = !!(auth?.isAdmin || auth?.isEditor);
  const [unlocked, setUnlocked] = useState(!options.restricted);
  useEffect(() => {
    setUnlocked(!options.restricted || isStaff || getClinicalAcknowledgedCookie());
  }, [options.restricted, isStaff]);
  const locked = options.restricted && !unlocked;
  const [preloaded, setPreloaded] = useState<Record<string, string>>({});
  const videoElements = useRef(new Map<number, HTMLVideoElement>());
  const mediaKey = (entry: VideoGalleryEntry) => `${entry.cloud}:${entry.key}`;
  const preloadedRef = useRef(preloaded);
  preloadedRef.current = preloaded;
  const signedAt = useRef(new Map<string, number>());
  const pendingResume = useRef(new Map<number, { time: number; play: boolean }>());

  // Потоковые версии (Yandex Cloud Video): адрес потока по ролику; отказавший
  // поток до перезагрузки страницы больше не пробуем — ролик идёт исходным файлом.
  const [streams, setStreams] = useState<Record<string, string>>({});
  const streamsRef = useRef(streams);
  streamsRef.current = streams;
  const streamAt = useRef(new Map<string, number>());
  const streamFailed = useRef(new Set<string>());
  const streamPosition = useRef(new Map<string, number>());

  // Исходный файл. Яндекс Облако — сначала прямая ссылка на хранилище
  // (без api3 и функции Supabase); не вышло — прежний путь через сайт.
  const fileSource = async (entry: VideoGalleryEntry): Promise<string> => {
    if (isDirectVideoUrl(entry.key)) return entry.key;
    const ref = { cloud: entry.cloud, key: entry.key } as VideoRef;
    if (entry.cloud === "yandex") {
      try {
        const url = await signDirectVideo(ref);
        signedAt.current.set(mediaKey(entry), Date.now());
        return url;
      } catch {
        /* запасной путь ниже */
      }
    }
    return resolveVideoSrc(ref);
  };

  // Источник видео: потоковая версия, если она готова и включена, иначе исходный файл.
  const firstSource = async (entry: VideoGalleryEntry): Promise<PlaybackSource> => {
    if (isDirectVideoUrl(entry.key)) return { kind: "file", url: entry.key };
    if (entry.cloud === "yandex" && !streamFailed.current.has(mediaKey(entry))) {
      try {
        const source = await resolvePlayback({ cloud: entry.cloud, key: entry.key } as VideoRef);
        if (source.kind === "file") signedAt.current.set(mediaKey(entry), Date.now());
        return source;
      } catch {
        /* запасной путь ниже */
      }
    }
    return { kind: "file", url: await fileSource(entry) };
  };

  const applySource = (entry: VideoGalleryEntry, source: PlaybackSource) => {
    const key = mediaKey(entry);
    if (source.kind === "hls") {
      streamAt.current.set(key, Date.now());
      setStreams((previous) => ({ ...previous, [key]: source.url }));
    } else {
      setPreloaded((previous) => ({ ...previous, [key]: source.url }));
    }
  };

  // В галерее есть потоковая версия: модуль потока грузим заранее, но только после шторки
  // (адрес потока появляется лишь после неё), чтобы нажатие на ролик его не ждало.
  const hasStream = Object.keys(streams).length > 0;
  useEffect(() => {
    if (!locked && hasStream) preloadStreamPlayer();
  }, [locked, hasStream]);

  // Поток не продвигался 12 с или оборвался: тот же ролик исходным файлом с того же места.
  const failStream = async (index: number, entry: VideoGalleryEntry, position?: number) => {
    const key = mediaKey(entry);
    streamFailed.current.add(key);
    const video = videoElements.current.get(index);
    pendingResume.current.set(index, { time: position ?? video?.currentTime ?? 0, play: true });
    setStreams((previous) => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
    const url = await fileSource(entry).catch(() => null);
    if (url) setPreloaded((previous) => ({ ...previous, [key]: url }));
    else setError("Не удалось получить ссылку на видео");
  };

  // Прямая ссылка не ответила или истекла: новая подпись (если старая истекает)
  // либо прежний путь через сайт; позиция и воспроизведение сохраняются.
  // Адреса api3/api2 переключает общий обработчик installMediaFallback.
  const switchSource = async (index: number, entry: VideoGalleryEntry) => {
    const key = mediaKey(entry);
    const current = preloadedRef.current[key];
    if (!current || !isYandexDirectUrl(current)) return;
    const ref = { cloud: entry.cloud, key: entry.key } as VideoRef;
    let next: string | null = null;
    const age = Date.now() - (signedAt.current.get(key) ?? 0);
    if (age > DIRECT_VIDEO_TTL_MS - 5 * 60_000) {
      next = await signDirectVideo(ref).then((url) => {
        signedAt.current.set(key, Date.now());
        return url;
      }).catch(() => null);
    }
    if (!next) next = await resolveVideoSrc(ref).catch(() => null);
    if (!next) return;
    const video = videoElements.current.get(index);
    if (video) pendingResume.current.set(index, { time: video.currentTime || 0, play: !video.paused });
    setPreloaded((previous) => (previous[key] === current ? { ...previous, [key]: next as string } : previous));
  };

  // Подготовка начинается с открытия страницы, но не обходит медицинскую шторку.
  useEffect(() => {
    if (locked) return;
    let alive = true;
    for (const entry of entries) {
      const key = mediaKey(entry);
      void firstSource(entry).then((source) => {
        if (alive) applySource(entry, source);
      }).catch(() => { /* Ошибка показывается при выборе этого видео. */ });
    }
    return () => { alive = false; };
  }, [entries, locked]);

  // Зависшая загрузка: за 12 с нет даже сведений о видео — тот же путь через следующий адрес (строго вперёд).
  const stallDeadlines = useRef(new Map<string, number>());
  useEffect(() => {
    if (locked) return;
    const timers: number[] = [];
    entries.forEach((entry, index) => {
      const key = mediaKey(entry);
      const url = preloaded[key];
      if (!url) return;
      const mark = `${index}:${url}`;
      if (!stallDeadlines.current.has(mark)) stallDeadlines.current.set(mark, Date.now() + VIDEO_STALL_MS);
      const wait = Math.max(0, (stallDeadlines.current.get(mark) as number) - Date.now());
      timers.push(window.setTimeout(() => {
        const video = videoElements.current.get(index);
        if (isYandexDirectUrl(url)) {
          if (video && video.readyState === 0 && !video.error && video.src === url) void switchSource(index, entry);
          return;
        }
        const next = stalledVideoFallback(video, url);
        if (next) setPreloaded((previous) => (previous[key] === url ? { ...previous, [key]: next } : previous));
      }, wait));
    });
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [entries, preloaded, locked]);

  // Используем тот же плеер и уже загруженный буфер, а не создаём новый при клике.
  useEffect(() => {
    for (const [index, video] of videoElements.current) {
      if (!locked && player?.index === index) {
        void video.play().catch(() => { /* Доступна обычная кнопка воспроизведения. */ });
      } else {
        video.pause();
      }
    }
  }, [player, preloaded, locked]);


  useEffect(() => {
    if (locked && player) setPlayer(null);
  }, [locked, player]);

  // Esc закрывает плеер в обоих режимах.
  useEffect(() => {
    if (!player) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPlayer(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [player]);

  // Ссылку на видео берём только при открытии: подписанные адреса короткоживущие.
  useEffect(() => {
    if (!player) {
      setSrc("");
      setError("");
      return;
    }
    const entry = entries[player.index];
    if (!entry) return;
    let alive = true;
    setError("");
    setSrc("");
    // Поток уже подготовлен и адрес свежий: плеер подключается без нового запроса.
    const streamKey = mediaKey(entry);
    if (streamsRef.current[streamKey] && Date.now() - (streamAt.current.get(streamKey) ?? 0) < STREAM_URL_TTL_MS) {
      setLoading(false);
      return;
    }
    setLoading(true);
    firstSource(entry)
      .then((source) => {
        if (!alive) return;
        if (source.kind === "hls") applySource(entry, source);
        else setSrc(source.url);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : "Не удалось получить ссылку на видео");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [player, entries]);

  // Потоковая версия подключается только к открытому ролику и только после шторки.
  const openEntry = player ? entries[player.index] : undefined;
  const openKey = openEntry ? mediaKey(openEntry) : "";
  const openStream = !locked && openKey && !preloaded[openKey] ? streams[openKey] : undefined;
  useEffect(() => {
    if (!player || !openEntry || !openStream) return;
    const index = player.index;
    const video = videoElements.current.get(index);
    if (!video) return;
    const detach = attachStream(video, openStream, {
      startAt: streamPosition.current.get(openKey),
      onFail: (position) => void failStream(index, openEntry, position),
    });
    return () => {
      streamPosition.current.set(openKey, video.ended ? 0 : video.currentTime || 0);
      detach();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player?.index, openKey, openStream]);

  const gridStyle = useMemo(
    () => ({ ["--cols" as string]: String(meta.cols) } as React.CSSProperties),
    [meta.cols],
  );

  if (!entries.length) return null;

  const closePlayer = () => setPlayer(null);
  const current = player ? entries[player.index] : null;

  return (
    <figure className="my-8 not-prose select-none max-w-full" style={{ userSelect: "none" }}>
      {caption && (
        <h4 className="text-base md:text-lg font-semibold mb-3" style={{ color: "#1B4F8A" }}>
          {caption}
        </h4>
      )}

      <div className={locked ? "relative min-h-[280px]" : "relative"}>
        <div
          className={locked ? "pointer-events-none select-none" : "transition-[filter] duration-500"}
          style={locked ? { filter: "blur(26px) saturate(0.85)", transform: "scale(1.02)" } : undefined}
          aria-hidden={locked}
        >
          <div className="flex flex-wrap justify-center gap-3" style={gridStyle}>
            {entries.map((entry, i) => (
              <div
                key={`${entry.key}-${i}`}
                className="basis-[calc((100%-(var(--cols)-1)*0.75rem)/var(--cols))] max-w-[calc((100%-(var(--cols)-1)*0.75rem)/var(--cols))]"
                style={{ maxWidth: `min(100%, ${meta.maxTile}px)` }}
              >
                <button
                  type="button"
                  onClick={() => setPlayer({ index: i, autoCloseOnEnd: options.mode === "overlay" })}
                  className="relative block w-full overflow-hidden rounded-lg border border-border hover:opacity-95 transition bg-muted"
                  style={{ aspectRatio: meta.css }}
                  aria-label={`Открыть видео ${i + 1}`}
                >
                  {entry.poster ? (
                    <img
                      src={entry.poster}
                      alt={entry.caption || caption || `Видео ${i + 1}`}
                      loading={locked ? "lazy" : "eager"}
                      className="w-full h-full object-cover"
                      draggable={false}
                      onDragStart={noDragStart}
                      onContextMenu={noContextMenu}
                    />
                  ) : (
                    <span className="absolute inset-0 flex items-center justify-center text-muted-foreground">
                      <Film className="w-8 h-8" />
                    </span>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center">
                    <span className="flex items-center justify-center w-14 h-14 rounded-full bg-black/55 border border-white/40">
                      <Play className="w-6 h-6 text-white translate-x-[1px]" />
                    </span>
                  </span>
                  <span style={watermarkStyle}>tarusin.pro</span>
                </button>
                {entry.caption && <figcaption style={videoCaptionStyle}>{entry.caption}</figcaption>}
              </div>
            ))}
          </div>
        </div>
        {locked && <ClinicalCurtain onConfirm={() => setUnlocked(true)} />}
      </div>

      {!locked && (
        <div
          className={
            !player ? "hidden" : options.mode === "overlay"
              ? "fixed inset-0 z-[100] bg-black flex items-center justify-center select-none"
              : "fixed inset-0 z-[100] bg-black/90 flex items-center justify-center p-4 select-none"
          }
          style={{ userSelect: "none" }}
          onClick={closePlayer}
          onContextMenu={noContextMenu}
        >
          <button
            type="button"
            className="absolute top-4 right-4 text-white p-2 hover:bg-white/10 rounded-full z-10"
            onClick={(e) => {
              e.stopPropagation();
              closePlayer();
            }}
            aria-label="Закрыть"
          >
            <X className="w-7 h-7" />
          </button>

          <div
            className={
              options.mode === "overlay"
                ? "relative w-full h-full flex items-center justify-center"
                : "relative w-full max-w-4xl flex items-center justify-center"
            }
            onClick={(e) => e.stopPropagation()}
          >
            {loading && (
              <span className="absolute inset-0 flex items-center justify-center text-white/80 text-sm">
                Загружаем видео…
              </span>
            )}
            {error && (
              <span className="absolute inset-0 flex items-center justify-center text-white/90 text-sm px-6 text-center">
                {error}
              </span>
            )}
            {entries.map((entry, index) => (
              <div
                key={`${mediaKey(entry)}:${index}`}
                style={{ display: player?.index === index ? "flex" : "none" }}
                className={
                  options.mode === "overlay"
                    ? "relative flex max-w-full max-h-full items-center justify-center"
                    : "relative flex w-full items-center justify-center"
                }
              >
                <video
                ref={(video) => {
                  if (video) videoElements.current.set(index, video);
                  else videoElements.current.delete(index);
                }}
                src={preloaded[mediaKey(entry)] || (player?.index === index && !streams[mediaKey(entry)] ? src : undefined) || undefined}
                hidden={player?.index !== index}
                // Целиком заранее грузится только открытый ролик: параллельная
                // предзагрузка всех роликов забивала соединения (замер 13.12).
                preload={player?.index === index ? "auto" : "metadata"}
                poster={entry.poster || undefined}
                controls
                playsInline
                controlsList="nodownload"
                disablePictureInPicture
                className={
                  options.mode === "overlay"
                    ? "max-w-full max-h-full w-auto h-auto object-contain"
                    : "w-full max-h-[80vh] bg-black rounded-lg"
                }
                onContextMenu={noContextMenu}
                onError={() => void switchSource(index, entry)}
                onLoadedMetadata={(e) => {
                  const resume = pendingResume.current.get(index);
                  if (!resume) return;
                  pendingResume.current.delete(index);
                  const video = e.currentTarget;
                  if (resume.time > 0) video.currentTime = resume.time;
                  if (resume.play && player?.index === index) void video.play().catch(() => {});
                }}
                onEnded={() => {
                  if (player?.index === index && player.autoCloseOnEnd) closePlayer();
                }}
                />
                {player?.index === index && (
                  <span
                    data-testid="video-player-watermark"
                    aria-hidden="true"
                    style={playerWatermarkStyle}
                  >
                    tarusin.pro
                  </span>
                )}
              </div>
            ))}
          </div>

          {(current?.caption || caption) && (
            <div
              className="absolute bottom-0 left-0 right-0 px-6 py-4 text-center pointer-events-none"
              style={{
                background: "linear-gradient(to top, rgba(0,0,0,0.85), rgba(0,0,0,0))",
                color: "#fff",
                fontSize: 14,
              }}
            >
              {current?.caption || caption}
            </div>
          )}
        </div>
      )}
    </figure>
  );
};

export default VideoGallery;
