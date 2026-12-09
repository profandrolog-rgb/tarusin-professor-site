# Консилиум и чат: «все модели недоступны» и обрыв потока

## Что произошло (по журналу за 18:50–18:53)

1. **Чат — «Все модели недоступны».** В истории этого чата лежит скан `2306_261119025140_001.pdf` на 5,8 МБ. Файлы больше 4 МБ уходят модели ссылкой, а провайдер сам скачивает по ссылке не больше 5 МБ и отклоняет запрос целиком: «Download exceeded 5242880 byte limit». Отказ одинаков для всех пяти запасных моделей, поэтому каждый новый вопрос в этом чате падал — даже с маленьким новым файлом.
2. **Консилиум.** Каждой модели давалось 32 секунды на попытку и 62 секунды всего. Шесть сильных «думающих» моделей не уложились ни одна; ответили только две запасные быстрые. У одной запасной модели (`kimi-k2-thinking`) провайдер вернул «снята с обслуживания».
3. **Обрыв потока.** После опроса моделей пинги прекращались, а ошибка на этапе сводки не перехватывалась — соединение просто рвалось. Точную причину сегодняшнего обрыва по журналу установить нельзя: записи о сводке в нём нет.

## Что меняется

- PDF из хранилища сервер читает сам и вкладывает в запрос содержимым (до 12 МБ PDF на один запрос, считая историю чата). Сверх лимита — понятное сообщение вместо «все модели недоступны».
- Консилиум: 100 секунд на попытку, 170 секунд на модель (общий потолок экрана — 300 секунд — не меняется).
- Пинги идут до конца сводки; сбой на этапе сводки приходит текстом ошибки, а не обрывом.
- Снятая с обслуживания запасная модель убрана из одной строки.

## Что не меняется

Экран кабинета, состав панели, тексты подсказок, маршруты, `vite.config.ts`, `src/main.tsx`, база данных.

## Файлы

- `supabase/functions/_shared/inlineStoragePdfs.ts` — новый
- `supabase/functions/ai-chat/index.ts`
- `supabase/functions/ai-council/index.ts`
- `src/test/inlineStoragePdfs.test.ts` — новый (3 проверки, прошли на черновике)

## Проверено и не проверено

Проверено на черновике: скан 5,8 МБ вкладывается содержимым и скачивается один раз; чужие ссылки и картинки не трогаются; превышение лимита и нечитаемый файл дают понятную ошибку; типы обеих функций сходятся.

Не проверено: реальный запрос к моделям с вложенным сканом 5,8 МБ и полный прогон консилиума — это возможно только после развёртывания функций.

## Точный diff

```diff
--- /dev-server/supabase/functions/ai-chat/index.ts	2026-12-09 15:53:54.225772875 +0000
+++ aiwork/supabase/functions/ai-chat/index.ts	2026-12-09 15:56:46.127779022 +0000
@@ -2,6 +2,7 @@
 // Validates Supabase JWT, forwards {model, messages} to OpenRouter,
 // streams chunks back to the client. OPENROUTER_API_KEY never leaves server.
 import { createClient } from "npm:@supabase/supabase-js@2";
+import { inlineStoragePdfs, PdfInlineError } from "../_shared/inlineStoragePdfs.ts";
 
 const corsHeaders = {
   "Access-Control-Allow-Origin": "*",
@@ -330,6 +331,20 @@
         }, 10_000);
 
         try {
+          try {
+            const inlinedPdf = await inlineStoragePdfs(finalMessages, Deno.env.get("SUPABASE_URL")!);
+            finalMessages = inlinedPdf.messages;
+            if (inlinedPdf.inlined) console.log("[ai-chat] pdf inlined", JSON.stringify({ files: inlinedPdf.inlined, bytes: inlinedPdf.bytes }));
+          } catch (e: any) {
+            console.error("[ai-chat] pdf inline failed", e?.message || String(e));
+            send(`event: error\ndata: ${JSON.stringify({
+              error: "attachment_unreadable",
+              message: e instanceof PdfInlineError ? e.message : "Не удалось подготовить PDF-вложение для модели. Прикрепите файл заново.",
+              model: selectedAttempt.model,
+            })}\n\n`);
+            send("data: [DONE]\n\n");
+            return;
+          }
           let orResp: Response | null = null;
           let lastErrText = "";
           for (const attempt of attempts) {
--- /dev-server/supabase/functions/ai-council/index.ts	2026-12-09 15:53:54.226772875 +0000
+++ aiwork/supabase/functions/ai-council/index.ts	2026-12-09 15:56:22.846778190 +0000
@@ -5,6 +5,7 @@
 //   data: {"delta":"..."}   (repeated, summary tokens)
 //   data: [DONE]
 import { createClient } from "npm:@supabase/supabase-js@2";
+import { inlineStoragePdfs, PdfInlineError } from "../_shared/inlineStoragePdfs.ts";
 
 const corsHeaders = {
   "Access-Control-Allow-Origin": "*",
@@ -38,7 +39,7 @@
   "anthropic/claude-fable-5.2": ["anthropic/claude-sonnet-5.5"],
   "anthropic/claude-opus-4.8": ["anthropic/claude-sonnet-4.5"],
   "anthropic/claude-opus-5": ["anthropic/claude-sonnet-4.5"],
-  "moonshotai/kimi-k3.1-pro": ["moonshotai/kimi-k2-thinking", "qwen/qwen3.8-flash"],
+  "moonshotai/kimi-k3.1-pro": ["qwen/qwen3.8-flash"],
   "moonshotai/kimi-k2-thinking": ["qwen/qwen3.6-flash", "z-ai/glm-5"],
   "deepseek/deepseek-v4-pro": ["deepseek/deepseek-v4-flash", "deepseek/deepseek-v3.2"],
 };
@@ -199,8 +200,26 @@
         const total = panel.length;
         let doneCount = 0;
         send(`event: progress\ndata: ${JSON.stringify({ stage: "fanout", done: 0, total })}\n\n`);
-        const SLOT_TIMEOUT_MS = 62_000;
-        const ATTEMPT_TIMEOUT_MS = 32_000;
+        // Сильные «думающие» модели отвечают на клинический случай 1–2 минуты:
+        // прежние 32 с обрывали их все разом. Общий потолок клиента — 300 с.
+        const SLOT_TIMEOUT_MS = 170_000;
+        const ATTEMPT_TIMEOUT_MS = 100_000;
+        let councilMessages: unknown[] = messages;
+        try {
+          const inlinedPdf = await inlineStoragePdfs(messages, Deno.env.get("SUPABASE_URL")!);
+          councilMessages = inlinedPdf.messages;
+          if (inlinedPdf.inlined) console.log("[ai-council] pdf inlined", JSON.stringify({ files: inlinedPdf.inlined, bytes: inlinedPdf.bytes }));
+        } catch (e: any) {
+          console.error("[ai-council] pdf inline failed", e?.message || String(e));
+          clearInterval(keepalive);
+          send(`event: error\ndata: ${JSON.stringify({
+            error: "attachment_unreadable",
+            message: e instanceof PdfInlineError ? e.message : "Не удалось подготовить PDF-вложение для моделей. Прикрепите файл заново.",
+          })}\n\n`);
+          send(`data: [DONE]\n\n`);
+          controller.close();
+          return;
+        }
         let results: { model: string; content: string; error: string | null }[] = [];
         const callSlot = async (requestedModel: string) => {
           const slotStarted = Date.now();
@@ -213,7 +232,7 @@
             const timeoutMs = Math.min(ATTEMPT_TIMEOUT_MS, remaining);
             const timer = setTimeout(() => ac.abort(new Error(`timeout ${timeoutMs}ms`)), timeoutMs);
             try {
-              const content = await callOpenRouter(apiKey, origin, attemptModel, messages, veniceKey, ac.signal);
+              const content = await callOpenRouter(apiKey, origin, attemptModel, councilMessages, veniceKey, ac.signal);
               if (looksLikeRefusal(content)) throw new Error("model refusal");
               console.log("[ai-council] model ok", JSON.stringify({ requestedModel, model: attemptModel, ms: Date.now() - t0, len: content.length }));
               return {
@@ -230,6 +249,8 @@
           }
           return { model: requestedModel, content: "", error: lastError };
         };
+        // Пинги идут до самого конца сводки; любая ошибка после опроса моделей
+        // уходит пользователю текстом, а не обрывом потока.
         try {
           results = await Promise.all(panel.map(async (model) => {
             const res = await callSlot(model);
@@ -237,9 +258,6 @@
             send(`event: progress\ndata: ${JSON.stringify({ stage: "fanout", done: doneCount, total, model, ok: !res.error })}\n\n`);
             return res;
           }));
-        } finally {
-          clearInterval(keepalive);
-        }
 
         send(`event: answers\ndata: ${JSON.stringify(results)}\n\n`);
         send(`event: progress\ndata: ${JSON.stringify({ stage: "summarizing", done: total, total })}\n\n`);
@@ -250,7 +268,6 @@
         if (!successful.length) {
           send(`data: ${JSON.stringify({ delta: "⚠️ Все модели вернули ошибку." })}\n\n`);
           send(`data: [DONE]\n\n`);
-          controller.close();
           return;
         }
 
@@ -292,7 +309,6 @@
           const t = await synthResp.text().catch(() => "");
           send(`data: ${JSON.stringify({ delta: `⚠️ Ошибка суммаризатора: ${t.slice(0, 300)}` })}\n\n`);
           send(`data: [DONE]\n\n`);
-          controller.close();
           return;
         }
 
@@ -319,7 +335,17 @@
           }
         }
         send(`data: [DONE]\n\n`);
-        controller.close();
+        } catch (e: any) {
+          console.error("[ai-council] failed after fan-out", e?.message || String(e));
+          send(`event: error\ndata: ${JSON.stringify({
+            error: "council_stream_error",
+            message: "Сводка консилиума оборвалась. Ответы моделей, если они получены, показаны ниже — повторите запрос.",
+          })}\n\n`);
+          send(`data: [DONE]\n\n`);
+        } finally {
+          clearInterval(keepalive);
+          try { controller.close(); } catch { /* closed */ }
+        }
       },
     });
 
--- /dev/null
+++ b/supabase/functions/_shared/inlineStoragePdfs.ts
@@ -0,0 +1,87 @@
+// PDF из собственного хранилища вкладываем в запрос к модели целиком.
+// Провайдер сам скачивает файлы по ссылке только до 5 МБ и отклоняет запрос
+// целиком, поэтому один большой скан в истории чата ломал все модели сразу.
+
+/** Суммарный объём PDF одного запроса (в консилиуме тело уходит шести моделям сразу). */
+export const MAX_INLINE_PDF_BYTES = 12 * 1024 * 1024;
+
+export class PdfInlineError extends Error {}
+
+/** Путь подписанной ссылки хранилища; чужие адреса не трогаем и не скачиваем. */
+export function signedStoragePath(url: unknown): string | null {
+  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return null;
+  try {
+    const u = new URL(url);
+    if (!u.pathname.startsWith("/storage/v1/object/sign/")) return null;
+    if (!u.searchParams.get("token")) return null;
+    return u.pathname + u.search;
+  } catch {
+    return null;
+  }
+}
+
+function toBase64(bytes: Uint8Array): string {
+  const CHUNK = 3 * 0x8000; // кратно 3 — куски склеиваются без «=» в середине
+  const out: string[] = [];
+  for (let i = 0; i < bytes.length; i += CHUNK) {
+    out.push(btoa(String.fromCharCode(...bytes.subarray(i, i + CHUNK))));
+  }
+  return out.join("");
+}
+
+const mb = (n: number) => (n / 1024 / 1024).toFixed(1).replace(".", ",");
+
+export async function inlineStoragePdfs(
+  messages: unknown[],
+  storageOrigin: string,
+  fetchImpl: typeof fetch = fetch,
+): Promise<{ messages: unknown[]; inlined: number; bytes: number }> {
+  const origin = storageOrigin.replace(/\/+$/, "");
+  const cache = new Map<string, string>();
+  let bytes = 0;
+  let inlined = 0;
+
+  const load = async (path: string, name: string): Promise<string> => {
+    const cached = cache.get(path);
+    if (cached) return cached;
+    const resp = await fetchImpl(origin + path);
+    if (!resp.ok) {
+      await resp.body?.cancel().catch(() => null);
+      throw new PdfInlineError(
+        `Файл «${name}» не удалось прочитать из хранилища (HTTP ${resp.status}). Прикрепите его заново.`,
+      );
+    }
+    const data = new Uint8Array(await resp.arrayBuffer());
+    bytes += data.length;
+    if (bytes > MAX_INLINE_PDF_BYTES) {
+      throw new PdfInlineError(
+        `PDF-вложения этого чата занимают больше ${mb(MAX_INLINE_PDF_BYTES)} МБ (последний — «${name}»). ` +
+          "Начните новый чат или приложите файл меньшего размера.",
+      );
+    }
+    const dataUrl = `data:application/pdf;base64,${toBase64(data)}`;
+    cache.set(path, dataUrl);
+    return dataUrl;
+  };
+
+  const out: unknown[] = [];
+  for (const msg of messages) {
+    const content = (msg as { content?: unknown })?.content;
+    if (!Array.isArray(content)) { out.push(msg); continue; }
+    const parts: unknown[] = [];
+    let changed = false;
+    for (const part of content) {
+      const file = (part as { type?: string; file?: Record<string, unknown> })?.file;
+      const path = (part as { type?: string })?.type === "file"
+        ? signedStoragePath(file?.file_data ?? file?.fileData)
+        : null;
+      if (!path || !file) { parts.push(part); continue; }
+      const dataUrl = await load(path, String(file.filename || "PDF"));
+      parts.push({ ...(part as object), file: { ...file, file_data: dataUrl, fileData: dataUrl } });
+      inlined++;
+      changed = true;
+    }
+    out.push(changed ? { ...(msg as object), content: parts } : msg);
+  }
+  return { messages: out, inlined, bytes };
+}
--- /dev/null
+++ b/src/test/inlineStoragePdfs.test.ts
@@ -0,0 +1,69 @@
+import { describe, expect, it, vi } from "vitest";
+import {
+  inlineStoragePdfs,
+  MAX_INLINE_PDF_BYTES,
+  PdfInlineError,
+  signedStoragePath,
+} from "../../supabase/functions/_shared/inlineStoragePdfs.ts";
+
+const ORIGIN = "https://backend.example";
+const signed = (name: string) => `https://any-proxy.example/storage/v1/object/sign/chat-attachments/u/${name}?token=abc`;
+const filePart = (name: string, url: string) => ({ type: "file", file: { filename: name, file_data: url, fileData: url } });
+const storage = (sizes: Record<string, number>) =>
+  vi.fn(async (url: string | URL | Request) => {
+    const name = String(url).split("/").pop()!.split("?")[0];
+    const size = sizes[name];
+    if (size === undefined) return new Response("no", { status: 400 });
+    return new Response(new Uint8Array(size).fill(37));
+  }) as unknown as typeof fetch;
+
+describe("PDF из хранилища вкладывается в запрос к модели", () => {
+  it("скан 5,8 МБ из истории чата уходит модели содержимым, а не ссылкой", async () => {
+    const size = 5_791_774;
+    const fetchMock = storage({ "scan.pdf": size });
+    const messages = [
+      { role: "user", content: [{ type: "text", text: "анализы" }, filePart("scan.pdf", signed("scan.pdf"))] },
+      { role: "assistant", content: "ответ" },
+      { role: "user", content: [filePart("scan.pdf", signed("scan.pdf"))] },
+    ];
+    const res = await inlineStoragePdfs(messages, ORIGIN + "/", fetchMock);
+    expect(fetchMock).toHaveBeenCalledTimes(1);
+    expect(String((fetchMock as any).mock.calls[0][0])).toBe(
+      `${ORIGIN}/storage/v1/object/sign/chat-attachments/u/scan.pdf?token=abc`,
+    );
+    const part = (res.messages[0] as any).content[1];
+    expect(part.file.file_data.startsWith("data:application/pdf;base64,")).toBe(true);
+    expect(part.file.fileData).toBe(part.file.file_data);
+    const decoded = atob(part.file.file_data.split(",")[1]);
+    expect(decoded.length).toBe(size);
+    expect(decoded.charCodeAt(size - 1)).toBe(37);
+    expect(res.inlined).toBe(2);
+    expect(res.messages[1]).toBe(messages[1]);
+    expect((messages[0].content as any)[1].file.file_data).toBe(signed("scan.pdf"));
+  });
+
+  it("не трогает уже вложенные PDF, картинки и чужие ссылки", async () => {
+    const fetchMock = storage({});
+    const messages = [{
+      role: "user",
+      content: [
+        filePart("a.pdf", "data:application/pdf;base64,AAAA"),
+        filePart("b.pdf", "https://evil.example/file.pdf"),
+        { type: "image_url", image_url: { url: signed("x.png") } },
+      ],
+    }];
+    const res = await inlineStoragePdfs(messages, ORIGIN, fetchMock);
+    expect(fetchMock).not.toHaveBeenCalled();
+    expect(res.messages[0]).toBe(messages[0]);
+    expect(signedStoragePath("https://x.example/storage/v1/object/sign/b/f.pdf")).toBeNull();
+  });
+
+  it("слишком большой объём и нечитаемый файл дают понятную ошибку", async () => {
+    const big = storage({ "a.pdf": MAX_INLINE_PDF_BYTES - 10, "b.pdf": 100 });
+    const messages = [{ role: "user", content: [filePart("a.pdf", signed("a.pdf")), filePart("b.pdf", signed("b.pdf"))] }];
+    await expect(inlineStoragePdfs(messages, ORIGIN, big)).rejects.toThrow(/больше 12,0 МБ.*«b\.pdf»/);
+    const gone = inlineStoragePdfs([{ role: "user", content: [filePart("old.pdf", signed("old.pdf"))] }], ORIGIN, storage({}));
+    await expect(gone).rejects.toBeInstanceOf(PdfInlineError);
+    await expect(gone).rejects.toThrow(/«old\.pdf».*HTTP 400/);
+  });
+});
```
