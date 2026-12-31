import { proxyPublicStorageUrl } from "./installStoragePublicUrlProxy";
// Трансформация публичных URL Supabase Storage в сжатые превью.
// /storage/v1/object/public/... -> /storage/v1/render/image/public/...?width=&quality=
// Экономит 4-5x трафика на карточках (367 КБ -> 78 КБ на типичном фото).
const OBJECT_MARK = "/storage/v1/object/public/";
const RENDER_MARK = "/storage/v1/render/image/public/";

const PROTECTED_GALLERY_RE = /-(?:ultrasound|infographic)-/i;
const DEFAULT_GALLERY_RE = /-default-/i;

/** Возвращает сжатый вариант; если URL не из Storage — отдаёт исходный без изменений. */
export function storageThumb(
  url: string | null | undefined,
  width = 640,
  quality = 70,
): string {
  if (!url) return "";
  if (!url.includes(OBJECT_MARK)) return url;
  // SVG и GIF трансформатор не обрабатывает — оставляем как есть.
  if (/\.(svg|gif)(\?|$)/i.test(url)) return url;
  const base = url.split("?")[0].replace(OBJECT_MARK, RENDER_MARK);
  return `${base}?width=${width}&quality=${quality}`;
}

/**
 * Превью для ячейки галереи. Пропорции не меняются: трансформируются только
 * ширина и качество, поэтому AnnotationOverlay сохраняет координаты оригинала.
 * thumbnail=true — маленькая иконка редактора/копирования; для неё УЗИ и
 * инфографику тоже можно слегка сжать, не затрагивая публичный оригинал.
 */
export function galleryPreviewUrl(
  url: string | null | undefined,
  filename: string,
  displayWidth: number,
  thumbnail = false,
): string {
  if (!url) return "";
  // SVG и GIF не отдаём трансформатору.
  if (/\.(svg|gif)(\?|$)/i.test(url)) return url;
  const protectedImage = PROTECTED_GALLERY_RE.test(filename);
  // На публичной странице снимки УЗИ и схемы показываем оригиналом.
  if (protectedImage && !thumbnail) return url;
  const quality = thumbnail
    ? protectedImage ? 80 : 70
    : DEFAULT_GALLERY_RE.test(filename) ? 90 : 85;
  return proxyPublicStorageUrl(storageThumb(url, displayWidth, quality));
}

/** Исходный (несжатый) URL — для fallback в onError. */
export function storageOriginal(url: string | null | undefined): string {
  if (!url) return "";
  return url.split("?")[0].replace(RENDER_MARK, OBJECT_MARK);
}
