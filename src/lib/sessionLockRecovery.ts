// Восстановление «замка сессии» между вкладками.
//
// Библиотека входа выполняет вход, обновление токена и каждое чтение сессии
// под общим для всех вкладок замком (Web Locks, имя `lock:sb-…-auth-token`).
// Если одна вкладка зависла, удерживая замок, все остальные вкладки 10 с ждут
// и падают с «signal is aborted without reason»: вход не проходит, запросы к
// базе не отправляются. Здесь ожидание ограничено: если замок не освободился
// за SESSION_LOCK_STEAL_AFTER_MS, он принудительно забирается (steal) — так же
// поступают свежие версии библиотеки. Зависшая вкладка при этом продолжает
// свою операцию, но больше никого не блокирует.

export const SESSION_LOCK_STEAL_AFTER_MS = 5000;
const SESSION_LOCK_RE = /^lock:sb-.+-auth-token$/;

type LockCallback = (lock: unknown) => unknown;
type LockOptions = { mode?: string; ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal };
export interface LockManagerLike {
  request: (name: string, optionsOrCallback: LockOptions | LockCallback, callback?: LockCallback) => Promise<unknown>;
}

const isAbort = (e: unknown) => !!e && typeof e === "object" && (e as { name?: string }).name === "AbortError";

/** Обернуть менеджер замков: зависший замок сессии забирается после ожидания. */
export function installSessionLockRecovery(
  locks: LockManagerLike | undefined = typeof navigator !== "undefined" ? (navigator as unknown as { locks?: LockManagerLike }).locks : undefined,
  stealAfterMs: number = SESSION_LOCK_STEAL_AFTER_MS,
): boolean {
  if (!locks || typeof locks.request !== "function") return false;
  const marked = locks as LockManagerLike & { __sessionLockRecovery?: boolean };
  if (marked.__sessionLockRecovery) return true;
  const original = locks.request.bind(locks);

  const patched: LockManagerLike["request"] = (name, optionsOrCallback, callback) => {
    const options = typeof optionsOrCallback === "function" ? undefined : optionsOrCallback;
    const fn = typeof optionsOrCallback === "function" ? optionsOrCallback : callback;
    const ours = typeof name === "string" && SESSION_LOCK_RE.test(name) && typeof fn === "function"
      && !options?.ifAvailable && !options?.steal && (options?.mode ?? "exclusive") === "exclusive";
    if (!ours) return original(name, optionsOrCallback as LockOptions, callback);

    const waiter = new AbortController();
    const timer = setTimeout(() => waiter.abort(), stealAfterMs);
    // Операция запускается не более одного раза, даже если замок позже отберут.
    let started: Promise<unknown> | null = null;
    const run = (lock: unknown) => {
      clearTimeout(timer);
      if (!started) started = Promise.resolve().then(() => fn!(lock));
      return started;
    };
    return original(name, { mode: "exclusive", signal: waiter.signal }, run).catch((e) => {
      clearTimeout(timer);
      // Замок отобрала другая вкладка, пока операция шла: дожидаемся её результата.
      if (started) return isAbort(e) ? started : Promise.reject(e);
      if (!isAbort(e) || !waiter.signal.aborted) throw e;
      console.warn(`[session-lock] замок «${name}» не освободился за ${stealAfterMs} мс — забираю его`);
      return original(name, { mode: "exclusive", steal: true }, run).catch((e2) => {
        if (started && isAbort(e2)) return started;
        throw e2;
      });
    });
  };

  try {
    locks.request = patched;
    marked.__sessionLockRecovery = true;
    return true;
  } catch {
    return false;
  }
}

installSessionLockRecovery();
