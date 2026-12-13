// Загрузка и воспроизведение видео статей: выбор облака, presigned-ссылки, обложки.
// Яндекс Object Storage — presigned-ссылки. Timeweb (File Browser на Honest Lacerta):
// загрузка и чтение только через серверную функцию; пароль и токен File Browser
// в браузер не попадают. Ключ Timeweb — путь относительно корня учётной записи (/v).

import { supabase } from "@/integrations/supabase/client";
import { runtimeBackendBase } from "@/lib/backendEndpoints";
import { directMediaBase } from "@/lib/cascadeRoutes";
import { uploadWithProgress } from "@/lib/research/uploadToYc";
import { uploadPoster } from "@/lib/video/posters";

const filebrowserFunctionUrl = () =>
  `${directMediaBase(runtimeBackendBase())}/functions/v1/article-video-filebrowser`;
const SUPABASE_ANON = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export type VideoCloud = "yandex" | "timeweb";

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
  {
    id: "timeweb",
    label: "Timeweb (Honest Lacerta)",
    hint: "Второе хранилище: файл передаётся через сервер сайта в папку /v.",
    ready: true,
  },
];

export interface VideoRef {
  cloud: VideoCloud;
  /** objectKey облака (Яндекс) или путь на сервере (Timeweb). */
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

  if (cloud === "timeweb") {
    const { data: sess } = await supabase.auth.getSession();
    const token = sess.session?.access_token;
    if (!token) throw new Error("Войдите как администратор, чтобы загрузить видео");
    const url = new URL(filebrowserFunctionUrl());
    url.searchParams.set("operation", "put");
    url.searchParams.set("filename", videoFileName(file.name));
    url.searchParams.set("contentType", file.type || "video/mp4");
    const result = await new Promise<{ path?: string; error?: string }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url.toString());
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      xhr.setRequestHeader("apikey", SUPABASE_ANON);
      xhr.setRequestHeader("Content-Type", file.type || "video/mp4");
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100)); };
      xhr.onload = () => {
        let parsed: { path?: string; error?: string } = {};
        try { parsed = JSON.parse(xhr.responseText); } catch { /* пусто */ }
        if (xhr.status >= 200 && xhr.status < 300 && parsed.path) resolve(parsed);
        else if (parsed.error === "timeweb_auth_failed") reject(new Error("Timeweb: сервер не принял служебную учётную запись — проверьте секрет VIDEO_UPLOADER_PASSWORD"));
        else reject(new Error(`Timeweb: загрузка не удалась (${xhr.status})`));
      };
      xhr.onerror = () => reject(new Error("Timeweb: сеть недоступна"));
      xhr.send(file);
    });
    onProgress?.(100);
    return { cloud: "timeweb", key: String(result.path) };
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

  if (ref.cloud === "timeweb") {
    const url = new URL(filebrowserFunctionUrl());
    url.searchParams.set("operation", "raw");
    url.searchParams.set("path", ref.key);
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
  if (ref.cloud === "timeweb") {
    const { data, error } = await supabase.functions.invoke(`article-video-filebrowser?operation=delete`, {
      body: { path: ref.key },
    });
    if (error && !String(error.message || "").includes("404")) throw new Error(error.message || "Не удалось удалить видео");
    if (data?.error && !String(data.error).includes("404")) throw new Error(String(data.error));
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
