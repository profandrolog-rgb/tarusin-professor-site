// Pure helpers for rx-normalize-items (tested in logic.test.ts).
export const CYRILLIC = /[А-Яа-яЁё]/;

/** Годится для поля Rp: непусто, есть латинские буквы, нет кириллицы. */
export const isLatinRx = (s: unknown): s is string => {
  const v = String(s ?? "").trim();
  return v.length > 0 && /[A-Za-z]/.test(v) && !CYRILLIC.test(v);
};

export const norm = (s: string) =>
  s.toLowerCase().trim()
    .replace(/[«»"'`]/g, "")
    .replace(/\s+/g, " ");

/**
 * Латинское имя из справочника medications при надёжном ТОЧНОМ совпадении
 * нормализованного названия. Несколько разных латинских вариантов — неоднозначно (null).
 */
export function pickMedicationLatin(
  rows: { trade_name?: string | null; latin_name?: string | null }[],
  key: string,
): string | null {
  const variants = new Set(
    rows
      .filter((r) => norm(String(r.trade_name ?? "")) === key && isLatinRx(r.latin_name))
      .map((r) => String(r.latin_name).trim()),
  );
  return variants.size === 1 ? [...variants][0] : null;
}

/** Кэш-строка годна, только если латинское имя действительно латинское. */
export function pickCacheHit<T extends { medication_name: string; latin_name?: string | null }>(
  rows: T[],
  key: string,
): T | undefined {
  return rows.find(
    (c) => isLatinRx(c.latin_name) && (norm(c.medication_name) === key || norm(c.medication_name).includes(key)),
  );
}

/** Латинское имя каталога: INN, только если он латиницей. */
export const catalogLatin = (inn: unknown): string => (isLatinRx(inn) ? String(inn).trim() : "");
