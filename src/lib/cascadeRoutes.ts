// Каскад маршрутов к ОДНОМУ проекту бэкенда.
// Бой (tarusin.pro, www, оба Яндекс-шлюза): обслуживающий шлюз → второй шлюз → api2.
//  • Через Яндекс: auth/REST/RPC/функции (POST)/хранилище с телом ≤ 2,5 МБ.
//  • Запись в REST/RPC/хранилище (POST/PATCH/PUT/DELETE) — сначала прямой api3,
//    затем шлюзы и api2 (28.12.2026: шлюз обрывает ожидание Supabase на 12 с).
//  • Большие или неизвестного размера тела, FormData и GET функций
//    (например resolve-yandex-video с Range) — напрямую api3 → api2.
//  • Потоковые ИИ-функции (SSE): api3 → свой шлюз → другой шлюз → api2;
//    Яндекс-шлюз буферизует SSE, на api3 nginx location /functions/v1/ с
//    proxy_buffering off (05.12.2026).
//  • Публичные картинки хранилища: шлюз → другой шлюз → api3 → api2.
//  • Realtime, подписанные ссылки и видео статей — api3 → api2.
// Preview: api2.tarusin.pro → Яндекс-шлюз 1 → Яндекс-шлюз 2, с ?route_test=
// и значком маршрута.
//
// Правила:
//  • Маршрут выбирается ДО отправки: первый по порядку, который не помечен
//    недоступным, не отключён тестовым режимом и умеет этот тип запроса.
//  • GET/HEAD: api2 стартует сразу; если за 800 мс нет ответа — параллельно
//    Яндекс 1, ещё через 800 мс — Яндекс 2 (при сетевой ошибке, таймауте 8 с
//    или 502–504 следующий стартует сразу). Первый подходящий ответ, включая
//    4xx, побеждает, остальные отменяются; отмена — не отказ маршрута.
//  • Здоровье чтения и отправки учитывается раздельно; свидетельство от
//    запроса, начатого раньше уже учтённого, не меняет выбор.
//  • POST (вход, refresh, функции): перед отправкой маршрут, не проверенный
//    за последние 30 с, проходит health-проверку (2,5 с). Уже отправленный
//    POST НИКОГДА не повторяется: результат мог быть исполнен. Если ни одна
//    проверка не прошла — одна отправка на первый по приоритету маршрут.
//    Исключение (28.12.2026): Яндекс-шлюз ждёт Supabase не дольше 12 с и
//    отвечает 504; PATCH/PUT/DELETE таблиц, удаление и копирование файла в
//    хранилище после такого 504 один раз уходят прямым api3 (затем api2) —
//    повтор даёт тот же результат. Вставки и RPC по-прежнему не повторяются.
//  • 4xx (в т.ч. auth 400/401/403) — ответ приложения, не сбой маршрута.
//  • Яндекс получает только то, что шлюзы поддерживают (YANDEX_ALLOWED), и
//    тела не больше 2,5 МБ; остальное идёт по прямым маршрутам выше.
//  • Недоступный маршрут через 30 с снова становится кандидатом.

export const API2 = "https://api2.tarusin.pro";
export const YANDEX1 = "https://d5drtco5eisaooth8hcj.ql6wied2.apigw.yandexcloud.net";
export const YANDEX2 = "https://d5d084paseorkfneq44h.7qsg961h.apigw.yandexcloud.net";
export const API3 = "https://api3.tarusin.pro";
export const CASCADE_BASES = [API2, YANDEX1, YANDEX2];
export const CASCADE_LABELS: Record<string, string> = {
  [API2]: "api2",
  [YANDEX1]: "Яндекс 1",
  [YANDEX2]: "Яндекс 2",
  [API3]: "api3",
};
export const YANDEX1_HOST = new URL(YANDEX1).hostname;
export const YANDEX2_HOST = new URL(YANDEX2).hostname;

export const YANDEX_MAX_BODY = 2.5 * 1024 * 1024;
export const CASCADE_READ_TIMEOUT_MS = 8000;
export const CASCADE_WRITE_HEADERS_TIMEOUT_MS = 30000;
export const CASCADE_PROBE_TIMEOUT_MS = 2500;
export const CASCADE_DOWN_MS = 30000;
/** Задержка перед резервной попыткой чтения, пока предыдущий маршрут молчит. */
export const CASCADE_HEDGE_DELAY_MS = 800;
/** Столько проигрышей по скорости подряд — и чтение 30 с начинается с резерва. */
export const CASCADE_SLOW_LOSSES = 3;
export const CASCADE_VERIFIED_MS = 30000;
/** Запрос токена, отказавший быстрее этого, один раз повторяется на следующем маршруте. */
export const TOKEN_RETRY_WINDOW_MS = 3000;
/** Функции, которые добавлены в оба Яндекс-шлюза (POST + OPTIONS). */
export const YANDEX_FUNCTIONS = new Set([
  "ai-chat", "ai-agent", "ai-council", "db-maintenance", "orchestrate-article", "ai-pubmed",
  "ai-pubmed-fulltext", "patient-chat", "analyze-consultation", "clean-dictation",
  "format-disease-article", "translate-content", "drug-reference", "extract-visit-labs",
  "smart-search", "parse-prescription-items", "parse-treatment-recommendations", "rx-normalize-items",
]);

export type RouteTest = "" | "no-api2" | "no-api2-ya1";
const TEST_KEY = "backend:routeTest";

export function disabledByTest(mode: RouteTest): Set<string> {
  if (mode === "no-api2") return new Set([API2]);
  if (mode === "no-api2-ya1") return new Set([API2, YANDEX1]);
  return new Set();
}

/** Может ли Яндекс-шлюз обслужить запрос (path — без базы, с query). */
export function yandexSupports(method: string, path: string, bodySize: number): boolean {
  if (bodySize > YANDEX_MAX_BODY) return false;
  const p = path.split("?")[0];
  if (method === "GET" && (p === "/auth/v1/health" || p === "/auth/v1/user")) return true;
  if (method === "POST" && p === "/auth/v1/token") {
    const q = path.split("?")[1] || "";
    return /grant_type=(password|refresh_token)/.test(q);
  }
  if ((method === "GET" || method === "HEAD") && p.startsWith("/rest/v1/")) return true;
  // Единственные разрешённые записи REST (Кабинет ИИ: новый чат). Без DELETE.
  if (method === "POST" && (p === "/rest/v1/ai_conversations" || p === "/rest/v1/ai_messages")) return true;
  if (method === "PATCH" && p === "/rest/v1/ai_conversations") return true;
  const fn = p.match(/^\/functions\/v1\/([a-z0-9-]+)\/?$/);
  if (method === "POST" && fn && YANDEX_FUNCTIONS.has(fn[1])) return true;
  return false;
}

/**
 * Боевой режим: шлюзы Яндекса прозрачно проксируют auth, REST (чтение, запись,
 * RPC), Edge Functions и хранилище. Realtime и тела > 2,5 МБ / неизвестного
 * размера (FormData, поток) — не через Яндекс.
 */
export function yandexTransparentSupports(method: string, path: string, bodySize: number): boolean {
  if (bodySize > YANDEX_MAX_BODY) return false;
  if (!["GET", "HEAD", "OPTIONS", "POST", "PATCH", "PUT", "DELETE"].includes(method)) return false;
  const p = path.split("?")[0];
  // Как настроено на шлюзах: функции — только POST/OPTIONS, RPC — без PATCH/PUT/DELETE.
  if (/^\/functions\/v1\/[^/]+\/?$/.test(p)) return method === "POST" || method === "OPTIONS";
  if (/^\/rest\/v1\/rpc\/[^/]+$/.test(p)) return ["GET", "HEAD", "POST", "OPTIONS"].includes(method);
  return /^\/(auth|rest|storage)\/v1\//.test(p);
}

/** Боевой каскад (не preview): в нём один вход = один POST через каскад. */
export function isProductionCascade(): boolean {
  return typeof window !== "undefined" && isCascadeHost() && !isPreviewCascadeHost();
}

/** Порядок маршрутов в бою: текущий шлюз первым, затем второй, затем api2. */
export function productionBases(hostname: string): string[] {
  return hostname.toLowerCase() === YANDEX2_HOST ? [YANDEX2, YANDEX1, API2] : [YANDEX1, YANDEX2, API2];
}

/** Боевые базы с прямым api3 перед api2: для неподдерживаемых Яндексом запросов api3 первым. */
export function productionBasesWithDirect(hostname: string): string[] {
  const b = productionBases(hostname);
  return [...b.slice(0, -1), API3, API2];
}

/** Функции, отдающие text/event-stream. */
export const STREAMING_AI_FUNCTIONS = new Set(["ai-chat", "ai-council", "ai-agent", "orchestrate-article", "patient-chat", "format-disease-article", "clean-dictation"]);

/** POST на потоковую ИИ-функцию (с учётом ?query). */
export function isStreamingAiPost(method: string, path: string): boolean {
  if (method.toUpperCase() !== "POST") return false;
  const m = /^\/functions\/v1\/([^/?]+)(?:\?|$)/.exec(path);
  return !!m && STREAMING_AI_FUNCTIONS.has(m[1]);
}

/** Кто может обслужить запрос в боевом режиме. api3 — для того, что Яндекс не берёт, и для SSE-функций. */
/**
 * Запись в таблицы и хранилище на боевом сайте (28.12.2026): сначала прямой api3.
 * Яндекс-шлюз ждёт ответа Supabase не дольше 12 с, и сохранения регулярно
 * обрывались. Шлюзы остаются запасным путём, если api3 не прошёл проверку.
 */
export function isDirectFirstWrite(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (!["POST", "PATCH", "PUT", "DELETE"].includes(m)) return false;
  return /^\/(rest|storage)\/v1\//.test(path.split("?")[0]);
}

export function productionSupports(base: string, method: string, path: string, bodySize: number): boolean {
  if (base === API3 && isStreamingAiPost(method, path)) return true;
  if (base === API3 && isDirectFirstWrite(method, path)) return true;
  const ya = yandexTransparentSupports(method, path, bodySize);
  if (base === YANDEX1 || base === YANDEX2) return ya;
  if (base === API3) return !ya;
  return base === API2;
}

export function bodySizeOf(body: unknown): number {
  if (body == null) return 0;
  if (typeof body === "string") return new Blob([body]).size;
  if (body instanceof Blob) return body.size;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (body instanceof URLSearchParams) return new Blob([body.toString()]).size;
  // FormData / ReadableStream: размер неизвестен — считаем большим (только api2).
  return Number.POSITIVE_INFINITY;
}

/**
 * Запись, которую можно безопасно отправить второй раз после 504 шлюза:
 * PATCH/PUT/DELETE таблиц (те же значения по тем же условиям) и операции
 * хранилища, которые не создают дублей (удаление, копирование под новым
 * именем — второй раз даст «уже существует»). Вставки (POST в /rest/v1/) и
 * RPC не повторяются никогда.
 */
export function isGatewayRepeatableWrite(method: string, path: string): boolean {
  const m = method.toUpperCase();
  const p = path.split("?")[0];
  if (/^\/rest\/v1\/rpc\//.test(p)) return false;
  if (/^\/rest\/v1\/[^/]+$/.test(p)) return m === "PATCH" || m === "PUT" || m === "DELETE";
  if (/^\/storage\/v1\//.test(p)) {
    if (m === "DELETE") return true;
    return m === "POST" && p === "/storage/v1/object/copy";
  }
  return false;
}

export interface CascadeDeps {
  bases?: string[];
  probe: (base: string) => Promise<boolean>;
  now?: () => number;
  disabled?: () => Set<string>;
  /** Может ли маршрут обслужить запрос. По умолчанию — правила preview. */
  supports?: (base: string, method: string, path: string, bodySize: number) => boolean;
}

/**
 * Класс здоровья маршрута. Чтение (GET/HEAD/OPTIONS) и отправка (POST/PATCH/…)
 * учитываются раздельно: сбой одного типа не ухудшает выбор для другого.
 */
export type RouteKind = "read" | "send";

export function createCascade(deps: CascadeDeps) {
  const bases = deps.bases ?? CASCADE_BASES;
  const now = deps.now ?? (() => Date.now());
  const downUntil = new Map<string, number>();
  /** Время СТАРТА запроса, давшего последнее учтённое свидетельство. */
  const evidenceAt = new Map<string, number>();
  const slowLosses = new Map<string, number>();
  const verifiedAt = new Map<string, number>();
  const probing = new Map<string, Promise<boolean>>();
  const listeners = new Set<(base: string) => void>();
  let last = bases[0];

  const key = (b: string, kind: RouteKind) => `${kind}|${b}`;
  const isDown = (b: string, kind: RouteKind = "send") => (downUntil.get(key(b, kind)) ?? 0) > now();
  const disabled = () => deps.disabled?.() ?? new Set<string>();
  /** Свидетельство от запроса, начатого раньше уже учтённого, игнорируется. */
  const fresh = (k: string, startedAt: number) => {
    if (startedAt < (evidenceAt.get(k) ?? -Infinity)) return false;
    evidenceAt.set(k, startedAt);
    return true;
  };

  const markDown = (b: string, kind: RouteKind = "send", startedAt: number = now()) => {
    const k = key(b, kind);
    if (!fresh(k, startedAt)) return;
    downUntil.set(k, now() + CASCADE_DOWN_MS);
    slowLosses.delete(k);
    if (kind === "send") verifiedAt.delete(b);
  };

  return {
    bases,
    now,
    /** Кандидаты по порядку для этого запроса (без отключённых тестом). */
    candidates(method: string, path: string, bodySize: number): string[] {
      const off = disabled();
      const sup = deps.supports ?? ((b: string, m: string, p: string, n: number) => b === bases[0] || yandexSupports(m, p, n));
      const list = bases.filter((b) => !off.has(b) && sup(b, method, path, bodySize));
      // Бой: SSE-функции идут api3 первым (Яндекс буферизует поток). Preview не задаёт supports.
      if (deps.supports && list.includes(API3) && (isStreamingAiPost(method, path) || isDirectFirstWrite(method, path))) {
        return [API3, ...list.filter((b) => b !== API3)];
      }
      return list;
    },
    /** Первый кандидат, не помеченный недоступным (если все — первый по порядку). */
    pick(cands: string[], kind: RouteKind = "send"): string | null {
      return cands.find((b) => !isDown(b, kind)) ?? cands[0] ?? null;
    },
    markDown,
    markUp(b: string, kind: RouteKind = "send", startedAt: number = now()) {
      const k = key(b, kind);
      if (!fresh(k, startedAt)) return;
      downUntil.delete(k);
      slowLosses.delete(k);
      // Любой полученный ответ подтверждает доступность хоста для отправки.
      verifiedAt.set(b, now());
      if (last !== b) {
        last = b;
        listeners.forEach((l) => l(b));
      }
    },
    /**
     * Маршрут не ответил, пока резервный уже вернул ответ. Это не отказ:
     * только после CASCADE_SLOW_LOSSES проигрышей подряд чтение временно
     * начинается с резерва.
     */
    noteSlow(b: string, startedAt: number) {
      const k = key(b, "read");
      if (startedAt < (evidenceAt.get(k) ?? -Infinity)) return;
      const n = (slowLosses.get(k) ?? 0) + 1;
      if (n >= CASCADE_SLOW_LOSSES) markDown(b, "read", startedAt);
      else slowLosses.set(k, n);
    },
    isVerified: (b: string) => now() - (verifiedAt.get(b) ?? -Infinity) < CASCADE_VERIFIED_MS,
    isDown,
    /** Одна health-проверка на маршрут одновременно. */
    probe(b: string): Promise<boolean> {
      const p = probing.get(b);
      if (p) return p;
      const run = deps.probe(b).finally(() => probing.delete(b));
      probing.set(b, run);
      return run;
    },
    current: () => last,
    onChange(l: (base: string) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
export type Cascade = ReturnType<typeof createCascade>;

const RETRYABLE = new Set([502, 503, 504]);

/** Связать сигнал вызывающего кода с собственным контроллером на всё время ответа (включая чтение тела/SSE). */
/** Возвращает функцию отписки, чтобы слушатели не копились на долгоживущих сигналах. */
function linkAbort(outer: AbortSignal | null | undefined, ctrl: AbortController): () => void {
  if (!outer) return () => {};
  if (outer.aborted) { ctrl.abort(); return () => {}; }
  const on = () => ctrl.abort();
  outer.addEventListener("abort", on, { once: true });
  return () => outer.removeEventListener("abort", on);
}

/** Ошибка собственного таймаута ожидания заголовков (не сбой маршрута). */
export class CascadeTimeoutError extends DOMException {
  constructor(ms: number) { super(`Сервер не ответил за ${Math.round(ms / 1000)} с`, "AbortError"); }
}

async function withTimeout(f: typeof fetch, url: string, init: RequestInit, ms: number) {
  const ctrl = new AbortController();
  const unlink = linkAbort(init.signal, ctrl);
  let timedOut = false;
  const t = setTimeout(() => { timedOut = true; ctrl.abort(); }, ms);
  try {
    return await f(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    // Слушатель вызывающего сигнала нужен и после заголовков (чтение тела/SSE),
    // поэтому снимаем его только при ошибке отправки.
    unlink();
    if (timedOut && !(init.signal as AbortSignal | undefined)?.aborted) throw new CascadeTimeoutError(ms);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

/** Время ожидания заголовков для вызова серверной функции (ответ приходит только после её завершения). */
export const CASCADE_FUNCTION_HEADERS_TIMEOUT_MS = 150_000;

function abortError(signal?: AbortSignal | null): unknown {
  return (signal as any)?.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

/**
 * Чтение с отложенной резервной попыткой: api2 стартует сразу; если за
 * CASCADE_HEDGE_DELAY_MS ответа нет — стартует следующий маршрут, ещё через
 * столько же — следующий. Транспортный сбой/таймаут/502–504 запускают
 * следующий маршрут сразу. Первый подходящий ответ (включая 4xx) побеждает,
 * остальные попытки отменяются; отмена не считается отказом.
 */
function hedgedRead(c: Cascade, f: typeof fetch, path: string, init: RequestInit, cands: string[]): Promise<Response> {
  const outer = init.signal as AbortSignal | undefined;
  if (outer?.aborted) return Promise.reject(abortError(outer));
  const ordered = [...cands.filter((b) => !c.isDown(b, "read")), ...cands.filter((b) => c.isDown(b, "read"))];

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    let next = 0;
    let pending = 0;
    let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
    let lastErr: unknown = null;
    let lastBad: Response | null = null;
    const attempts: { base: string; ctrl: AbortController; startedAt: number; done: boolean }[] = [];

    const clearHedge = () => { if (hedgeTimer) clearTimeout(hedgeTimer); hedgeTimer = null; };
    const settle = () => {
      settled = true;
      clearHedge();
      outer?.removeEventListener("abort", onOuter);
    };
    const cancelOthers = (winner: number) => {
      attempts.forEach((a, i) => { if (i !== winner && !a.done) a.ctrl.abort(); });
    };
    const onOuter = () => {
      if (settled) return;
      settle();
      reject(abortError(outer));
    };
    outer?.addEventListener("abort", onOuter, { once: true });

    const finishIfExhausted = () => {
      if (settled || pending > 0 || next < ordered.length) return;
      settle();
      if (lastBad) resolve(lastBad);
      else reject(lastErr ?? new TypeError("Failed to fetch"));
    };

    const launch = () => {
      if (settled || next >= ordered.length) return;
      const i = next++;
      const base = ordered[i];
      const ctrl = new AbortController();
      const unlink = linkAbort(outer, ctrl);
      const startedAt = c.now();
      const a = { base, ctrl, startedAt, done: false };
      attempts.push(a);
      pending++;
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, CASCADE_READ_TIMEOUT_MS);
      clearHedge();
      if (next < ordered.length) hedgeTimer = setTimeout(launch, CASCADE_HEDGE_DELAY_MS);

      f(base + path, { ...init, signal: ctrl.signal }).then(
        (r) => {
          clearTimeout(timer);
          a.done = true;
          pending--;
          if (settled) { unlink(); void r.body?.cancel().catch(() => {}); return; }
          if (RETRYABLE.has(r.status)) {
            unlink();
            c.markDown(base, "read", startedAt);
            if (lastBad) void lastBad.body?.cancel().catch(() => {});
            lastBad = r;
            launch();
            finishIfExhausted();
            return;
          }
          settle();
          cancelOthers(i);
          if (lastBad) void lastBad.body?.cancel().catch(() => {});
          c.markUp(base, "read", startedAt);
          // Маршруты выше по приоритету, которые ещё не ответили, проиграли по скорости.
          attempts.forEach((o, j) => { if (j < i && !o.done) c.noteSlow(o.base, o.startedAt); });
          resolve(r);
        },
        (e) => {
          clearTimeout(timer);
          unlink();
          a.done = true;
          pending--;
          if (settled) return;
          // Отмена вызывающим кодом — не сбой маршрута (onOuter уже отклонил промис).
          if (outer?.aborted) return;
          if (!ctrl.signal.aborted || timedOut) c.markDown(base, "read", startedAt);
          lastErr = e;
          launch();
          finishIfExhausted();
        },
      );
    };

    launch();
  });
}

/**
 * Выполнить запрос через каскад. `path` — путь после базы. Для Request-объектов
 * вызывающий код заранее превращает их в (url, init) с телом.
 */
export async function cascadeFetch(
  c: Cascade,
  f: typeof fetch,
  path: string,
  init: RequestInit,
): Promise<Response> {
  const method = (init.method || "GET").toUpperCase();
  const isRead = method === "GET" || method === "HEAD" || method === "OPTIONS";
  const cands = c.candidates(method, path, bodySizeOf(init.body));
  if (!cands.length) throw new TypeError("Failed to fetch (тестовый режим: маршрут отключён)");
  const callerAborted = () => (init.signal as AbortSignal | undefined)?.aborted;

  if (isRead) return hedgedRead(c, f, path, init, cands);

  // Запись/POST: выбираем проверенный маршрут ДО отправки, затем одна попытка.
  // Обновление/получение токена не ждёт проверок: замок сессии supabase-js
  // держится максимум 10 с, и весь путь входа должен уложиться в этот бюджет.
  const isToken = path.split("?")[0] === "/auth/v1/token";
  let chosen: string | null = null;
  if (isToken) {
    chosen = c.pick(cands, "send");
  } else {
    // Проверки идут параллельно, но ждём их строго по приоритету: если первый
    // маршрут ответил — не ждём самую медленную проверку остальных.
    // Потоковые ИИ-функции: api3 проверяется заново, даже если его пометил
    // недоступным чужой сбой. Шлюз Яндекса копит поток целиком и рвёт его
    // через 150 с, поэтому уходить туда можно только при реальном отказе api3.
    const streaming = isStreamingAiPost(method, path) && cands[0] === API3;
    const live = cands.filter((b, i) => (streaming && i === 0) || !c.isDown(b, "send"));
    const checks = live.map((b, i) => (c.isVerified(b) && !(streaming && i === 0) ? Promise.resolve(true) : c.probe(b).catch(() => false)));
    checks.forEach((p, i) => { void p.then((ok) => { if (!ok) c.markDown(live[i], "send"); }); });
    for (let i = 0; i < live.length; i++) {
      if (await checks[i]) { chosen = live[i]; break; }
    }
  }
  // Ни одна проверка не прошла (например, медленный TLS): одна отправка на
  // первый по приоритету маршрут вместо немедленного отказа. Повтора нет.
  if (!chosen) chosen = cands[0];
  const startedAt = c.now();
  try {
    // ИИ-потоки — без ограничения (отмена по кнопке сохраняется); остальные
    // функции — 150 с: invoke получает заголовки только после завершения функции.
    const isAiStream = isStreamingAiPost(method, path);
    const isFunction = /^\/functions\/v1\/[^/?]+/.test(path);
    const r = isAiStream
      ? await f(chosen + path, init)
      : await withTimeout(f, chosen + path, init, isFunction ? CASCADE_FUNCTION_HEADERS_TIMEOUT_MS : CASCADE_WRITE_HEADERS_TIMEOUT_MS);
    if (!RETRYABLE.has(r.status)) c.markUp(chosen, "send", startedAt);
    else c.markDown(chosen, "send", startedAt);
    // Яндекс-шлюз ждёт ответа Supabase не дольше 12 с (read: 12) и отдаёт 504.
    // Повторяемую запись (см. isGatewayRepeatableWrite) один раз отправляем
    // прямым маршрутом без этого лимита: результат повтора тот же.
    if (r.status === 504 && (chosen === YANDEX1 || chosen === YANDEX2) && isGatewayRepeatableWrite(method, path)) {
      const direct = [API3, API2].find((b) => c.bases.includes(b) && !c.isDown(b, "send"));
      if (direct) {
        void r.body?.cancel().catch(() => {});
        const retryStartedAt = c.now();
        try {
          const r2 = await withTimeout(f, direct + path, init, CASCADE_WRITE_HEADERS_TIMEOUT_MS);
          if (!RETRYABLE.has(r2.status)) c.markUp(direct, "send", retryStartedAt);
          else c.markDown(direct, "send", retryStartedAt);
          return r2;
        } catch (e2) {
          if (!callerAborted() && !(e2 instanceof CascadeTimeoutError)) c.markDown(direct, "send", retryStartedAt);
          throw e2;
        }
      }
    }
    return r;
  } catch (e) {
    // Результат неизвестен — НЕ повторяем; следующий запрос выберет другой маршрут.
    // Собственный таймаут ожидания (долгая функция) — не отказ маршрута.
    const routeFailed = !callerAborted() && !(e instanceof CascadeTimeoutError);
    if (routeFailed) c.markDown(chosen, "send", startedAt);
    // Исключение — запросы токена: они идут без проверок маршрутов, поэтому при
    // БЫСТРОМ сетевом отказе (маршрут заблокирован, соединение не установлено)
    // одна повторная отправка на следующий маршрут. Это безопасно: повторный
    // вход по паролю ничего не дублирует, а refresh-токен Supabase принимает
    // повторно в течение 10 с. Медленный отказ не повторяется — бюджет замка сессии.
    const next = isToken && routeFailed && c.now() - startedAt < TOKEN_RETRY_WINDOW_MS
      ? cands.find((b) => b !== chosen && !c.isDown(b, "send")) ?? null
      : null;
    if (!next) throw e;
    const retryStartedAt = c.now();
    try {
      const r = await withTimeout(f, next + path, init, CASCADE_WRITE_HEADERS_TIMEOUT_MS);
      if (!RETRYABLE.has(r.status)) c.markUp(next, "send", retryStartedAt);
      else c.markDown(next, "send", retryStartedAt);
      return r;
    } catch (e2) {
      if (!callerAborted() && !(e2 instanceof CascadeTimeoutError)) c.markDown(next, "send", retryStartedAt);
      throw e2;
    }
  }
}

// ---------- Подключение в браузере (только официальные preview-хосты) ----------

/** Боевые адреса: каскад без тестового режима и без плашки. */
export const PRODUCTION_CASCADE_HOSTS = new Set(["tarusin.pro", "www.tarusin.pro", YANDEX1_HOST, YANDEX2_HOST]);

export function isCascadeHost(loc: Pick<Location, "hostname" | "port"> = window.location): boolean {
  return PRODUCTION_CASCADE_HOSTS.has(loc.hostname.toLowerCase()) || isPreviewCascadeHost(loc);
}

/** Только preview: здесь доступны ?route_test= и плашка маршрута. */
export function isPreviewCascadeHost(loc: Pick<Location, "hostname" | "port"> = window.location): boolean {
  const h = loc.hostname.toLowerCase();
  if (h.startsWith("id-preview--") && h.endsWith(".lovable.app")) return true;
  if (h.endsWith(".lovableproject.com")) return true;
  return h === "localhost" && loc.port === "8080";
}

export function readRouteTest(): RouteTest {
  try {
    const q = new URLSearchParams(window.location.search).get("route_test");
    if (q === "off") sessionStorage.removeItem(TEST_KEY);
    else if (q === "no-api2" || q === "no-api2-ya1") sessionStorage.setItem(TEST_KEY, q);
    const v = sessionStorage.getItem(TEST_KEY);
    return v === "no-api2" || v === "no-api2-ya1" ? v : "";
  } catch {
    return "";
  }
}

function showBadge(c: Cascade, mode: RouteTest) {
  const el = document.createElement("div");
  el.setAttribute("data-testid", "route-indicator");
  el.style.cssText =
    "position:fixed;left:8px;bottom:8px;z-index:2147483647;padding:4px 8px;border-radius:6px;" +
    "font:12px/1.3 system-ui,sans-serif;background:rgba(15,23,42,.85);color:#fff;pointer-events:none";
  const render = () => {
    el.textContent = `Маршрут: ${CASCADE_LABELS[c.current()] ?? "?"}${mode ? ` · тест: ${mode === "no-api2" ? "api2 отключён" : "api2 и Яндекс 1 отключены"}` : ""}`;
  };
  render();
  c.onChange(render);
  const mount = () => document.body?.appendChild(el);
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount, { once: true });
}

/** Возвращает true, если каскад установлен (тогда обычный failover не ставится). */
export function installCascade(knownBases: string[], anonKey: string): boolean {
  if (typeof window === "undefined" || !isCascadeHost()) return false;
  const preview = isPreviewCascadeHost();
  const mode: RouteTest = preview ? readRouteTest() : "";
  const off = disabledByTest(mode);
  const originalFetch = window.fetch.bind(window);
  // Preview: прежний каскад api2 → Яндекс 1 → Яндекс 2 с тестовыми режимами.
  // Бой: Яндекс (текущий шлюз первым) → второй → api2; api3 — для хранилища и больших тел.
  const c = createCascade({
    ...(preview ? {} : { bases: productionBasesWithDirect(window.location.hostname), supports: productionSupports }),
    disabled: () => off,
    probe: async (b) => {
      if (off.has(b)) return false;
      try {
        const r = await withTimeout(originalFetch, `${b}/auth/v1/health`, { headers: { apikey: anonKey }, cache: "no-store" }, CASCADE_PROBE_TIMEOUT_MS);
        return r.ok;
      } catch {
        return false;
      }
    },
  });
  // Тестовый режим: отключённый маршрут ведёт себя как оборванная сеть.
  const guardedFetch: typeof fetch = (input, init) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if ([...off].some((b) => u.startsWith(b))) return Promise.reject(new TypeError("Failed to fetch (тест: маршрут отключён)"));
    return originalFetch(input, init);
  };
  const known = Array.from(new Set([...knownBases, ...CASCADE_BASES].filter(Boolean))).sort((a, b) => b.length - a.length);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const base = known.find((b) => raw === b || raw.startsWith(`${b}/`));
    if (!base) return originalFetch(input as any, init);
    const path = raw.slice(base.length);
    let reqInit: RequestInit = init ?? {};
    if (typeof Request !== "undefined" && input instanceof Request) {
      const body = input.method === "GET" || input.method === "HEAD" ? undefined : await input.clone().arrayBuffer();
      reqInit = { method: input.method, headers: input.headers, body, signal: input.signal, credentials: input.credentials, ...init };
    }
    return cascadeFetch(c, guardedFetch, path, reqInit);
  };
  (window as any).__backendCascade = { current: () => CASCADE_LABELS[c.current()], mode };
  if (preview) showBadge(c, mode);
  else void moveRealtimeToApi3(originalFetch, anonKey);
  return true;
}

/** Бой: Realtime (WebSocket) переходит на прямой api3, если он прошёл проверку; ключ сессии не меняется. */
async function moveRealtimeToApi3(f: typeof fetch, anonKey: string) {
  try {
    // Realtime: api3 первым после собственной проверки; иначе остаётся api2.
    const r = await withTimeout(f, `${API3}/auth/v1/health`, { headers: { apikey: anonKey }, cache: "no-store" }, CASCADE_PROBE_TIMEOUT_MS);
    if (!r.ok) return;
    const [{ supabase }, { applyRealtimeRoute }] = await Promise.all([import("@/integrations/supabase/client"), import("./realtimeFailover")]);
    const rt = (supabase as any)?.realtime;
    if (rt) applyRealtimeRoute(rt, API3);
  } catch { /* Realtime остаётся на api2 */ }
}

/**
 * Боевой режим: базовый адрес для прямых байтовых ссылок (<img>/<video>,
 * подписанные URL, большие файлы) — api3; иначе прежний адрес.
 */
export function directMediaBase(fallback: string): string {
  return isProductionCascade() ? API3 : fallback;
}

const PUBLIC_IMAGE_RE = /^\/storage\/v1\/(?:object|render\/image)\/public\/[^?#]+\.(?:jpe?g|png|webp|avif|gif|svg)$/i;

/** Публичная картинка Storage (object/public или render/image/public) по расширению. */
export function isPublicStorageImagePath(pathname: string): boolean {
  return PUBLIC_IMAGE_RE.test(pathname);
}

/**
 * Цепочка адресов для прямой ссылки на файл. Бой, публичная картинка: текущий
 * Яндекс-шлюз, второй шлюз, api3, api2. Всё остальное (видео, подписанные, прочие файлы): api3, api2.
 */
export function mediaChain(pathname: string, hostname: string): string[] {
  if (isPublicStorageImagePath(pathname)) return [...productionBases(hostname).filter((b) => b !== API2), API3, API2];
  return [API3, API2];
}

/** Следующий адрес той же ссылки (путь, query, подпись сохраняются); null — цепочка исчерпана. */
export function mediaFallbackUrl(url: string, hostname: string = typeof window !== "undefined" ? window.location.hostname : "tarusin.pro"): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const chain = mediaChain(u.pathname, hostname);
  const i = chain.indexOf(u.origin);
  if (i < 0 || i >= chain.length - 1) return null;
  return chain[i + 1] + url.slice(u.origin.length);
}

/** Бой: <img>/<video>/<source>, не загрузившиеся, переходят на следующий адрес своей цепочки. */
export function installMediaFallback(doc: Document = document): void {
  doc.addEventListener("error", (ev) => {
    const el = ev.target as (HTMLImageElement | HTMLMediaElement | HTMLSourceElement) | null;
    if (!el || !("src" in el)) return;
    // Цепочка строго вперёд: каждый адрес пробуется не больше одного раза, без циклов.
    const next = mediaFallbackUrl(el.src || "");
    if (!next) return;
    if (el instanceof HTMLImageElement && el.srcset) el.srcset = "";
    el.src = next;
    const media = el instanceof HTMLSourceElement ? (el.parentElement as HTMLMediaElement | null) : el instanceof HTMLMediaElement ? el : null;
    media?.load?.();
  }, true);
}
