// Зависшая загрузка видео в статье.
// Обычный переход на запасной адрес срабатывает только после ошибки браузера,
// а при молчащем соединении ошибка приходит через ~30 с. Здесь — тот же переход
// раньше: если за VIDEO_STALL_MS плеер не получил даже сведений о видео.
import { mediaFallbackUrl } from "@/lib/cascadeRoutes";

/** Сколько ждать первые сведения о видео, прежде чем перейти к следующему адресу. */
export const VIDEO_STALL_MS = 12_000;

type VideoLike = Pick<HTMLVideoElement, "readyState" | "error" | "src">;

/**
 * Следующий адрес для зависшего плеера или null, если менять ничего не нужно:
 * видео уже отвечает, плеер сам сообщил об ошибке (ею занимается общий обработчик),
 * адрес в плеере уже другой либо цепочка адресов исчерпана. Цепочка идёт строго вперёд.
 */
export function stalledVideoFallback(video: VideoLike | undefined, url: string, hostname?: string): string | null {
  if (!video || !url) return null;
  if (video.readyState > 0 || video.error) return null;
  if (video.src !== url) return null;
  return hostname === undefined ? mediaFallbackUrl(url) : mediaFallbackUrl(url, hostname);
}
