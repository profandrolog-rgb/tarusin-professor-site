// Единая точка расчёта адресов бэкенда.
//
// Ситуация: домены Supabase (*.supabase.co) избирательно блокируются в РФ на
// уровне ТСПУ/DPI — TCP-соединение открывается, но TLS-сессия «зависает».
// Поэтому и браузеры посетителей, и сервер сборки должны ходить через прокси,
// который стоит НЕ в России (VPS в зарубежной локации или Cloudflare Worker).
//
// Переменные окружения:
//   VITE_SUPABASE_URL           — основной адрес (например, https://api.tarusin.pro)
//   VITE_SUPABASE_PROXY_URL     — явный production override для управляемого Lovable URL;
//                                 при наличии предпочитается перед VITE_SUPABASE_URL
//   VITE_BACKEND_WRITE_URL      — прямой адрес для POST/PUT/PATCH/DELETE и загрузок
//   VITE_BACKEND_FALLBACK_URL   — резервный прокси (можно перечислить несколько через запятую)
//   VITE_SUPABASE_BUILD_URL     — адрес, используемый при SSG-сборке (Node на сервере сборки)
//   VITE_SUPABASE_PROJECT_ID    — из него собирается прямой адрес Supabase (последний кандидат)

// Защита замка сессии ставится до создания клиента (клиент импортирует этот модуль).
import "./sessionLockRecovery";

const stripSlash = (url: string) => url.replace(/\/$/, "");

const env = import.meta.env as Record<string, string | undefined>;

export const PROJECT_ID = env.VITE_SUPABASE_PROJECT_ID;

/**
 * Прямой адрес Supabase. В РФ блокируется на уровне TLS, поэтому по умолчанию
 * НЕ используется ни как резерв, ни при сборке — только если явно разрешено
 * переменной VITE_ALLOW_DIRECT_SUPABASE=true.
 */
export const DIRECT_BASE = PROJECT_ID ? `https://${PROJECT_ID}.supabase.co` : "";

/** Разрешён ли прямой домен Supabase как путь обхода (по умолчанию — нет). */
export const ALLOW_DIRECT = String(env.VITE_ALLOW_DIRECT_SUPABASE ?? "").toLowerCase() === "true";

/** Основной адрес, которым пользуется supabase-js (прокси, предпочитая VITE_SUPABASE_PROXY_URL). */
export const PRIMARY_BASE = stripSlash(env.VITE_SUPABASE_PROXY_URL || env.VITE_SUPABASE_URL || "");

/**
 * Маршрут для изменяющих запросов. В production это тот же PRIMARY_BASE:
 * Cloudflare Worker отправляет изменения только на основной Минск и никогда
 * не передаёт их read-only резервам.
 */
export const WRITE_BASE = stripSlash(
  env.VITE_BACKEND_WRITE_URL || env.VITE_SUPABASE_URL || PRIMARY_BASE,
);

/**
 * Lovable embeds the application in a separate preview hostname.  The
 * preview must use the German proxy (api3), even when the build injected the
 * production api2 URL into VITE_SUPABASE_URL.  Keep production and local
 * development on the configured primary route.
 */
export const isLovablePreviewHost = (): boolean => {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname.toLowerCase();
  return host.endsWith(".lovable.app") || host.endsWith(".lovableproject.com");
};

/**
 * Дополнительные равнозначные прокси к ТОМУ ЖЕ проекту Supabase
 * (VITE_BACKEND_ALT_URL, через запятую). Используются менеджером маршрутов
 * (src/lib/backendRouteManager.ts) как альтернатива основному адресу.
 * Прямой *.supabase.co здесь НЕ участвует.
 */
export const ALT_BASES: string[] = Array.from(
  new Set(
    (env.VITE_BACKEND_ALT_URL ?? "")
      .split(",")
      .map((s) => stripSlash(s.trim()))
      .filter(Boolean),
  ),
).filter((base) => base !== PRIMARY_BASE);

/** Все допустимые рабочие маршруты: основной первым (он же безопасный default). */
export const ROUTE_BASES: string[] = [PRIMARY_BASE, ...ALT_BASES].filter(Boolean);

/**
 * Адреса, которые могли быть зашиты в старых экранах до появления единой
 * прокси-точки. Любой запрос к ним в браузере должен быть переписан на
 * активный маршрут, иначе отдельные парсеры/оркестраторы обходят прокси.
 */
const LEGACY_BASES = Array.from(new Set([
  stripSlash(env.VITE_SUPABASE_URL || ""),
  DIRECT_BASE,
].filter(Boolean))).filter((base) => base !== PRIMARY_BASE);

/** Все известные базы бэкенда (рабочие маршруты + устаревшие/прямые). */
const KNOWN_BASES = Array.from(
  new Set([...ROUTE_BASES, WRITE_BASE, ...LEGACY_BASES].filter(Boolean)),
);

/** Переписать URL любого известного адреса бэкенда на указанный маршрут. */
export const rebaseUrl = (url: string, target: string): string => {
  if (!target) return url;
  const known = KNOWN_BASES.find((base) => base !== target && (url === base || url.startsWith(`${base}/`)));
  return known ? target + url.slice(known.length) : url;
};

/** Перевести старый/прямой URL бэкенда на основной прокси (или на указанный маршрут). */
export const normalizeBackendUrl = (url: string, target: string = PRIMARY_BASE): string => {
  if (!PRIMARY_BASE) return url;
  return rebaseUrl(url, target || PRIMARY_BASE);
};


/**
 * Кандидаты обхода в порядке приоритета: только прокси из env. Прямой домен
 * Supabase добавляется исключительно при VITE_ALLOW_DIRECT_SUPABASE=true.
 */
export const FALLBACK_BASES: string[] = (() => {
  const configured = (env.VITE_BACKEND_FALLBACK_URL ?? "")
    .split(",")
    .map((s) => stripSlash(s.trim()))
    .filter(Boolean);

  const all = [...configured, ...(ALLOW_DIRECT ? [DIRECT_BASE] : [])].filter(Boolean);
  return Array.from(new Set(all)).filter((base) => base !== PRIMARY_BASE);
})();

/**
 * Адрес для SSG-сборки (Node). Сборка идёт на сервере в РФ, поэтому прямой
 * адрес Supabase там может быть недоступен: сначала берём явный build-URL,
 * затем резервный прокси, затем основной, и лишь потом прямой домен.
 */
export const BUILD_BASE: string =
  stripSlash(env.VITE_SUPABASE_BUILD_URL ?? "") ||
  FALLBACK_BASES.find((base) => base !== DIRECT_BASE) ||
  PRIMARY_BASE ||
  (ALLOW_DIRECT ? DIRECT_BASE : "");

export const runtimeBackendBase = (): string => PRIMARY_BASE || BUILD_BASE;

/** Базовый адрес для загрузчиков: BUILD_BASE при пререндере, PRIMARY_BASE в браузере. */
export const loaderBase = (): string =>
  typeof window === "undefined" ? BUILD_BASE || PRIMARY_BASE : runtimeBackendBase();

/** Переписать URL с основного адреса на кандидата обхода. */
export const swapBase = (url: string, base: string): string | null => {
  if (!base) return null;
  const source = KNOWN_BASES.find((known) => known !== base && (url === known || url.startsWith(`${known}/`)));
  return source ? base + url.slice(source.length) : null;
};
