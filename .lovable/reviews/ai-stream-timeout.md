# Исправление подтверждённого обрыва ИИ-ответа

В браузере воспроизведена отмена ответа, который должен прийти через 31 секунду: `AbortError` через 30 003 мс, отправка ровно одна. Это подтверждает ошибку клиентского ограничения, но не доказывает отсутствие отдельного ограничения у шлюза.

## Первый этап — только подтверждённая причина

Исключить из общего 30-секундного ограничения **только POST к точным адресам `ai-chat` и `ai-council`**. Остановка пользователем остаётся рабочей. Выбор адреса, проверки доступности, остальные ограничения и правило одной отправки не меняются.

Изменяемый рабочий файл: `src/lib/cascadeRoutes.ts`.
Новый файл проверки: `src/test/cascadeAiStream.test.ts`.

```diff
--- a/src/lib/cascadeRoutes.ts
+++ b/src/lib/cascadeRoutes.ts
@@
   const startedAt = c.now();
   try {
-    const r = await withTimeout(f, chosen + path, init, CASCADE_WRITE_HEADERS_TIMEOUT_MS);
+    const isAiStream = method === "POST" && /^\/functions\/v1\/(?:ai-chat|ai-council)(?:\?|$)/.test(path);
+    const r = isAiStream
+      ? await f(chosen + path, init)
+      : await withTimeout(f, chosen + path, init, CASCADE_WRITE_HEADERS_TIMEOUT_MS);
     if (!RETRYABLE.has(r.status)) c.markUp(chosen, "send", startedAt);
     return r;
```

```diff
--- /dev/null
+++ b/src/test/cascadeAiStream.test.ts
@@
+import { afterEach, describe, expect, it, vi } from "vitest";
+import { cascadeFetch, createCascade } from "@/lib/cascadeRoutes";
+
+const makeCascade = () => createCascade({ probe: async () => true, disabled: () => new Set() });
+
+function delayedResponse(delay: number) {
+  return vi.fn<typeof fetch>((_input, init) => new Promise<Response>((resolve, reject) => {
+    const signal = init?.signal;
+    const abort = () => {
+      clearTimeout(timer);
+      reject(new DOMException("Aborted", "AbortError"));
+    };
+    const timer = setTimeout(() => {
+      signal?.removeEventListener("abort", abort);
+      resolve(new Response("data: test\n\n", { headers: { "Content-Type": "text/event-stream" } }));
+    }, delay);
+    if (signal?.aborted) abort();
+    else signal?.addEventListener("abort", abort, { once: true });
+  }));
+}
+
+afterEach(() => vi.useRealTimers());
+
+describe("ожидание ИИ-потока без повторной отправки", () => {
+  it.each(["ai-chat", "ai-council"])("%s принимает ответ после 30 секунд ровно одной отправкой", async (name) => {
+    vi.useFakeTimers();
+    const fetcher = delayedResponse(31_000);
+    const response = cascadeFetch(makeCascade(), fetcher, `/functions/v1/${name}`, { method: "POST", body: "{}" });
+    await vi.advanceTimersByTimeAsync(31_000);
+    expect((await response).status).toBe(200);
+    expect(fetcher).toHaveBeenCalledTimes(1);
+  });
+
+  it("явная остановка отменяет ИИ-запрос без повтора", async () => {
+    vi.useFakeTimers();
+    const controller = new AbortController();
+    const fetcher = delayedResponse(31_000);
+    const response = cascadeFetch(makeCascade(), fetcher, "/functions/v1/ai-chat", { method: "POST", body: "{}", signal: controller.signal });
+    const rejected = expect(response).rejects.toMatchObject({ name: "AbortError" });
+    await vi.advanceTimersByTimeAsync(1_000);
+    controller.abort();
+    await rejected;
+    expect(fetcher).toHaveBeenCalledTimes(1);
+  });
+
+  it.each(["/rest/v1/ai_messages", "/functions/v1/ai-chat-extra"])("%s сохраняет ограничение 30 секунд и одну отправку", async (path) => {
+    vi.useFakeTimers();
+    const fetcher = delayedResponse(31_000);
+    const response = cascadeFetch(makeCascade(), fetcher, path, { method: "POST", body: "{}" });
+    const rejected = expect(response).rejects.toMatchObject({ name: "AbortError" });
+    await vi.advanceTimersByTimeAsync(30_000);
+    await rejected;
+    expect(fetcher).toHaveBeenCalledTimes(1);
+  });
+});
```

## Проверка после согласования

- Выполнить новые проверки и существующие проверки каскада.
- Повторить браузерное воспроизведение: ответ через 31 секунду должен завершиться, отправка должна остаться одна.
- Проверить реальный поток под авторизованной учётной записью без документов пациента; платный новый запрос не повторять автоматически.
- Отдельно проверить консилиум: его серверные ограничения 32/62 секунды и недоступная резервная модель — самостоятельные причины, этим diff не исправляются. Любое дополнительное исправление согласовать отдельным точным diff.

Пакетный анализ, модели, данные пациентов, Vite, CORS, `backendFailover.ts`, маршруты и публикация не меняются. Пока ожидается согласование, рабочий код не изменён. Ускорение каталогов моделей остаётся отложенным.
