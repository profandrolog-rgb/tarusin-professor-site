// Единый набор типов изображений галереи (пропорции + автокадрирование).
// Используется как в статьях (PlaceholderGallery на публичной странице),
// так и в научных обзорах (GalleryEditorDialog в редакторе).

export type GalleryKind =
  | "normal"           // legacy для обзоров — трактуем как default 4:3
  | "surgery"          // 4:3, центр
  | "ultrasound"       // 1:1, центр
  | "patient"          // 3:4, от верха
  | "patient-full"     // 9:16, центр (рост)
  | "urology"          // 3:4, центр
  | "urology-closeup"  // 1:1, центр
  | "infographic"      // без обрезки
  | "anatomy"          // 4:3, центр
  | "default";         // 4:3, центр

export interface KindRule {
  ratio: number | null; // width / height; null = без обрезки
  crop: "center" | "top";
  maxW: number;
  label: string;
}

export const GALLERY_KINDS: Record<GalleryKind, KindRule> = {
  normal:            { ratio: 4 / 3,  crop: "center", maxW: 1600, label: "Обычное (4:3)" },
  surgery:           { ratio: 4 / 3,  crop: "center", maxW: 1600, label: "Операция (4:3)" },
  anatomy:           { ratio: 4 / 3,  crop: "center", maxW: 1600, label: "Анатомия (4:3)" },
  ultrasound:        { ratio: 1,      crop: "center", maxW: 1200, label: "УЗИ (1:1)" },
  patient:           { ratio: 3 / 4,  crop: "top",    maxW: 1000, label: "Пациент (3:4, от верха)" },
  "patient-full":    { ratio: 9 / 16, crop: "center", maxW: 800,  label: "Рост (9:16, центр)" },
  urology:           { ratio: 3 / 4,  crop: "center", maxW: 1000, label: "Урология (3:4, центр)" },
  "urology-closeup": { ratio: 1,      crop: "center", maxW: 1200, label: "Урология крупно (1:1)" },
  infographic:       { ratio: null,   crop: "center", maxW: 1800, label: "Инфографика (без кадра)" },
  // Безопасное значение по умолчанию: сохраняем исходную композицию файла.
  // Явные режимы (surgery, ultrasound и т. д.) по-прежнему кадрируются по своим правилам.
  default:           { ratio: null,   crop: "center", maxW: 1600, label: "По умолчанию (без обрезки)" },
};

export const GALLERY_KIND_OPTIONS: GalleryKind[] = [
  "default",
  "surgery",
  "ultrasound",
  "patient",
  "patient-full",
  "urology",
  "urology-closeup",
  "infographic",
  "anatomy",
];

// Регулярное выражение для замены сегмента типа в имени файла.
export const KIND_SEGMENT_RE =
  /-(normal|surgery|ultrasound|patient-full|patient|urology-closeup|urology|infographic|anatomy|default)-/i;

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}

export interface ProcessedGalleryImage {
  blob: Blob;
  contentType: string;
  extension: string;
}

const GALLERY_IMAGE_MIME_RE = /^image\/(?:jpeg|jpg|png|webp|avif|gif|bmp|x-ms-bmp|svg\+xml|heic|heif)$/i;
const GALLERY_IMAGE_EXTENSION_RE = /\.(?:jpe?g|png|webp|avif|gif|bmp|svg|heic|heif)$/i;

function sourceName(source: Blob): string {
  return typeof File !== "undefined" && source instanceof File ? source.name : "";
}

export function isSupportedGalleryImage(source: Blob): boolean {
  const mime = source.type.toLowerCase().split(";", 1)[0];
  return GALLERY_IMAGE_MIME_RE.test(mime) || GALLERY_IMAGE_EXTENSION_RE.test(sourceName(source));
}

export function galleryUploadFormat(source: Blob): Omit<ProcessedGalleryImage, "blob"> {
  const contentType = source.type.toLowerCase().split(";", 1)[0] || "application/octet-stream";
  if (contentType === "image/jpg") return { contentType: "image/jpeg", extension: "jpg" };
  if (contentType === "image/x-ms-bmp") return { contentType: "image/bmp", extension: "bmp" };
  if (contentType === "application/octet-stream") {
    const extension = sourceName(source).split(".").pop()?.toLowerCase();
    const formats: Record<string, string> = {
      jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
      avif: "image/avif", gif: "image/gif", bmp: "image/bmp", svg: "image/svg+xml",
    };
    const inferredType = extension ? formats[extension] : undefined;
    if (inferredType) return { contentType: inferredType, extension: extension === "jpeg" ? "jpg" : extension! };
  }
  if (!contentType.startsWith("image/")) {
    return { contentType, extension: "bin" };
  }

  const subtype = contentType.slice("image/".length).split("+", 1)[0];
  const extension = subtype === "jpeg" ? "jpg" : subtype.replace(/[^a-z0-9]/g, "") || "bin";
  return { contentType, extension };
}

export function isHeicImage(source: Blob): boolean {
  const mime = source.type.toLowerCase().split(";", 1)[0];
  return mime === "image/heic" || mime === "image/heif" || /\.(heic|heif)$/i.test(sourceName(source));
}

export async function normalizeHeicImage(source: Blob): Promise<Blob> {
  if (!isHeicImage(source)) return source;
  const { heicTo } = await import("heic-to");
  const result = await heicTo({ blob: source, type: "image/jpeg", quality: 0.92 });
  const converted = Array.isArray(result) ? result[0] : result;
  if (!converted) throw new Error("HEIC/HEIF: пустой результат преобразования");
  return converted;
}

/**
 * Автокадрирование по правилу типа.
 * Без кадрирования сохраняет исходный файл, если уменьшение не требуется:
 * так SVG остаётся векторным, а PNG/JPEG/WebP не пережимаются повторно.
 */
export async function processImageByKind(source: Blob, kind: GalleryKind): Promise<ProcessedGalleryImage> {
  const rule = GALLERY_KINDS[kind] || GALLERY_KINDS.default;
  const normalizedSource = await normalizeHeicImage(source);
  const originalFormat = galleryUploadFormat(normalizedSource);

  if (rule.ratio === null && originalFormat.contentType === "image/svg+xml") {
    return { blob: normalizedSource, ...originalFormat };
  }

  const img = await loadImageFromBlob(normalizedSource);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  if (rule.ratio === null && srcW <= rule.maxW && originalFormat.extension !== "bin") {
    return { blob: normalizedSource, ...originalFormat };
  }

  let sx = 0, sy = 0, sw = srcW, sh = srcH;
  if (rule.ratio !== null) {
    const srcRatio = srcW / srcH;
    if (srcRatio > rule.ratio) {
      sw = Math.round(srcH * rule.ratio);
      sx = Math.round((srcW - sw) / 2);
      sh = srcH; sy = 0;
    } else if (srcRatio < rule.ratio) {
      sh = Math.round(srcW / rule.ratio);
      sw = srcW; sx = 0;
      sy = rule.crop === "top" ? 0 : Math.round((srcH - sh) / 2);
    }
  }

  let dw = sw;
  let dh = sh;
  if (dw > rule.maxW) {
    const k = rule.maxW / dw;
    dw = rule.maxW;
    dh = Math.round(sh * k);
  }

  const canvas = document.createElement("canvas");
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas недоступен");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

  const preserveLossless = originalFormat.contentType === "image/png" || originalFormat.contentType === "image/svg+xml";
  const contentType = preserveLossless ? "image/png" : "image/jpeg";
  const extension = preserveLossless ? "png" : "jpg";
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
      contentType,
      contentType === "image/jpeg" ? 0.92 : undefined,
    );
  });
  return { blob, contentType, extension };
}
