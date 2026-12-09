/**
 * Загрузка справочника обследований для путёвки с повтором.
 * Пустой ответ и ошибка считаются сбоем: справочник в рабочей базе не бывает пустым,
 * а молчаливо пустой список не даёт выдать путёвку.
 */
export interface CatalogFetchResult<T> {
  data: T[] | null;
  error: { message?: string } | null;
}

export class ExamCatalogLoadError extends Error {
  constructor(public readonly reason: string) {
    super(reason);
    this.name = "ExamCatalogLoadError";
  }
}

export async function loadWithRetry<T>(
  fetchOnce: () => PromiseLike<CatalogFetchResult<T>>,
  { attempts = 3, delayMs = 700 }: { attempts?: number; delayMs?: number } = {},
): Promise<T[]> {
  let reason = "пустой ответ сервера";
  for (let i = 0; i < attempts; i++) {
    if (i > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    try {
      const { data, error } = await fetchOnce();
      if (error) reason = error.message || "ошибка сервера";
      else if (data && data.length > 0) return data;
      else reason = "пустой ответ сервера";
    } catch (e: any) {
      reason = e?.message || String(e);
    }
  }
  throw new ExamCatalogLoadError(reason);
}
