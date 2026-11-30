# Резерв api-reserve.tarusin.pro — diff v2 (не применён)

## 1. `.env.production`
```diff
-# VITE_BACKEND_ALT_URL=
+VITE_BACKEND_ALT_URL=https://api-reserve.tarusin.pro
```

## 2. `src/lib/backendFailover.ts` (только блок window.fetch)
```diff
+const READ_TIMEOUT_MS = 20000;
+
+/** Таймаут только до получения заголовков ответа; сигнал вызывающего кода сохраняется. */
+async function fetchWithTimeout(f: typeof fetch, input: any, init: RequestInit | undefined, ms: number) {
+  const ctrl = new AbortController();
+  const outer = init?.signal as AbortSignal | undefined;
+  const onAbort = () => ctrl.abort();
+  outer?.addEventListener("abort", onAbort, { once: true });
+  const timer = setTimeout(() => ctrl.abort(), ms);
+  try {
+    return await f(input, { ...init, signal: ctrl.signal });
+  } finally {
+    clearTimeout(timer);
+    outer?.removeEventListener("abort", onAbort);
+  }
+}
 ...
-    const retryable = isBackend && hasAlternativeRoutes && isRead;
+    const retryable = isBackend && hasAlternativeRoutes && isRead;
+    // Запись: повтор через резерв ТОЛЬКО при сетевой ошибке (ответа нет вообще).
+    // Любой HTTP-ответ, включая 4xx и 5xx, возвращается как есть.
+    const writeRetryable = isBackend && hasAlternativeRoutes && !isRead
+      && !(typeof Request !== "undefined" && input instanceof Request); // тело Request нельзя отправить дважды
 ...
-      const resp = await originalFetch(withUrl(input, url) as any, init);
+      const resp = isRead && retryable
+        ? await fetchWithTimeout(originalFetch, withUrl(input, url), init, READ_TIMEOUT_MS)
+        : await originalFetch(withUrl(input, url) as any, init);
 ...
       if (retryable) { ...как было... }
+      if (writeRetryable) {
+        const reserve = routeManager.getAlternatives()[0];
+        if (reserve) return originalFetch(withUrl(input, rebaseUrl(url, reserve)) as any, init);
+      }
       throw e;
```

## Поведение
- Чтение: сетевая ошибка или нет ответа 20 с → один повтор через api-reserve, резерв становится активным; 4xx не переключают.
- Запись/загрузка/вход: сначала всегда api2; при сетевой ошибке — один повтор через api-reserve. Таймаут на запись НЕ ставлю: большие загрузки длятся дольше 20 с, а оборванная по таймауту запись могла уже дойти до сервера → дубль.
- Риск: при обрыве связи уже после отправки запись может продублироваться (редко, но возможно).
- WebSocket остаётся на api2 (браузерный перехват на WS не действует).
- Тесты: добавлю в `src/test/backendFailover.test.ts` — запись при сетевой ошибке уходит на резерв; 4xx не переключает; чтение по таймауту уходит на резерв.
- Правило в AGENTS.md и mem://constraints/production-routing обновлю.
