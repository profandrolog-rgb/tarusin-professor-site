import { stripLangPrefix } from "./i18nUrls";

/**
 * EN-страницы с реальным переводом контента. Только они попадают в sitemap,
 * получают EN-hreflang и индексируются; остальные EN-URL — noindex, follow.
 */
export const TRANSLATED_EN_PATHS: readonly string[] = [
  "/",
  "/for-doctors/",
  "/media/",
  "/reviews/",
  "/contacts/",
  "/publications/",
  "/methodologies/",
  "/masterclasses/",
];

export function normalizeBarePath(pathname: string): string {
  const bare = stripLangPrefix(pathname || "/").split(/[?#]/)[0] || "/";
  return bare === "/" || bare.endsWith("/") ? bare : `${bare}/`;
}

/** Есть ли у страницы переведённая EN-версия (путь с /en или без). */
export function hasEnglishTranslation(pathname: string): boolean {
  return TRANSLATED_EN_PATHS.includes(normalizeBarePath(pathname));
}

/** Public navigation only: translated EN pages, unchanged RU fallback and suffixes. */
export function localizePublicLink(href: string, language: string): string {
  if (language !== "en" || !href.startsWith("/") || href.startsWith("//")) return href;
  const [pathname] = href.split(/[?#]/);
  if (!hasEnglishTranslation(pathname)) return href;
  return `/en${normalizeBarePath(pathname)}${href.slice(pathname.length)}`;
}
