// Маршрутизация запросов к бэкенду через активный прокси.
//
// Правила (сознательно консервативные):
//  • GET/HEAD переписываются на АКТИВНЫЙ read-маршрут (по умолчанию — api2);
//  • запросы /auth/v1/* и /storage/v1/* идут через PRIMARY_BASE
//    (api2 → основной Минск), чтобы вход, сессия и загрузка файлов не
//    зависели от прямой доступности api3;
//  • остальные POST/PUT/PATCH/DELETE переписываются на прямой WRITE_BASE (api3);
//  • рабочие запросы НЕ обрываются таймаутами — таймаут есть только у probe
//    в src/lib/backendRouteManager.ts;
//  • ровно один повтор — только для GET/HEAD и только при сетевой ошибке
//    или 502/503/504. Записи (POST/PATCH/PUT/DELETE) не повторяются никогда,
//    чтобы не создавать дубли;
//  • 401/403 — это ответ приложения, а не отказ маршрута;
//  • после успешного GET/HEAD через запасной маршрут он становится активным.
//
// Realtime/WebSocket остаётся на адресе, с которым создан supabase-клиент
// (VITE_SUPABASE_PROXY_URL): перехват fetch на WS не действует.

import { PRIMARY_BASE, ROUTE_BASES, WRITE_BASE, rebaseUrl } from "./backendEndpoints";
import { routeManager, hasAlternativeRoutes } from "./backendRouteManager";

const RETRYABLE_STATUS = new Set([502, 503, 504]);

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

  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = requestMethod(input, init);
    const isRead = method === "GET" || method === "HEAD";
    const active = routeManager.getActive();
    const raw = requestUrl(input);
    const isAuthRequest = raw.includes("/auth/v1/");
    const isStorageRequest = raw.includes("/storage/v1/");
    // Любой известный backend-host приводим к маршруту нужного типа. Это
    // критично для supabase-js: клиент создаётся с api2, но изменяющие запросы
    // должны уйти напрямую на api3, минуя Cloudflare.
    const explicit = ROUTE_BASES.find((base) => raw === base || raw.startsWith(`${base}/`));
    const target = isAuthRequest || isStorageRequest
      ? PRIMARY_BASE
      : isRead
        ? active
        : WRITE_BASE || active;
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
      const resp = await originalFetch(withUrl(input, url) as any, init);
      if (retryable && RETRYABLE_STATUS.has(resp.status)) {
        if (alt) {
          const retried = await originalFetch(withUrl(input, rebaseUrl(url, alt)) as any, init);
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
      if (isBackend) routeManager.reportFailure(explicit || active);
      if (retryable) {
        if (alt) {
          const retried = await originalFetch(withUrl(input, rebaseUrl(url, alt)) as any, init);
          if (retried.ok) routeManager.reportSuccess(alt);
          return retried;
        }
      }
      throw e;
    }
  };
}
