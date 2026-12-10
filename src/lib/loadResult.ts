// Честная загрузка из базы: сбой запроса — это ошибка, а не «пустой список».
//
// Раньше многие экраны брали только `data` и при сбое связи/маршрута показывали
// «ничего не найдено». Врач видел пропавшие анализы или пустой каталог, хотя
// данные в базе целы. Здесь: ошибка поднимается исключением, а повтор
// сглаживает разовые обрывы связи.

export class LoadFailedError extends Error {
  constructor(public readonly what: string, public readonly reason: string) {
    super(`${what}: ${reason}`);
    this.name = "LoadFailedError";
  }
}

interface QueryResult<T> {
  data: T | null;
  error: { message?: string } | null;
}

/** Строки запроса или исключение при ошибке; `null` без ошибки — пустой список. */
export function rowsOrThrow<T>(res: QueryResult<T[]>, what: string): T[] {
  if (res.error) throw new LoadFailedError(what, res.error.message || "ошибка сервера");
  return res.data ?? [];
}

/** Одна запись (или null, если её нет) либо исключение при ошибке. */
export function rowOrThrow<T>(res: QueryResult<T>, what: string): T | null {
  if (res.error) throw new LoadFailedError(what, res.error.message || "ошибка сервера");
  return res.data ?? null;
}

/** Несколько попыток с паузой: разовый обрыв связи не превращается в пустой экран. */
export async function withRetry<T>(
  fn: () => PromiseLike<T>,
  { attempts = 3, delayMs = 700 }: { attempts?: number; delayMs?: number } = {},
): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    if (i > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs * i));
    try {
      return await fn();
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** Короткий текст ошибки для экрана. */
export function loadErrorText(e: unknown): string {
  if (!e) return "";
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}
