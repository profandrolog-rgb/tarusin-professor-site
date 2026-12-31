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
    const duration = info.durationSeconds ? ` (${formatDuration(info.durationSeconds)})` : "";
    return info.enabled
      ? { text: `Готово, показывается быстрая версия${duration}`, tone: "ok" }
      : { text: `Готово, быстрая версия выключена: играет исходный файл${duration}`, tone: "muted" };
  }
  if (info.status === "error") {
    return { text: `Ошибка, играет исходный файл: ${info.error || "причина неизвестна"}`, tone: "error" };
  }
  const sent = info.status === "uploading" ? ` (передано ${info.percent}%)` : "";
  return { text: `Обрабатывается${sent}, пока играет исходный файл`, tone: "muted" };
}

export const ARTICLE_VIDEO_AUTH_LOST_MESSAGE = "Вход на сайт потерян. Войдите заново в новой вкладке и нажмите загрузку ещё раз";

type ArticleVideoFunctionError = {
  status?: number;
  context?: Response;
};

type ArticleVideoFunctionData = {
  ok?: boolean;
  url?: string;
  objectKey?: string;
  error?: string;
  [key: string]: unknown;
};

function functionStatus(error: unknown): number | null {
  const e = error as ArticleVideoFunctionError | null;
  const status = e?.context?.status ?? e?.status;
  return typeof status === "number" ? status : null;
}

async function functionReason(error: unknown): Promise<string> {
  const response = (error as ArticleVideoFunctionError | null)?.context;
  if (!response) return "";
  try {
    const payload = await response.clone().json() as { error?: unknown; message?: unknown; msg?: unknown };
    const reason = payload?.error ?? payload?.message ?? payload?.msg;
    return typeof reason === "string" ? reason : "";
  } catch {
    return "";
  }
}

/** Единый вызов функции видео: при 401 один раз обновляет сессию и повторяет запрос. */
export async function invokeArticleVideoFunction(body: Record<string, unknown>): Promise<ArticleVideoFunctionData> {
  const request = () => supabase.functions.invoke("article-video-signurl", { body });
  let result = await request();
  if (functionStatus(result.error) === 401) {
    try {
      await supabase.auth.refreshSession();
    } catch {
      // Повтор всё равно нужен: соседняя вкладка могла уже обновить вход.
    }
    result = await request();
  }
  if (result.error) {
    const status = functionStatus(result.error);
    if (status === 401) throw new Error(ARTICLE_VIDEO_AUTH_LOST_MESSAGE);
    if (status === 403) throw new Error("Нет прав на загрузку видео");
    const reason = await functionReason(result.error);
    if (status === null || status >= 500) {
      throw new Error(`Сервер не ответил, попробуйте ещё раз${reason ? `: ${reason}` : ""}`);
    }
    throw new Error(reason || "Не удалось выполнить запрос к серверу");
  }
  return (result.data ?? {}) as ArticleVideoFunctionData;
}

async function call(body: Record<string, unknown>): Promise<ArticleVideoFunctionData> {
  const data = await invokeArticleVideoFunction(body);
  if (!data?.ok) throw new Error(String(data?.error || "Сервер не ответил"));
  return data;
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
