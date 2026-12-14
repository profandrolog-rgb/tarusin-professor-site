// «Взять галерею — вставить галерею»: перенос фото- и видеогалерей между
// статьями. Файлы при переносе не дублируются: обе страницы ссылаются на
// один объект в хранилище, поэтому перед стиранием файла проверяем, что он
// не остался ни на одной другой странице.
import { supabase } from "@/integrations/supabase/client";
import {
  extractGalleryCols,
  parseGalleryFileEntries,
  splitContentByGallery,
} from "@/lib/markdown/galleryMarkers";
import {
  formatVideoGalleryBody,
  parseVideoGalleries,
  unescapeVideoGalleryMarkers,
} from "@/lib/markdown/videoGalleryMarkers";

export interface CopyableGallery {
  kind: "photo" | "video";
  caption: string;
  /** Тело метки (значение data-files плашки редактора) — переносится как есть. */
  files: string;
  /** Сколько в галерее фото или видео (без служебных записей). */
  count: number;
  /** Имена первых фото для миниатюр (у видеогалерей пусто). */
  thumbs: string[];
}

type Positioned = CopyableGallery & { at: number };

function photoGalleries(content: string): Positioned[] {
  const out: Positioned[] = [];
  let offset = 0;
  for (const seg of splitContentByGallery(content)) {
    if (seg.type === "text") {
      offset += seg.content.length;
      continue;
    }
    const at = offset;
    offset += seg.marker.length;
    const files = seg.files.join("|");
    const entries = extractGalleryCols(parseGalleryFileEntries(files)).entries;
    out.push({
      kind: "photo",
      caption: seg.caption,
      files,
      count: entries.length,
      thumbs: entries.slice(0, 4).map((e) => e.filename),
      at,
    });
  }
  return out;
}

function videoGalleries(content: string): Positioned[] {
  const src = unescapeVideoGalleryMarkers(content || "");
  let from = 0;
  return parseVideoGalleries(content).map((g) => {
    const found = src.indexOf(g.marker, from);
    const at = found < 0 ? Number.MAX_SAFE_INTEGER : found;
    if (found >= 0) from = found + g.marker.length;
    return {
      kind: "video" as const,
      caption: g.caption,
      files: formatVideoGalleryBody(g.entries, g.options),
      count: g.entries.length,
      thumbs: [],
      at,
    };
  });
}

/** Все непустые галереи статьи в порядке следования по тексту. */
export function listCopyableGalleries(content: string): CopyableGallery[] {
  if (!content) return [];
  return [...photoGalleries(content), ...videoGalleries(content)]
    .filter((g) => g.count > 0)
    .sort((a, b) => a.at - b.at)
    .map(({ at: _at, ...g }) => g);
}

/** Подписи всех галерей статьи (включая пустые) — отдельно для фото и видео. */
export function galleryCaptions(content: string): { photo: string[]; video: string[] } {
  if (!content) return { photo: [], video: [] };
  return {
    photo: photoGalleries(content).map((g) => g.caption),
    video: videoGalleries(content).map((g) => g.caption),
  };
}

/**
 * Галерея в статье находится по подписи, поэтому две галереи одного вида с
 * одинаковой подписью недопустимы: к повтору добавляется «(копия)», «(копия 2)»…
 */
export function uniqueGalleryCaption(caption: string, taken: string[]): string {
  const base = (caption || "").trim() || "Без подписи";
  const used = new Set(taken.map((t) => t.trim().toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 1; ; n += 1) {
    const next = n === 1 ? `${base} (копия)` : `${base} (копия ${n})`;
    if (!used.has(next.toLowerCase())) return next;
  }
}

/** Есть ли в тексте статьи фотогалерея с этим файлом (точное имя, без учёта кадрирования). */
export function contentUsesImage(content: string, filename: string): boolean {
  const want = filename.trim().toLowerCase();
  if (!want || !content) return false;
  return splitContentByGallery(content).some(
    (seg) =>
      seg.type === "gallery" &&
      parseGalleryFileEntries(seg.files.join("|")).some((e) => e.filename.toLowerCase() === want),
  );
}

/** Есть ли в тексте статьи видеогалерея с этим ключом видео. */
export function contentUsesVideo(content: string, key: string): boolean {
  const want = key.trim().toLowerCase();
  if (!want || !content) return false;
  return parseVideoGalleries(content).some((g) => g.entries.some((e) => e.key.toLowerCase() === want));
}

export interface UsageCheckOptions {
  /**
   * Статья, открытая в редакторе: её сохранённый текст ещё содержит убираемый
   * файл, поэтому при проверке «нужен ли файл другим страницам» она не считается.
   */
  excludeArticleId?: string | null;
}

async function usedOnAnotherPage(
  needle: string,
  uses: (content: string, needle: string) => boolean,
  options: UsageCheckOptions,
): Promise<boolean> {
  const { data, error } = await (supabase as any)
    .from("disease_articles")
    .select("id, article_content")
    .ilike("article_content", `%${needle}%`);
  if (error) throw error;
  return ((data as Array<{ id: string; article_content: string | null }> | null) || []).some(
    (row) => row.id !== options.excludeArticleId && uses(row.article_content || "", needle),
  );
}

async function filterUnused(
  needles: string[],
  uses: (content: string, needle: string) => boolean,
  options: UsageCheckOptions,
): Promise<string[]> {
  const unused: string[] = [];
  for (const needle of needles) {
    if (!needle) continue;
    try {
      if (!(await usedOnAnotherPage(needle, uses, options))) unused.push(needle);
    } catch (e) {
      // Не смогли проверить — файл не трогаем: лишний файл безопаснее битой галереи.
      console.warn("[sharedGalleries] проверка использования не удалась, файл оставлен:", needle, e);
    }
  }
  return unused;
}

/** Из списка фото оставляет те, которых нет ни на одной (другой) странице, — их можно стирать. */
export function filterUnusedImages(filenames: string[], options: UsageCheckOptions = {}): Promise<string[]> {
  return filterUnused(filenames, contentUsesImage, options);
}

/** Из списка ключей видео оставляет те, которых нет ни на одной (другой) странице. */
export function filterUnusedVideoKeys(keys: string[], options: UsageCheckOptions = {}): Promise<string[]> {
  return filterUnused(keys, contentUsesVideo, options);
}
