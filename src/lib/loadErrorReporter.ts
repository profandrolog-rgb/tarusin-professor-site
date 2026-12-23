/**
 * Счётчик сбоев загрузки сайта у посетителей (client_load_errors).
 * Без IP, email, user_id, query string и hash. Отправка — обычный insert
 * через supabase-клиент (идёт штатным каскадом маршрутов).
 */
export type LoadErrorKind = "dynamic_import" | "script" | "stylesheet" | "image" | "route_boundary";

export interface LoadErrorRecord {
  page_path: string;
  asset_url: string | null;
  error_kind: LoadErrorKind;
  message: string | null;
  browser: string | null;
  effective_type: string | null;
  time_zone: string | null;
  is_signed_in: boolean;
}

type Sender = (rec: LoadErrorRecord) => Promise<boolean>;

export const MAX_PER_SESSION = 10;
const PENDING_KEY = "tarusin:pending-load-errors";

export const CHUNK_ERROR_PATTERNS = [
  "Failed to fetch dynamically imported module",
  "Importing a module script failed",
  "error loading dynamically imported module",
  "Loading chunk",
  "Unable to preload CSS",
];

export function isChunkErrorMessage(msg: unknown): boolean {
  const s = typeof msg === "string" ? msg : "";
  return CHUNK_ERROR_PATTERNS.some((p) => s.includes(p));
}

const cut = (s: string | null | undefined, n: number) => (s ? s.slice(0, n) : null);

/** Только origin+path, без query/hash. */
export function stripUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw, typeof location !== "undefined" ? location.href : "http://x");
    return cut(u.origin + u.pathname, 500);
  } catch {
    return cut(raw.split(/[?#]/)[0], 500);
  }
}

export function parseBrowser(ua: string): string | null {
  const rules: [RegExp, string][] = [
    [/YaBrowser\/([\d]+)/, "Yandex"],
    [/Edg\/([\d]+)/, "Edge"],
    [/OPR\/([\d]+)/, "Opera"],
    [/Firefox\/([\d]+)/, "Firefox"],
    [/Chrome\/([\d]+)/, "Chrome"],
    [/Version\/([\d]+).*Safari/, "Safari"],
  ];
  for (const [re, name] of rules) {
    const m = ua.match(re);
    if (m) return cut(`${name} ${m[1]}`, 120);
  }
  return null;
}

/**
 * Поисковые роботы и автоматические браузеры бросают тяжёлые файлы на полпути,
 * и это попадает в отчёт как «сбой». Метка в поле browser отделяет их от людей
 * («bot:Googlebot Chrome 158»); тот же список — в bootWatchdog.ts.
 */
export const BOT_UA_RE = /(Googlebot|Google-InspectionTool|AdsBot-Google|Mediapartners-Google|bingbot|BingPreview|YandexBot|YandexRenderResourcesBot|YandexMobileBot|Yandex[A-Za-z]*Bot|DuckDuckBot|Baiduspider|Applebot|PetalBot|SemrushBot|AhrefsBot|MJ12bot|DotBot|Bytespider|GPTBot|ClaudeBot|PerplexityBot|facebookexternalhit|HeadlessChrome|Lighthouse|PTST|bot\/|crawler|spider)/i;

export function botLabel(ua: string, webdriver: boolean): string | null {
  const m = ua.match(BOT_UA_RE);
  if (m) return m[1];
  return webdriver ? "webdriver" : null;
}

function extractAssetFromMessage(msg: string): string | null {
  const m = msg.match(/https?:\/\/[^\s'")]+|\/assets\/[^\s'")]+/);
  return m ? stripUrl(m[0]) : null;
}

function isSignedIn(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || "";
      if (/^sb-.*-auth-token$/.test(k) && localStorage.getItem(k)) return true;
    }
  } catch { /* ignore */ }
  return false;
}

export function browserField(ua: string, webdriver: boolean): string | null {
  const name = parseBrowser(ua);
  const bot = botLabel(ua, webdriver);
  return bot ? cut(`bot:${bot}${name ? " " + name : ""}`, 120) : name;
}

export function buildRecord(kind: LoadErrorKind, assetUrl: string | null, message: string | null): LoadErrorRecord {
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: { effectiveType?: string } }) : undefined;
  let tz: string | null = null;
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { /* ignore */ }
  return {
    page_path: cut(typeof location !== "undefined" ? location.pathname : "/", 300) || "/",
    asset_url: stripUrl(assetUrl),
    error_kind: kind,
    message: cut(message, 300),
    browser: nav ? browserField(nav.userAgent || "", nav.webdriver === true) : null,
    effective_type: cut(nav?.connection?.effectiveType ?? null, 20),
    time_zone: cut(tz, 64),
    is_signed_in: isSignedIn(),
  };
}

function readPending(): LoadErrorRecord[] {
  try {
    const v = JSON.parse(localStorage.getItem(PENDING_KEY) || "[]");
    return Array.isArray(v) ? v.slice(0, MAX_PER_SESSION) : [];
  } catch { return []; }
}
function writePending(list: LoadErrorRecord[]) {
  try {
    if (list.length) localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-MAX_PER_SESSION)));
    else localStorage.removeItem(PENDING_KEY);
  } catch { /* ignore */ }
}

export function createReporter(send: Sender) {
  const seen = new Set<string>();
  let count = 0;

  const deliver = async (rec: LoadErrorRecord) => {
    let ok = false;
    if (typeof navigator === "undefined" || navigator.onLine !== false) {
      try { ok = await send(rec); } catch { ok = false; }
    }
    if (!ok) writePending([...readPending(), rec]);
  };

  const report = (kind: LoadErrorKind, assetUrl: string | null, message: string | null): boolean => {
    if (count >= MAX_PER_SESSION) return false;
    const rec = buildRecord(kind, assetUrl, message);
    const key = rec.asset_url ?? `${kind}:${rec.message ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    count++;
    void deliver(rec);
    return true;
  };

  /** Одна попытка отправить сохранённые записи; неудачные остаются. */
  const flushPending = async () => {
    const list = readPending();
    if (!list.length) return;
    writePending([]);
    const failed: LoadErrorRecord[] = [];
    for (const rec of list) {
      let ok = false;
      try { ok = await send(rec); } catch { ok = false; }
      if (!ok) failed.push(rec);
    }
    if (failed.length) writePending([...readPending(), ...failed]);
  };

  const reportChunkError = (err: unknown, kind: LoadErrorKind = "dynamic_import") => {
    const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
    if (!isChunkErrorMessage(msg)) return false;
    return report(kind, extractAssetFromMessage(msg), msg);
  };

  return { report, reportChunkError, flushPending };
}

let active: ReturnType<typeof createReporter> | null = null;

/** Для RouteErrorBoundary; без установленного сборщика ничего не делает. */
export function reportRouteBoundaryError(err: unknown) {
  active?.reportChunkError(err, "route_boundary");
}

const ASSET_RE = /\/(assets|storage)\//;

export function installLoadErrorReporter(send: Sender) {
  if (typeof window === "undefined" || active) return active;
  const r = createReporter(send);
  active = r;

  window.addEventListener("error", (e) => {
    const t = e.target as HTMLElement | null;
    if (!t || t === (window as unknown)) return;
    let url = "";
    let kind: LoadErrorKind | null = null;
    if (t instanceof HTMLScriptElement) { url = t.src; kind = "script"; }
    else if (t instanceof HTMLLinkElement && /stylesheet/i.test(t.rel)) { url = t.href; kind = "stylesheet"; }
    else if (t instanceof HTMLImageElement) { url = t.currentSrc || t.src; kind = "image"; }
    if (kind && url && ASSET_RE.test(url)) r.report(kind, url, `${kind} load failed`);
  }, true);

  window.addEventListener("unhandledrejection", (e) => { r.reportChunkError(e.reason); });
  window.addEventListener("vite:preloadError", (e) => {
    r.reportChunkError((e as Event & { payload?: unknown }).payload);
  });

  void r.flushPending();
  return r;
}
