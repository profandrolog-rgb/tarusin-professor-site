// Редактор галереи: состояние потоковых копий видео (Yandex Cloud Video).
// Все действия идут через функцию article-video-signurl и доступны только
// администратору и редактору; таблица напрямую из браузера не читается.

import { supabase } from "@/integrations/supabase/client";

export type StreamStatus = "queued" | "uploading" | "processing" | "ready" | "error";

export interface StreamInfo {
  objectKey: string;
  status: StreamStatus;
  enabled: boolean;
  /** Сколько процентов файла передано в Яндекс. */
  percent: number;
  durationSeconds: number | null;
  error: string | null;
}

/** Как часто редактор обновляет состояние, пока копия готовится. */
export const STREAM_POLL_MS = 5000;

export function isStreamPending(info: StreamInfo | undefined): boolean {
  return !!info && (info.status === "queued" || info.status === "uploading" || info.status === "processing");
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Надпись у ролика в редакторе; для ролика без копии — пусто. */
export function streamStatusLabel(info: StreamInfo | undefined): { text: string; tone: "muted" | "ok" | "error" } | null {
  if (!info) return null;
  if (info.status === "ready") {
    const duration = info.durationSeconds ? `, ${formatDuration(info.durationSeconds)}` : "";
    return { text: `Потоковая версия готова${duration}`, tone: "ok" };
  }
  if (info.status === "error") {
    return { text: `Потоковая версия не подготовлена: ${info.error || "неизвестная ошибка"}`, tone: "error" };
  }
  if (info.status === "processing") return { text: "Готовится потоковая версия: обработка в Яндексе", tone: "muted" };
  if (info.status === "uploading") return { text: `Готовится потоковая версия: передача в Яндекс ${info.percent}%`, tone: "muted" };
  return { text: "Готовится потоковая версия: в очереди", tone: "muted" };
}

async function call(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.functions.invoke("article-video-signurl", { body });
  if (error) throw new Error(error.message || "Сервер не ответил");
  if (!data?.ok) throw new Error(String(data?.error || "Сервер не ответил"));
  return data as Record<string, unknown>;
}

const yandexKeys = (keys: string[]) => [...new Set(keys.filter((k) => k.startsWith("article-videos/")))];

export async function fetchStreamStatuses(objectKeys: string[]): Promise<StreamInfo[]> {
  const keys = yandexKeys(objectKeys);
  if (!keys.length) return [];
  return ((await call({ operation: "stream_status", objectKeys: keys })).streams ?? []) as StreamInfo[];
}

/**
 * create=true — только для только что загруженного ролика: ставит его в очередь.
 * Без create обновляется лишь название уже существующей копии; старые ролики не переносятся.
 */
export async function syncStreams(
  article: { articleId?: string; ownerSlug: string },
  items: Array<{ objectKey: string; caption: string }>,
  create: boolean,
): Promise<StreamInfo[]> {
  const list = items.filter((i) => i.objectKey.startsWith("article-videos/"));
  if (!list.length) return [];
  return ((await call({ operation: "stream_enqueue", articleId: article.articleId ?? "", ownerSlug: article.ownerSlug, items: list, create })).streams ?? []) as StreamInfo[];
}

export async function setStreamEnabled(objectKey: string, enabled: boolean): Promise<StreamInfo> {
  return (await call({ operation: "stream_toggle", objectKey, enabled })).stream as StreamInfo;
}

export async function retryStream(objectKey: string): Promise<StreamInfo> {
  return (await call({ operation: "stream_retry", objectKey })).stream as StreamInfo;
}
