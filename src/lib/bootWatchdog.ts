/// <reference lib="dom" />
/**
 * Сторож загрузки основного бандла. Встраивается inline в <head> index.html
 * (плагин boot-watchdog в vite.config.ts), поэтому написан на ES5 без
 * зависимостей: срабатывает, даже если app-*.js/css не загрузился и main.tsx
 * не выполнился. Записи — формат LoadErrorRecord, ключ pending — как в
 * loadErrorReporter.ts (PENDING_KEY), чтобы штатный flushPending их отправил.
 */
// Хосты шлюзов совпадают с YANDEX1/YANDEX2 из cascadeRoutes.ts (сверяет тест);
// без импорта, чтобы vite.config.ts не тянул браузерный код каскада.

export interface BootWatchdogConfig {
  key: string;
  hosts: string[];
  timeoutMs: number;
}

export const BOOT_HOSTS = [
  "tarusin.pro",
  "www.tarusin.pro",
  "d5drtco5eisaooth8hcj.ql6wied2.apigw.yandexcloud.net",
  "d5d084paseorkfneq44h.7qsg961h.apigw.yandexcloud.net",
];

/* eslint-disable no-var */
export function installBootWatchdog(cfg: BootWatchdogConfig): () => void {
  // Тот же список, что BOT_UA_RE в loadErrorReporter.ts (сверяет тест).
  var BOT_RE = /(Googlebot|Google-InspectionTool|AdsBot-Google|Mediapartners-Google|bingbot|BingPreview|YandexBot|YandexRenderResourcesBot|YandexMobileBot|Yandex[A-Za-z]*Bot|DuckDuckBot|Baiduspider|Applebot|PetalBot|SemrushBot|AhrefsBot|MJ12bot|DotBot|Bytespider|GPTBot|ClaudeBot|PerplexityBot|facebookexternalhit|HeadlessChrome|Lighthouse|PTST|bot\/|crawler|spider)/i;
  var w = window, d = document, seen: Record<string, number> = {}, n = 0, PK = "tarusin:pending-load-errors";
  var cut = function (s: string | null | undefined, m: number) { return s ? String(s).slice(0, m) : null; };
  var strip = function (u: string) { try { var x = new URL(u, location.href); return cut(x.origin + x.pathname, 500); } catch (e) { return cut(String(u).split(/[?#]/)[0], 500); } };
  var browser = function (ua: string) {
    var r: [RegExp, string][] = [[/YaBrowser\/(\d+)/, "Yandex"], [/Edg\/(\d+)/, "Edge"], [/OPR\/(\d+)/, "Opera"], [/Firefox\/(\d+)/, "Firefox"], [/Chrome\/(\d+)/, "Chrome"], [/Version\/(\d+).*Safari/, "Safari"]];
    var name: string | null = null;
    for (var i = 0; i < r.length; i++) { var m = ua.match(r[i][0]); if (m) { name = r[i][1] + " " + m[1]; break; } }
    var b = ua.match(BOT_RE), bot = b ? b[1] : (navigator.webdriver === true ? "webdriver" : null);
    return cut(bot ? "bot:" + bot + (name ? " " + name : "") : name, 120);
  };
  var signed = function () { try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i) || ""; if (/^sb-.*-auth-token$/.test(k) && localStorage.getItem(k)) return true; } } catch (e) { /* */ } return false; };
  var pend = function (rec: object) { try { var l = JSON.parse(localStorage.getItem(PK) || "[]"); if (!(l instanceof Array)) l = []; l.push(rec); localStorage.setItem(PK, JSON.stringify(l.slice(-10))); } catch (e) { /* */ } };
  var report = function (kind: string, url: string | null, msg: string) {
    var a = url ? strip(url) : null, id = a || kind;
    if (seen[id] || n >= 2) return;
    seen[id] = 1; n++;
    var tz = null, nav = navigator as Navigator & { connection?: { effectiveType?: string } };
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch (e) { /* */ }
    var rec = { page_path: cut(location.pathname, 300) || "/", asset_url: a, error_kind: kind, message: cut(msg, 300), browser: browser(nav.userAgent || ""), effective_type: cut(nav.connection && nav.connection.effectiveType, 20), time_zone: cut(tz, 64), is_signed_in: signed() };
    if (cfg.hosts.indexOf(location.hostname) < 0) return;
    if (navigator.onLine === false || typeof fetch !== "function") { pend(rec); return; }
    try {
      fetch(location.origin + "/rest/v1/client_load_errors", { method: "POST", keepalive: true, headers: { apikey: cfg.key, Authorization: "Bearer " + cfg.key, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(rec) })
        .then(function (r) { if (!r.ok) pend(rec); }, function () { pend(rec); });
    } catch (e) { pend(rec); }
  };
  var timer: ReturnType<typeof setTimeout> | undefined;
  var onErr = function (ev: Event) {
    var t = ev.target as (HTMLScriptElement & HTMLLinkElement) | null;
    if (!t || !t.tagName) return;
    var tag = t.tagName.toLowerCase(), rel = (t.rel || "").toLowerCase(), u = tag === "script" ? t.src : t.href;
    if (!u || u.indexOf("/assets/") < 0) return;
    if (tag === "script" || (tag === "link" && rel === "modulepreload")) report("script", u, "entry load failed");
    else if (tag === "link" && rel === "stylesheet") report("stylesheet", u, "entry load failed");
  };
  w.addEventListener("error", onErr, true);
  var arm = function () {
    timer = setTimeout(function () {
      if ((w as Window & { __TARUSIN_BOOTED__?: boolean }).__TARUSIN_BOOTED__) return;
      var s = d.querySelectorAll('script[type="module"][src]'), src = null;
      for (var i = 0; i < s.length; i++) { var v = (s[i] as HTMLScriptElement).src; if (/\/assets\/app-[^/]*\.js/.test(v)) { src = v; break; } }
      if (!src && s.length) src = (s[0] as HTMLScriptElement).src;
      report("script", src, "entry boot timeout 20s");
    }, cfg.timeoutMs);
  };
  if (d.readyState === "loading") d.addEventListener("DOMContentLoaded", arm); else arm();
  return function () { w.removeEventListener("error", onErr, true); d.removeEventListener("DOMContentLoaded", arm); clearTimeout(timer); };
}

export function bootWatchdogScript(key: string): string {
  return "(" + installBootWatchdog.toString() + ")(" + JSON.stringify({ key: key, hosts: BOOT_HOSTS, timeoutMs: 20000 }) + ");";
}
