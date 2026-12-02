// Маршрутизация запросов к бэкенду через активный прокси.
//
// Правила (сознательно консервативные):
//  • GET/HEAD переписываются на АКТИВНЫЙ read-маршрут (по умолчанию — api2);
//  • все POST/PUT/PATCH/DELETE идут через PRIMARY_BASE (api2 → основной
//    Минск). Worker не отправляет изменяющие запросы на read-only резервы;
//  • браузер никогда не зависит от прямой доступности api3;
//  • рабочие запросы НЕ обрываются таймаутами — таймаут есть только у probe
//    в src/lib/backendRouteManager.ts;
//  • ровно один повтор — только для GET/HEAD и только при сетевой ошибке
//    или 502/503/504. Записи (POST/PATCH/PUT/DELETE) не повторяются никогда,
//    чтобы не создавать дубли;
//  • 401/403 — это ответ приложения, а не отказ маршрута;
//  • после успешного GET/HEAD через запасной маршрут он становится активным.
//
// Realtime/WebSocket переключается отдельно: src/lib/realtimeFailover.ts.

import { PRIMARY_BASE, ROUTE_BASES, rebaseUrl } from "./backendEndpoints";
import { routeManager, hasAlternativeRoutes, RECOVERY_PROBE_INTERVAL_MS } from "./backendRouteManager";
import { installRealtimeFailover, isRealtimeHealthy } from "./realtimeFailover";
import { installCascade } from "./cascadeRoutes";

const RETRYABLE_STATUS = new Set([502, 503, 504]);
const READ_TIMEOUT_MS = 8000;

/** Таймаут чтения до получения заголовков ответа; сигнал вызывающего кода сохраняется. */
async function fetchWithTimeout(f: typeof fetch, input: any, init: RequestInit | undefined, ms: number) {
  const ctrl = new AbortController();
  const outer = (init?.signal ?? (typeof Request !== "undefined" && input instanceof Request ? input.signal : undefined)) as AbortSignal | undefined;
  const onAbort = () => ctrl.abort();
  if (outer?.aborted) ctrl.abort();
  outer?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await f(input, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onAbort);
  }
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  const m = init?.method || (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET");
  return (m || "GET").toUpperCase();
}

/** Сохранить параметры Request при переписывании только его backend-host. */
function withUrl(input: RequestInfo | URL, url: string): RequestInfo | URL {
  if (requestUrl(input) === url) return input;
  if (typeof Request !== "undefined" && input instanceof Request) {
    return new Request(url, input);
  }
  return url;
}

export function installBackendFailover() {
  // Пререндер (vite-react-ssg) выполняет модуль в Node: window/fetch может
  // отсутствовать — любые обращения делаем только в браузере.
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (typeof window.fetch !== "function") return;
  if ((window as any).__backendFailoverInstalled) return;
  (window as any).__backendFailoverInstalled = true;
  if (!PRIMARY_BASE) return;

  // Только официальный preview: последовательный каскад api2 → Яндекс 1 → Яндекс 2.
  if (installCascade(
    [PRIMARY_BASE, ...ROUTE_BASES, import.meta.env.VITE_SUPABASE_URL as string, import.meta.env.VITE_SUPABASE_PROJECT_ID ? `https://${import.meta.env.VITE_SUPABASE_PROJECT_ID}.supabase.co` : "", "https://api3.tarusin.pro", "https://api-reserve.tarusin.pro"],
    (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string) ?? "",
  )) return;

  const originalFetch = window.fetch.bind(window);

  if (hasAlternativeRoutes) {
    // Автоматическая проверка: на резерве или при оборванном Realtime —
    // каждые 30 с; возврат на api2 после трёх успешных проверок подряд.
    window.setInterval(() => {
      if (routeManager.getActive() !== PRIMARY_BASE || !isRealtimeHealthy()) void routeManager.probeNow();
    }, RECOVERY_PROBE_INTERVAL_MS);
    installRealtimeFailover();
  }

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = requestMethod(input, init);
    const isRead = method === "GET" || method === "HEAD";
    const active = routeManager.getActive();
    const raw = requestUrl(input);
    // Любой известный backend-host приводим к маршруту нужного типа. Это
    // критично для supabase-js: клиент создаётся с api2, но изменяющие запросы
    // должны уйти напрямую на api3, минуя Cloudflare.
    const explicit = ROUTE_BASES.find((base) => raw === base || raw.startsWith(`${base}/`));
    // Запись идёт на активный маршрут: api2, пока он не отказал; после сетевого
    // отказа api2 — на резерв. Сама запись НИКОГДА не повторяется (нет дублей).
    const target = isRead ? active : (hasAlternativeRoutes ? active : PRIMARY_BASE);
    const url = rebaseUrl(raw, target);
    const isBackend = Boolean(explicit) || url !== raw || url.startsWith(target);


    if (isBackend && hasAlternativeRoutes) {
      // Фоновая диагностика: не чаще одного цикла в 5 минут на вкладку.
      void routeManager.maybeProbe();
    }

    const retryable = isBackend && hasAlternativeRoutes && isRead;

    // Кандидата фиксируем ДО возможного reportFailure, иначе после смены
    // активного маршрута «альтернативой» станет только что отказавший адрес.
    const alt = retryable ? routeManager.getAlternatives()[0] || null : null;

    try {
      const resp = retryable
        ? await fetchWithTimeout(originalFetch, withUrl(input, url), init, READ_TIMEOUT_MS)
        : await originalFetch(withUrl(input, url) as any, init);
      if (retryable && RETRYABLE_STATUS.has(resp.status)) {
        if (alt) {
          const retried = await fetchWithTimeout(originalFetch, withUrl(input, rebaseUrl(url, alt)), init, READ_TIMEOUT_MS);
          if (retried.ok) routeManager.reportSuccess(alt);
          return retried;
        }
      }
      return resp;
    } catch (e) {
      // Отмена запроса вызывающим кодом (AbortController, гонка маршрутов входа)
      // — не сбой маршрута: не помечаем адрес нерабочим и не повторяем запрос
      // с уже отменённым signal (иначе браузер бросает «signal is aborted without reason»).
      if ((init?.signal as AbortSignal | undefined)?.aborted) throw e;
      if (isBackend) routeManager.reportFailure(target);
      if (retryable) {
        if (alt) {
          const retried = await fetchWithTimeout(originalFetch, withUrl(input, rebaseUrl(url, alt)), init, READ_TIMEOUT_MS);
          if (retried.ok) routeManager.reportSuccess(alt);
          return retried;
        }
      }
      throw e;
    }
  };
}
