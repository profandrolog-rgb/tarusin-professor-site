# Дополнительный diff ИИ-анализа — НЕ применён

Первый подтверждённый этап уже применён отдельно: исключение двух ИИ-потоков из общего ограничения 30 секунд. Здесь предлагаются только дополнительные изменения.

## Объём
- Ожидание чата и консилиума без таймерной отмены; явная кнопка остановки остаётся.
- Сохранение частичного текста в текущем окне при ошибке; завершение по [DONE].
- До восьми участников консилиума, как уже показывает интерфейс; выбранные модели не заменяются.
- Одна попытка создания пакета/загрузки/распознавания; ошибки сохранения списка и запуска видны, одноимённые файлы не перезаписываются.
- Отмена автоматического восстановления с неизвестным исходом; завершённые пакеты не запускаются заново.
- Импорт протокола и анализов получает такое же ожидание ответа без 30-секундной отмены.

## Ограничения этого предложения
Это не гарантия снятия внешнего лимита шлюза и не новая архитектура фоновых задач. Автовосстановление отключается вместо небезопасного параллельного повтора: ручное восстановление зависших пакетов потребует отдельного решения. Автоматическая подмена моделей при ошибках провайдера здесь сохранена как существующее поведение; правила её изменения не согласованы. Клиентские POST/Storage, не перечисленные в исключении, всё ещё имеют общий предел 30 секунд: неизвестный исход не повторяется. Код серверных функций будет автоматически развёрнут при применении, поэтому сейчас он не изменён. Данные, права, выбранные модели, конфигурация и публикация не меняются.

## Проверки после согласования
Проверить медленный ответ, явную остановку, частичный ответ с обрывом, [DONE] без EOF, восемь моделей, отказ сохранения списка и запуска, одноимённые файлы, отсутствие повторной отправки и неприкосновенность завершённых пакетов. Новые проверки будут предъявлены отдельным diff до применения этого этапа; этот документ пока не содержит их и НЕ предлагается к немедленному применению.

## Точный рабочий diff

```diff
--- a/src/lib/cascadeRoutes.ts
+++ b/src/lib/cascadeRoutes.ts
@@ -389,7 +389,7 @@
   if (!chosen) chosen = cands[0];
   const startedAt = c.now();
   try {
-    const isAiStream = method === "POST" && /^\/functions\/v1\/(?:ai-chat|ai-council)(?:\?|$)/.test(path);
+    const isAiStream = method === "POST" && /^\/functions\/v1\/(?:ai-chat|ai-council|parse-visit-protocol|parse-medical-pdf)(?:\?|$)/.test(path);
     const r = isAiStream
       ? await f(chosen + path, init)
       : await withTimeout(f, chosen + path, init, CASCADE_WRITE_HEADERS_TIMEOUT_MS);

--- a/src/pages/Cabinet.tsx
+++ b/src/pages/Cabinet.tsx
@@ -1920,9 +1920,9 @@
       let stallTimer: ReturnType<typeof setTimeout> | null = null;
       const armStall = () => {
         if (stallTimer) clearTimeout(stallTimer);
-        stallTimer = setTimeout(() => controller.abort("stream_stalled"), STALL_LIMIT_MS);
+        stallTimer = setTimeout(() => setStreamStatusLine("Ответ задерживается; продолжаю ожидание. Можно остановить запрос."), STALL_LIMIT_MS);
       };
-      const hardTimer = setTimeout(() => controller.abort("stream_hard_limit"), HARD_LIMIT_MS);
+      const hardTimer = setTimeout(() => setStreamStatusLine("Модель отвечает дольше пяти минут; продолжаю ожидание. Можно остановить запрос."), HARD_LIMIT_MS);
       armStall();
 
       const resp = await fetch(url, {
@@ -1986,7 +1986,7 @@
           if (line.startsWith("event: ")) { pendingEvent = line.slice(7).trim(); continue; }
           if (!line.startsWith("data: ")) { if (line === "") pendingEvent = null; continue; }
           const json = line.slice(6).trim();
-          if (json === "[DONE]") { pendingEvent = null; continue; }
+          if (json === "[DONE]") { pendingEvent = null; await reader.cancel().catch(() => undefined); break; }
           try {
             const parsed = JSON.parse(json);
             if (pendingEvent === "status") {
@@ -2161,7 +2161,7 @@
       toast.error(friendlyChatError(rawMessage));
       setMessages((prev) => {
         const next = [...prev];
-        next[next.length - 1] = { role: "assistant", content: `⚠️ Ошибка получения ответа.\n\n${rawMessage}` };
+        next[next.length - 1] = { role: "assistant", content: [assistantSoFar, `⚠️ Ошибка получения ответа.\n\n${rawMessage}`].filter(Boolean).join("\n\n"), model, council: councilAnswers };
         return next;
       });
     } finally {

--- a/supabase/functions/ai-chat/index.ts
+++ b/supabase/functions/ai-chat/index.ts
@@ -308,8 +308,6 @@
         : attempt.gateway === "perplexity"
           ? "https://api.perplexity.ai/chat/completions"
           : "https://openrouter.ai/api/v1/chat/completions";
-      const controller = new AbortController();
-      const timeout = setTimeout(() => controller.abort(new Error("timeout 45000ms")), 45_000);
       try {
         const resp = await fetch(upstreamUrl, {
           method: "POST",
@@ -322,7 +320,6 @@
             } : {}),
           },
           body: JSON.stringify(makePayload(attempt.model, attempt.gateway)),
-          signal: controller.signal,
         });
         if (resp.ok && resp.body) {
           orResp = resp;
@@ -334,8 +331,6 @@
       } catch (e: any) {
         lastErrText = e?.message || String(e);
         console.error("[ai-chat] upstream attempt failed", JSON.stringify({ model: attempt.model, gateway: attempt.gateway, error: lastErrText }));
-      } finally {
-        clearTimeout(timeout);
       }
     }
 
@@ -412,23 +407,7 @@
 
         try {
           while (true) {
-            const read = await Promise.race([
-              reader.read(),
-              new Promise<{ done: true; value?: undefined; timeout: true }>((resolve) =>
-                setTimeout(() => resolve({ done: true, timeout: true }), 180_000)
-              ),
-            ] as const);
-
-            if ((read as any).timeout) {
-              controller.enqueue(enc.encode(`event: error\ndata: ${JSON.stringify({
-                error: "upstream_no_tokens_timeout",
-                message: "Модель открыла поток, но 180 секунд не прислала ни одного чанка. Поток остановлен вместо вечного ожидания.",
-                model: usedAttempt.model,
-              })}\n\n`));
-              controller.enqueue(enc.encode("data: [DONE]\n\n"));
-              await reader.cancel().catch(() => null);
-              break;
-            }
+            const read = await reader.read();
 
             if (read.done) {
               if (annChunk && !annotationsSent) {

--- a/supabase/functions/ai-council/index.ts
+++ b/supabase/functions/ai-council/index.ts
@@ -160,7 +160,7 @@
     }
 
     const panel: string[] = Array.isArray(body.models) && body.models.length
-      ? body.models.slice(0, 6)
+      ? body.models.slice(0, 8)
       : DEFAULT_PANEL;
     const summarizerModel: string = typeof body.summarizer === "string" ? body.summarizer : DEFAULT_SUMMARIZER;
     const systemPrompt = typeof body.system === "string" && body.system.trim()
@@ -199,21 +199,13 @@
         const total = panel.length;
         let doneCount = 0;
         send(`event: progress\ndata: ${JSON.stringify({ stage: "fanout", done: 0, total })}\n\n`);
-        const SLOT_TIMEOUT_MS = 62_000;
-        const ATTEMPT_TIMEOUT_MS = 32_000;
         let results: { model: string; content: string; error: string | null }[] = [];
         const callSlot = async (requestedModel: string) => {
-          const slotStarted = Date.now();
           let lastError = "unknown error";
           for (const attemptModel of attemptsForModel(requestedModel)) {
-            const remaining = SLOT_TIMEOUT_MS - (Date.now() - slotStarted);
-            if (remaining < 4_000) break;
             const t0 = Date.now();
-            const ac = new AbortController();
-            const timeoutMs = Math.min(ATTEMPT_TIMEOUT_MS, remaining);
-            const timer = setTimeout(() => ac.abort(new Error(`timeout ${timeoutMs}ms`)), timeoutMs);
             try {
-              const content = await callOpenRouter(apiKey, origin, attemptModel, messages, veniceKey, ac.signal);
+              const content = await callOpenRouter(apiKey, origin, attemptModel, messages, veniceKey);
               if (looksLikeRefusal(content)) throw new Error("model refusal");
               console.log("[ai-council] model ok", JSON.stringify({ requestedModel, model: attemptModel, ms: Date.now() - t0, len: content.length }));
               return {
@@ -224,8 +216,6 @@
             } catch (e: any) {
               lastError = e?.message || String(e);
               console.error("[ai-council] model fail", JSON.stringify({ requestedModel, model: attemptModel, ms: Date.now() - t0, err: lastError }));
-            } finally {
-              clearTimeout(timer);
             }
           }
           return { model: requestedModel, content: "", error: lastError };

--- a/src/components/cabinet/BatchAnalysisDialog.tsx
+++ b/src/components/cabinet/BatchAnalysisDialog.tsx
@@ -173,10 +173,10 @@
     setPhase("uploading");
 
     // 1. Insert analysis_batches row to get batchId for storage path
-    // Сетевые обрывы (AbortError / Failed to fetch) — повторяем до 3 попыток.
+    // Одна отправка: при обрыве запись могла уже сохраниться.
     let batchRow: { id: string } | null = null;
     let bErr: { message?: string } | null = null;
-    for (let attempt = 1; attempt <= 3; attempt++) {
+    for (let attempt = 1; attempt <= 1; attempt++) {
       const res = await supabase
         .from("analysis_batches")
         .insert({
@@ -204,6 +204,7 @@
       setUploading(false); setPhase("select"); return;
     }
     const batchId = batchRow.id;
+    try {
     setActiveBatch(batchRow as unknown as BatchRow);
 
     // 2. Upload each file
@@ -211,7 +212,7 @@
     const zipPaths: string[] = [];
     for (const p of pending) {
       const safe = p.file.name.replace(/[^\w.\-]+/g, "_");
-      const path = `${userId}/${batchId}/${safe}`;
+      const path = `${userId}/${batchId}/${p.localId}-${safe}`;
       const { error } = await supabase.storage.from(BUCKET).upload(path, p.file, { upsert: true, contentType: p.file.type || "application/octet-stream" });
       if (error) {
         setPending(prev => prev.map(x => x.localId === p.localId ? { ...x, error: error.message } : x));
@@ -253,20 +254,28 @@
     }
 
     // 4. Update batch with final file list and total
-    await supabase.from("analysis_batches").update({
+    const { error: listError } = await supabase.from("analysis_batches").update({
       file_paths: uploadedPaths,
       total_files: uploadedPaths.length,
     }).eq("id", batchId);
+    if (listError) throw new Error("Не удалось сохранить список файлов. Анализ не запущен.");
 
     // 5. Trigger analyzer
     setPhase("analyzing");
     setUploading(false);
     const { data: sess } = await supabase.auth.getSession();
-    fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/analyze-documents-batch`, {
+    const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/analyze-documents-batch`, {
       method: "POST",
       headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
       body: JSON.stringify({ batchId }),
-    }).catch((e) => toast.error("Не удалось запустить анализ: " + e.message));
+    });
+    if (!response.ok) throw new Error(`Запуск анализа отклонён (${response.status}). Файлы сохранены.`);
+    } catch (cause) {
+      toast.error(cause instanceof Error ? cause.message : "Не удалось подтвердить запуск анализа. Файлы сохранены; повторной отправки нет.");
+      setPhase("error");
+    } finally {
+      setUploading(false);
+    }
   }, [pending, task, subbatchSize, userId, conversationId]);
 
   const progressPct = activeBatch

--- a/src/components/medical/PdfBatchUpload.tsx
+++ b/src/components/medical/PdfBatchUpload.tsx
@@ -107,26 +107,17 @@
         // до 3 раз с новым уникальным путём, чтобы не ловить конфликт имён.
         let storagePath = "";
         let uploadErr: any = null;
-        for (let attempt = 1; attempt <= 3; attempt++) {
+        for (let attempt = 1; attempt <= 1; attempt++) {
           storagePath = `${owner}/${Date.now()}-${crypto.randomUUID()}-${safeFileName(updated[i].file.name)}`;
           try {
             // Ограничение времени: если канал «висит», не ждём бесконечно,
             // а падаем в повтор (следующая попытка идёт с новым путём).
-            const UPLOAD_TIMEOUT_MS = 60000;
-            const { error } = await Promise.race([
-              supabase.storage
-                .from(PARSER_BUCKET)
-                .upload(storagePath, updated[i].file, {
-                  contentType: updated[i].file.type || "application/octet-stream",
-                  upsert: false,
-                }),
-              new Promise<never>((_, reject) =>
-                setTimeout(
-                  () => reject(new Error("Превышено время ожидания загрузки (60 с)")),
-                  UPLOAD_TIMEOUT_MS,
-                ),
-              ),
-            ]);
+            const { error } = await supabase.storage
+              .from(PARSER_BUCKET)
+              .upload(storagePath, updated[i].file, {
+                contentType: updated[i].file.type || "application/octet-stream",
+                upsert: false,
+              });
             if (error) throw error;
 
             uploadErr = null;
@@ -157,7 +148,7 @@
         // Повтор дешёвый: результат разбора кэшируется на сервере по хешу файла.
         let data: any = null;
         let lastErr: any = null;
-        for (let attempt = 1; attempt <= 3; attempt++) {
+        for (let attempt = 1; attempt <= 1; attempt++) {
           try {
             const res = await supabase.functions.invoke("parse-medical-pdf", {
               body: {

--- a/supabase/functions/analysis-batch-recovery/index.ts
+++ b/supabase/functions/analysis-batch-recovery/index.ts
@@ -64,7 +64,9 @@
       }).then(() => undefined, () => undefined);
 
       // Fire-and-forget the chain step; don't await response body.
-      fetch(`${baseUrl}/functions/v1/${TARGET_FN}`, {
+      // Не перезапускаем неизвестный исход: модель может продолжать обработку.
+      // Сохраняем диагностическую запись выше, запуск остаётся ручным.
+      /* fetch(`${baseUrl}/functions/v1/${TARGET_FN}`, {
         method: "POST",
         headers: {
           "Content-Type": "application/json",
@@ -75,7 +77,9 @@
       }).catch((e) => console.log(`[recovery] failed to trigger ${b.id}:`, e?.message));
 
 
-      restarted.push({ id: b.id, nextIndex: nextIdx, phase });
+      */
+      // Автоматического повтора нет.
+
     }
 
     return new Response(JSON.stringify({ ok: true, restarted, scanned: stuck?.length || 0 }), {

--- a/supabase/functions/analyze-documents-batch/index.ts
+++ b/supabase/functions/analyze-documents-batch/index.ts
@@ -299,7 +299,7 @@
   }
 
   const { data: batch } = await supabase.from("analysis_batches").select("*").eq("id", batchId).single();
-  if (!batch) return;
+  if (!batch || batch.status === "done" || batch.status === "error") return;
 
   const files: string[] = Array.isArray(batch.file_paths) ? batch.file_paths : [];
   if (!files.length) {
@@ -388,7 +388,7 @@
   const supabase = admin();
   const apiKey = Deno.env.get("OPENROUTER_API_KEY")!;
   const { data: batch } = await supabase.from("analysis_batches").select("*").eq("id", batchId).single();
-  if (!batch) return;
+  if (!batch || batch.status === "done" || batch.status === "error") return;
   const partial: any[] = Array.isArray(batch.partial_results) ? batch.partial_results : [];
   const model = batch.model || DEFAULT_MODEL;
   const task = (batch.task || "").trim();
```
