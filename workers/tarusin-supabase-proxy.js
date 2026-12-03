// Production source for the Cloudflare Worker bound to api2.tarusin.pro.
//
// Invariants:
// - browser traffic always enters through api2;
// - WebSocket and every state-changing request go only to primary Minsk;
// - only ordinary GET/HEAD requests may fail over to read-only proxies.

// Только HTTPS: запросы несут токен врача (Authorization) и данные пациентов.
// Резервы по http:// (порт 2052) отключены до выпуска на них сертификатов.
// Перед публикацией Worker убедиться, что https://api-ams… и https://api-nue…
// отвечают на /auth/v1/health с валидным сертификатом.
const ORIGINS = [
  { name: "minsk", url: "https://api3.tarusin.pro" },
  { name: "amsterdam", url: "https://api-ams.tarusin.pro" },
  { name: "nuremberg", url: "https://api-nue.tarusin.pro" },
  // { name: "ashburn", url: "https://<имя-с-сертификатом>" },  // был http://216.144.235.9:2052
  // { name: "seattle", url: "https://<имя-с-сертификатом>" },  // был http://23.94.211.69:2052
];

// Время ожидания заголовков от одного источника при чтении: без него
// Cloudflare ждёт до ~100 с на каждый из источников по очереди.
const READ_ATTEMPT_TIMEOUT_MS = 8000;

const RETRYABLE_STATUS = new Set([502, 503, 504, 520, 521, 522, 523, 524]);

function corsHeaders(request) {
  const headers = new Headers();
  headers.set("Access-Control-Allow-Origin", request.headers.get("Origin") || "*");
  headers.set(
    "Access-Control-Allow-Headers",
    request.headers.get("Access-Control-Request-Headers") ||
      "authorization,apikey,content-type,x-client-info",
  );
  headers.set("Access-Control-Allow-Methods", "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS");
  headers.set("Access-Control-Max-Age", "86400");
  headers.set("Vary", "Origin");
  return headers;
}

function upstreamRequest(request, origin) {
  const target = new URL(request.url);
  const base = new URL(origin.url);
  target.protocol = base.protocol;
  target.hostname = base.hostname;
  target.port = base.port;
  return new Request(target.toString(), request);
}

function withMetadata(response, request, route, attempts) {
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of corsHeaders(request)) headers.set(key, value);
  headers.set("X-Tarusin-Route", route);
  headers.set("X-Tarusin-Attempts", String(attempts));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const method = request.method.toUpperCase();
    const isRead = method === "GET" || method === "HEAD";
    const isWebSocket =
      (request.headers.get("Upgrade") || "").toLowerCase() === "websocket";
    const candidates = isWebSocket || !isRead ? [ORIGINS[0]] : ORIGINS;
    let lastResponse = null;
    let lastError = null;

    for (let index = 0; index < candidates.length; index += 1) {
      const origin = candidates[index];
      try {
        const response = await fetch(
          upstreamRequest(request, origin),
          isRead && !isWebSocket ? { signal: AbortSignal.timeout(READ_ATTEMPT_TIMEOUT_MS) } : undefined,
        );
        if (isWebSocket) return response;

        // Отброшенный ответ предыдущего источника закрываем, чтобы не держать соединение.
        if (lastResponse) lastResponse.body?.cancel().catch(() => {});
        lastResponse = response;
        const shouldRetry =
          isRead &&
          RETRYABLE_STATUS.has(response.status) &&
          index + 1 < candidates.length;
        if (shouldRetry) {
          console.warn(
            JSON.stringify({ route: origin.name, status: response.status, action: "failover" }),
          );
          continue;
        }

        console.log(
          JSON.stringify({ route: origin.name, attempts: index + 1, status: response.status, method }),
        );
        return withMetadata(response, request, origin.name, index + 1);
      } catch (error) {
        lastError = error;
        console.warn(
          JSON.stringify({
            route: origin.name,
            error: String(error),
            action: index + 1 < candidates.length ? "failover" : "failed",
          }),
        );
      }
    }

    if (lastResponse) {
      return withMetadata(
        lastResponse,
        request,
        candidates[candidates.length - 1].name,
        candidates.length,
      );
    }

    const headers = corsHeaders(request);
    headers.set("Content-Type", "application/json; charset=utf-8");
    headers.set("X-Tarusin-Route", "unavailable");
    return new Response(
      JSON.stringify({
        error: "All upstream routes are unavailable",
        detail: String(lastError || "unknown error"),
      }),
      { status: 503, headers },
    );
  },
};
