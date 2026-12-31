// Источник для плеера галереи статьи: потоковая версия (Yandex Cloud Video, HLS)
// либо исходный файл. Решает сервер: поток отдаётся, только если копия готова
// и владелец включил её показ. Ключ и подписи остаются на сервере.

import { supabase } from "@/integrations/supabase/client";
import { isYandexDirectUrl, signDirectVideo, type VideoRef } from "@/lib/video/videoStorage";

export type PlaybackSource = { kind: "hls"; url: string } | { kind: "file"; url: string };

/** Адрес потока свежим считается полчаса: Яндекс требует не хранить его между просмотрами. */
export const STREAM_URL_TTL_MS = 30 * 60_000;

/** Адрес — описание потока HLS из Yandex Cloud Video. */
export function isStreamUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.endsWith(".video.cloud.yandex.net") && u.pathname.endsWith(".m3u8");
  } catch {
    return false;
  }
}

/**
 * Что играть: поток или исходный файл по прямой ссылке хранилища.
 * Сервер без операции play (до выкладки функции) отвечает ошибкой — тогда
 * берём прежнюю ссылку на файл, поведение не меняется.
 */
export async function resolvePlayback(ref: VideoRef): Promise<PlaybackSource> {
  try {
    const { data, error } = await supabase.functions.invoke("article-video-signurl", {
      body: { operation: "play", objectKey: ref.key },
    });
    const url = !error && data?.url ? String(data.url) : "";
    if (url && data.kind === "hls" && isStreamUrl(url)) return { kind: "hls", url };
    if (url && isYandexDirectUrl(url)) return { kind: "file", url };
  } catch {
    /* прежний путь ниже */
  }
  return { kind: "file", url: await signDirectVideo(ref) };
}
