// Последовательный каскад маршрутов к ОДНОМУ проекту бэкенда — только preview.
//
//   api2.tarusin.pro → Яндекс-шлюз 1 → Яндекс-шлюз 2
//
// Правила:
//  • Маршрут выбирается ДО отправки: первый по порядку, который не помечен
//    недоступным, не отключён тестовым режимом и умеет этот тип запроса.
//  • GET/HEAD: при сетевой ошибке, таймауте (8 с до заголовков) или 502–504 —
//    маршрут помечается недоступным, запрос повторяется на следующем.
//  • POST (вход, refresh, функции): перед отправкой маршрут, не проверенный
//    за последние 30 с, проходит health-проверку (2,5 с). Уже отправленный
//    POST НИКОГДА не повторяется: результат мог быть исполнен.
//  • 4xx (в т.ч. auth 400/401/403) — ответ приложения, не сбой маршрута.
//  • Яндекс получает только то, что шлюзы поддерживают (YANDEX_ALLOWED), и
//    тела не больше 2,5 МБ. Хранилище, видео, загрузки, запись в REST,
//    прочие функции и Realtime — только api2.
//  • Недоступный маршрут через 30 с снова становится кандидатом.

export const API2 = "https://api2.tarusin.pro";
export const YANDEX1 = "https://d5drtco5eisaooth8hcj.ql6wied2.apigw.yandexcloud.net";
export const YANDEX2 = "https://d5d084paseorkfneq44h.7qsg961h.apigw.yandexcloud.net";
export const CASCADE_BASES = [API2, YANDEX1, YANDEX2];
export const CASCADE_LABELS: Record<string, string> = {
  [API2]: "api2",
  [YANDEX1]: "Яндекс 1",
  [YANDEX2]: "Яндекс 2",
};

export const YANDEX_MAX_BODY = 2.5 * 1024 * 1024;
export const CASCADE_READ_TIMEOUT_MS = 8000;
export const CASCADE_WRITE_HEADERS_TIMEOUT_MS = 30000;
export const CASCADE_PROBE_TIMEOUT_MS = 2500;
export const CASCADE_DOWN_MS = 30000;
export const CASCADE_VERIFIED_MS = 30000;
/** Функции, которые добавлены в оба Яндекс-шлюза (POST + OPTIONS). */
export const YANDEX_FUNCTIONS = new Set([
  "ai-chat", "ai-agent", "ai-council", "db-maintenance", "orchestrate-article", "ai-pubmed",
  "ai-pubmed-fulltext", "patient-chat", "analyze-consultation", "clean-dictation",
  "format-disease-article", "translate-content", "drug-reference", "extract-visit-labs",
  "smart-search", "parse-prescription-items", "parse-treatment-recommendations",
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

export interface CascadeDeps {
  bases?: string[];
  probe: (base: string) => Promise<boolean>;
  now?: () => number;
  disabled?: () => Set<string>;
}

export function createCascade(deps: CascadeDeps) {
  const bases = deps.bases ?? CASCADE_BASES;
  const now = deps.now ?? (() => Date.now());
  const downUntil = new Map<string, number>();
  const verifiedAt = new Map<string, number>();
  const listeners = new Set<(base: string) => void>();
  let last = bases[0];

  const isDown = (b: string) => (downUntil.get(b) ?? 0) > now();
  const disabled = () => deps.disabled?.() ?? new Set<string>();

  return {
    bases,
    /** Кандидаты по порядку для этого запроса (без отключённых тестом). */
    candidates(method: string, path: string, bodySize: number): string[] {
      const off = disabled();
      return bases.filter((b) => !off.has(b) && (b === bases[0] || yandexSupports(method, path, bodySize)));
    },
    /** Первый кандидат, не помеченный недоступным (если все — первый по порядку). */
    pick(cands: string[]): string | null {
      return cands.find((b) => !isDown(b)) ?? cands[0] ?? null;
    },
    markDown(b: string) {
      downUntil.set(b, now() + CASCADE_DOWN_MS);
      verifiedAt.delete(b);
    },
    markUp(b: string) {
      downUntil.delete(b);
      verifiedAt.set(b, now());
      if (last !== b) {
        last = b;
        listeners.forEach((l) => l(b));
      }
    },
    isVerified: (b: string) => now() - (verifiedAt.get(b) ?? -Infinity) < CASCADE_VERIFIED_MS,
    isDown,
    probe: deps.probe,
    current: () => last,
    onChange(l: (base: string) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}
export type Cascade = ReturnType<typeof createCascade>;

const RETRYABLE = new Set([502, 503, 504]);

async function withTimeout(f: typeof fetch, url: string, init: RequestInit, ms: number) {
  const ctrl = new AbortController();
  const outer = init.signal as AbortSignal | undefined;
  const onAbort = () => ctrl.abort();
  if (outer?.aborted) ctrl.abort();
  outer?.addEventListener("abort", onAbort, { once: true });
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await f(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
    outer?.removeEventListener("abort", onAbort);
  }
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

  if (isRead) {
    let lastErr: unknown = null;
    const ordered = [...cands.filter((b) => !c.isDown(b)), ...cands.filter((b) => c.isDown(b))];
    for (let i = 0; i < ordered.length; i++) {
      const b = ordered[i];
      try {
        const r = await withTimeout(f, b + path, init, CASCADE_READ_TIMEOUT_MS);
        if (RETRYABLE.has(r.status) && i < ordered.length - 1) {
          c.markDown(b);
          continue;
        }
        if (!RETRYABLE.has(r.status)) c.markUp(b);
        return r;
      } catch (e) {
        if (callerAborted()) throw e;
        c.markDown(b);
        lastErr = e;
      }
    }
    throw lastErr ?? new TypeError("Failed to fetch");
  }

  // Запись/POST: выбираем проверенный маршрут ДО отправки, затем одна попытка.
  let chosen: string | null = null;
  for (const b of cands) {
    if (c.isDown(b)) continue;
    if (c.isVerified(b) || (await c.probe(b))) {
      chosen = b;
      c.markUp(b);
      break;
    }
    c.markDown(b);
  }
  if (!chosen) throw new TypeError("Failed to fetch (нет доступного маршрута для отправки)");
  try {
    return await withTimeout(f, chosen + path, init, CASCADE_WRITE_HEADERS_TIMEOUT_MS);
  } catch (e) {
    // Результат неизвестен — НЕ повторяем; следующий запрос выберет другой маршрут.
    if (!callerAborted()) c.markDown(chosen);
    throw e;
  }
}

// ---------- Подключение в браузере (только официальные preview-хосты) ----------

/** Боевые адреса: каскад без тестового режима и без плашки. */
export const PRODUCTION_CASCADE_HOSTS = new Set(["tarusin.pro", "www.tarusin.pro"]);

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
  const c = createCascade({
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
  return true;
}
