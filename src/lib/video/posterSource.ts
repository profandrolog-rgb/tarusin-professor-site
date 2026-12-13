// Запасной адрес видео для окна выбора обложки.
// Плеер окна берёт видео по одному прямому адресу; если это прямой адрес api3,
// вторым по очереди идёт тот же путь через api2 (как в остальной цепочке видео).
import { API2, API3 } from "@/lib/cascadeRoutes";

/** Сколько ждать первый кадр, прежде чем перейти к следующему адресу. */
export const POSTER_STALL_MS = 12_000;

/** Адреса по очереди: исходный и, для прямого api3, тот же путь через api2. */
export function posterSourceCandidates(url: string): string[] {
  if (!url) return [];
  return url.startsWith(`${API3}/`) ? [url, `${API2}${url.slice(API3.length)}`] : [url];
}
