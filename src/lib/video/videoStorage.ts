// Загрузка и воспроизведение видео статей: выбор облака, presigned-ссылки, обложки.
// Яндекс Object Storage — presigned-ссылки.

import { supabase } from "@/integrations/supabase/client";
import { runtimeBackendBase } from "@/lib/backendEndpoints";
import { directMediaBase } from "@/lib/cascadeRoutes";
import { uploadWithProgress } from "@/lib/research/uploadToYc";
import { uploadPoster } from "@/lib/video/posters";

export type VideoCloud = "yandex";

export interface VideoCloudOption {
  id: VideoCloud;
  label: string;
  hint: string;
  /** false — облако видно в интерфейсе, но загрузка в него запрещена. */
  ready: boolean;
}

export const VIDEO_CLOUDS: VideoCloudOption[] = [
  {
    id: "yandex",
    label: "Яндекс Облако",
    hint: "Основное хранилище: постоянный адрес видео, ограничения просмотра сохраняются.",
    ready: true,
  },
];

export interface VideoRef {
  cloud: VideoCloud;
  /** objectKey облака (Яндекс). */
  key: string;
}

const VIDEO_EXT_RE = /\.(mp4|m4v|mov|webm|ogv|ogg)$/i;

/** Файл подходит для встраивания в страницу (HTML5 <video>). */
export function isPlayableVideo(file: File): boolean {
  return file.type.startsWith("video/") || VIDEO_EXT_RE.test(file.name);
}

export function videoFileName(name: string): string {
  return name.replace(/[^\w.\-]+/g, "_").slice(0, 200) || "video.mp4";
}

/** Загружает видео в выбранное облако и возвращает ссылку на объект. */
export async function uploadArticleVideo(params: {
  file: File;
  cloud: VideoCloud;
  onProgress?: (pct: number) => void;
}): Promise<VideoRef> {
  const { file, cloud, onProgress } = params;
  const option = VIDEO_CLOUDS.find((c) => c.id === cloud);
  if (!option) throw new Error("Неизвестное облако");
  if (!option.ready) throw new Error(`${option.label}: ${option.hint}`);

  if (cloud === "yandex") {
    const { data, error } = await supabase.functions.invoke("article-video-signurl", {
      body: { operation: "put", filename: videoFileName(file.name) },
    });
    if (error) throw new Error(error.message || "Не удалось получить ссылку на загрузку");
    if (!data?.url) throw new Error(data?.error || "Сервер не вернул ссылку на загрузку");
    await uploadWithProgress(data.url, file, onProgress);
    return { cloud: "yandex", key: String(data.objectKey) };
  }

  throw new Error(`${option.label}: ${option.hint}`);
}

/** Срок жизни прямой ссылки на файл в хранилище Яндекса (сервер подписывает на 3600 с). */
export const DIRECT_VIDEO_TTL_MS = 3600_000;

/** Адрес — прямая подписанная ссылка на хранилище Яндекса. */
export function isYandexDirectUrl(url: string): boolean {
  try {
    return new URL(url).hostname === "storage.yandexcloud.net";
  } catch {
    return false;
  }
}

/**
 * Прямая временная ссылка на видео в хранилище Яндекса (storage.yandexcloud.net).
 * Ролик идёт в браузер напрямую, без api3 и функции Supabase: так быстрее и
 * устойчивее (замер 13.12: 40 МБ за 1,1 с против тайм-аутов на api3).
 * Ссылка живёт час; при её истечении плеер берёт новую.
 */
export async function signDirectVideo(ref: VideoRef): Promise<string> {
  if (ref.cloud !== "yandex") throw new Error("Прямая ссылка есть только у видео в Яндекс Облаке");
  const { data, error } = await supabase.functions.invoke("article-video-signurl", {
    body: { operation: "get", objectKey: ref.key },
  });
  if (error) throw new Error(error.message || "Не удалось получить ссылку на видео");
  if (!data?.url || !isYandexDirectUrl(String(data.url))) throw new Error(data?.error || "Сервер не вернул ссылку на видео");
  return String(data.url);
}

/** Постоянный URL плеера; подпись Яндекса остаётся на сервере. */
export async function resolveVideoSrc(ref: VideoRef): Promise<string> {
  if (ref.cloud === "yandex") {
    const url = new URL(`${directMediaBase(runtimeBackendBase())}/functions/v1/article-video-signurl`);
    url.searchParams.set("operation", "stream");
    url.searchParams.set("objectKey", ref.key);
    return url.toString();
  }

  throw new Error("Неизвестное облако");
}

/** Удаляет видео из облака (кнопка в редакторе галереи). */
export async function deleteArticleVideo(ref: VideoRef): Promise<void> {
  if (ref.cloud === "yandex") {
    const { data, error } = await supabase.functions.invoke("article-video-signurl", {
      body: { operation: "delete", objectKey: ref.key },
    });
    if (error) throw new Error(error.message || "Не удалось удалить видео");
    if (!data?.url) throw new Error(data?.error || "Сервер не вернул ссылку на удаление");
    const res = await fetch(data.url, { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw new Error(`delete failed: ${res.status}`);
    return;
  }
  throw new Error("Удаление из этого облака пока недоступно");
}

/** Загружает обложку в публичный бакет и возвращает её адрес. */
export async function uploadVideoPoster(file: File, slug: string): Promise<string> {
  return uploadPoster(file, slug);
}

/** Полные https-ссылки (обложки, чужие хосты) можно показывать без подписи. */
export function isDirectVideoUrl(value: string): boolean {
  return /^https?:\/\//i.test(value || "");
}
