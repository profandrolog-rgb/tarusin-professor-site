# Разбор 28 замечаний безопасности (черновик, рабочий код не изменён)

Черновая копия: `/tmp/secwork`. Ниже — что предлагается и точные правки.

## А. Исправить (20 замечаний)

1. Уведомление о заявке в Telegram — без общего секрета функция не принимает вызовы вовсе (секрет уже задан и в функции, и в базе).
2. Запуск пакетного перевода рубрик — только администратор или служебный вызов очереди.
3. Чат пациента на сайте — посетитель не может подмешать собственные «системные» указания.
4. Комментарии блога — автор не может сам пометить комментарий одобренным (правило в базе).
5. Программы физической активности — менять может только администратор, чтение для врачей остаётся (правило в базе; таблица сейчас пуста).
6. Обзоры литературы (4 замечания) — текст очищается от скриптов в печатном виде, выгрузке PDF и в предпросмотре черновика.
7. Поиск по каталогу лечения у ИИ-агента — из запроса убираются знаки, меняющие фильтр.
8. Распознавание документов — имя файла больше не пишется в журнал сервера.
9. Генерация изображений (2 замечания) — только администратор; чужие файлы из личных папок не принимаются; образцы — только картинки, до 4 штук, до 8 МБ (те же пределы, что уже стоят в кабинете).
10. Чат ИИ, консилиум, PubMed и полнотекстовый разбор (6 замечаний) — доступ только администратору, проверка роли на сервере. Сейчас достаточно любого входа, а сам кабинет и так открыт только администратору. Собственные системные указания в кабинете продолжают работать.
11. Загрузка видео через сервер сайта — предел 200 МБ на файл.

## Б. Смягчить и оставить как принятое решение (8 замечаний) — нужен ответ владельца

12. Отправка памятки пациенту: адрес получателя вводит администратор — так задумано. Добавляю проверку адреса, экранирование текста письма и только https-ссылки; само замечание предлагаю закрыть как намеренное поведение.
13. Раздача видео статей без входа — так задумано (статьи публичны). Добавляю: отдаются только видеофайлы. Замечание — закрыть как намеренное.
14. Ссылка на документ пациента в консультациях — срок жизни 1 час → 5 минут. Остаток (5 минут после снятия роли) — принять.
15. Ссылка на резервную копию (1 минута) — принять без правок.
16. Ссылки на картинки и вложения кабинета ИИ (2 замечания, 1 час) — принять без правок: сокращение срока ломает показ картинок в открытом чате.
17. Восстановление из резервной копии принимает строки целиком — принять без правок: это и есть назначение восстановления, доступ только администратору.
18. Подписанная загрузка материалов обзора без проверки типа и размера — принять без правок: только администратор и редактор, пределы 50 МБ стоят в интерфейсе.

## Правила в базе

```sql
-- Комментарии блога: автор не может сам пометить комментарий одобренным
drop policy "Authenticated users can insert comments" on public.blog_comments;
create policy "Authenticated users can insert comments" on public.blog_comments
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and (is_approved = false or (select public.has_role((select auth.uid()), 'admin'::public.app_role)))
  );

-- Программы физической активности: менять может только администратор (как и на странице справочников)
drop policy "Admins manage PA programs" on public.physical_activity_programs;
create policy "Admins insert PA programs" on public.physical_activity_programs
  for insert to authenticated
  with check ((select public.has_role((select auth.uid()), 'admin'::public.app_role)));
create policy "Admins update PA programs" on public.physical_activity_programs
  for update to authenticated
  using ((select public.has_role((select auth.uid()), 'admin'::public.app_role)))
  with check ((select public.has_role((select auth.uid()), 'admin'::public.app_role)));
create policy "Admins delete PA programs" on public.physical_activity_programs
  for delete to authenticated
  using ((select public.has_role((select auth.uid()), 'admin'::public.app_role)));
```

## Правки файлов

```diff
--- /dev-server/supabase/functions/send-patient-memo/index.ts	2026-12-09 17:08:54.524956049 +0000
+++ supabase/functions/send-patient-memo/index.ts	2026-12-09 17:37:11.505016738 +0000
@@ -119,6 +119,13 @@
       return new Response(JSON.stringify({ error: "plan_not_found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
     }
 
+    const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
+    const isHttps = (s?: string) => { try { return new URL(String(s)).protocol === "https:"; } catch { return false; } };
+    body.message = String(body.message ?? "").slice(0, 4000);
+    if ((body.memo_url && !isHttps(body.memo_url)) || (body.pdf_url && !isHttps(body.pdf_url))) {
+      return new Response(JSON.stringify({ error: "bad_request" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
+    }
+
     const patient: any = (plan as any).patient || {};
     const recipient = body.recipient?.trim() ||
       (body.channel === "email" ? patient.email : body.channel === "telegram" ? patient.telegram_username : "");
@@ -133,9 +140,10 @@
     try {
       if (body.channel === "email") {
         if (!recipient) throw new Error("Не указан email пациента");
-        const htmlBody = `<p>${body.message.replace(/\n/g, "<br/>")}</p>` +
-          (body.content_kind !== "pdf" ? `<p><a href="${body.memo_url}">Открыть онлайн-памятку</a></p>` : "") +
-          (body.pdf_url && body.content_kind !== "link" ? `<p><a href="${body.pdf_url}">Скачать PDF</a></p>` : "");
+        if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(recipient) || recipient.length > 254) throw new Error("Некорректный email");
+        const htmlBody = `<p>${esc(body.message).replace(/\n/g, "<br/>")}</p>` +
+          (body.content_kind !== "pdf" ? `<p><a href="${esc(body.memo_url)}">Открыть онлайн-памятку</a></p>` : "") +
+          (body.pdf_url && body.content_kind !== "link" ? `<p><a href="${esc(body.pdf_url)}">Скачать PDF</a></p>` : "");
         await sendEmail({
           to: recipient,
           subject: "Памятка по курсу лечения — МАЦ Тарусин",
--- /dev-server/supabase/functions/ai-pubmed/index.ts	2026-12-09 17:08:54.488956048 +0000
+++ supabase/functions/ai-pubmed/index.ts	2026-12-09 17:37:11.504016738 +0000
@@ -1,6 +1,7 @@
 // AI PubMed: translates question to English query, applies filters, calls NCBI E-utilities,
 // then asks the model for a Russian answer with [PMID:xxx] citations.
 import { createClient } from "npm:@supabase/supabase-js@2";
+import { requireRole } from "../_shared/requireRole.ts";
 
 const corsHeaders = {
   "Access-Control-Allow-Origin": "*",
@@ -58,6 +59,9 @@
   if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
 
   try {
+    // Кабинет ИИ доступен только администратору: проверка роли на сервере.
+    const denied = await requireRole(req, ["admin"], corsHeaders);
+    if (denied) return denied;
     const authHeader = req.headers.get("Authorization");
     if (!authHeader?.startsWith("Bearer ")) {
       return new Response(JSON.stringify({ error: "Unauthorized" }), {
--- /dev-server/supabase/functions/ai-pubmed-fulltext/index.ts	2026-12-09 17:08:54.487956048 +0000
+++ supabase/functions/ai-pubmed-fulltext/index.ts	2026-12-09 17:37:11.504016738 +0000
@@ -1,5 +1,6 @@
 // Fetches full text of a PMC-open article and asks the model to analyze it in Russian.
 import { createClient } from "npm:@supabase/supabase-js@2";
+import { requireRole } from "../_shared/requireRole.ts";
 
 const corsHeaders = {
   "Access-Control-Allow-Origin": "*",
@@ -26,6 +27,9 @@
   if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
 
   try {
+    // Кабинет ИИ доступен только администратору: проверка роли на сервере.
+    const denied = await requireRole(req, ["admin"], corsHeaders);
+    if (denied) return denied;
     const authHeader = req.headers.get("Authorization");
     if (!authHeader?.startsWith("Bearer ")) {
       return new Response(JSON.stringify({ error: "Unauthorized" }), {
--- /dev-server/supabase/functions/translate-rubrics-batch/index.ts	2026-12-09 17:08:54.531956050 +0000
+++ supabase/functions/translate-rubrics-batch/index.ts	2026-12-09 17:37:11.503016738 +0000
@@ -307,13 +307,8 @@
     }
 
     if (!isInternal) {
-      // External caller: accept either an admin JWT, OR an unauthenticated
-      // kickoff that simply re-triggers an existing queued/processing batch.
-      // Justification: creating new translation_batches rows is admin-gated
-      // by RLS; this endpoint only kicks the internal chain for an existing
-      // UUID-identified row, and every processed subbatch is idempotent
-      // (already-translated rubrics are skipped). Worst case: someone with
-      // the UUID re-triggers work the system would do anyway.
+      // Внешний вызов — только администратор. Служебные вызовы (очередь,
+      // сторож, собственная цепочка) приходят со служебным ключом выше.
       const userClient = createClient(
         Deno.env.get("SUPABASE_URL")!,
         Deno.env.get("SUPABASE_ANON_KEY")!,
@@ -326,11 +321,7 @@
         isAdmin = !!data;
       }
       if (!isAdmin) {
-        // Verify the batch exists before kicking the chain.
-        const { data: row } = await admin().from("translation_batches").select("id").eq("id", batchId).maybeSingle();
-        if (!row) {
-          return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
-        }
+        return new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
       }
     }
 
--- /dev-server/supabase/functions/article-video-filebrowser/index.ts	2026-12-09 17:08:54.493956048 +0000
+++ supabase/functions/article-video-filebrowser/index.ts	2026-12-09 17:37:11.504016738 +0000
@@ -11,6 +11,9 @@
 // Поэтому пути API — относительно корня учётной записи, без «/v» и без подпапок.
 // Старые ключи вида «article-videos/...» по-прежнему читаются как есть.
 const DIR = '';
+const VIDEO_EXT = /\.(mp4|m4v|mov|webm|ogv|ogg)$/i;
+// Файл целиком проходит через память функции — больше она не выдержит.
+const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
 
 const json = (body: unknown, status = 200) =>
   new Response(JSON.stringify(body), {
@@ -81,6 +84,8 @@
     // raw — потоковая отдача файла читателю (анонимно), с пробросом Range.
     if (operation === 'raw') {
       const path = safePath(url.searchParams.get('path') || '');
+      // Анонимно отдаются только видеофайлы, а не любое содержимое диска.
+      if (!VIDEO_EXT.test(path)) return json({ error: 'invalid file type' }, 400);
       const headers: Record<string, string> = {};
       const range = req.headers.get('Range');
       if (range) headers.Range = range;
@@ -146,11 +151,14 @@
 
     if (operation === 'put') {
       const filename = String(url.searchParams.get('filename') || 'video.mp4').trim().replace(/[^\w.\-]+/g, '_').slice(0, 200) || 'video.mp4';
-      if (!/\.(mp4|m4v|mov|webm|ogv|ogg)$/i.test(filename)) return json({ error: 'invalid file type' }, 400);
+      if (!VIDEO_EXT.test(filename)) return json({ error: 'invalid file type' }, 400);
       const path = `${Date.now()}-${filename}`;
       const contentType = String(url.searchParams.get('contentType') || 'video/mp4');
       if (!contentType.startsWith('video/') && contentType !== 'application/octet-stream') return json({ error: 'invalid content type' }, 400);
+      const declared = Number(req.headers.get('content-length') || 0);
+      if (declared > MAX_UPLOAD_BYTES) return json({ error: 'file too large' }, 413);
       const bytes = new Uint8Array(await req.arrayBuffer());
+      if (bytes.length > MAX_UPLOAD_BYTES) return json({ error: 'file too large' }, 413);
       const res = await fetch(resourceUrl(path, '?override=false'), {
         method: 'POST',
         headers: { 'X-Auth': token, 'Content-Type': contentType },
--- /dev-server/supabase/functions/generate-image/index.ts	2026-12-09 17:08:54.503956049 +0000
+++ supabase/functions/generate-image/index.ts	2026-12-09 17:37:11.504016738 +0000
@@ -29,6 +29,10 @@
   "generated-images",
 ]);
 
+const MAX_UPLOADED_REFS = 4;
+const MAX_REF_BASE64_CHARS = Math.ceil((8 * 1024 * 1024 * 4) / 3) + 4; // 8 МБ в base64
+const ALLOWED_REF_MIME = /^image\/(png|jpe?g|webp|gif|heic|heif|bmp|avif)$/;
+
 const GATEWAY_URL = "https://ai.gateway.lovable.dev/v1/images/generations";
 const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
 const GEMINI_IMAGE_FALLBACK_MODEL = "google/gemini-3.1-flash-image";
@@ -125,6 +129,13 @@
     }
 
     const svc = createClient(SUPABASE_URL, SERVICE_KEY);
+    const bad = (status: number, error: string) => new Response(JSON.stringify({ error }), {
+      status, headers: { ...corsHeaders, "Content-Type": "application/json" },
+    });
+
+    // Генерация изображений — часть кабинета ИИ, он только для администратора.
+    const { data: roleRows } = await svc.from("user_roles").select("role").eq("user_id", user.id);
+    if (!(roleRows ?? []).some((r: { role: string }) => r.role === "admin")) return bad(403, "forbidden");
 
     const body = await req.json();
     const prompt: string = (body?.prompt || "").toString().trim();
@@ -142,6 +153,23 @@
     });
 
     // Persist uploaded refs into chat-attachments under user folder
+    if (uploadedRefs.length > MAX_UPLOADED_REFS) return bad(400, `Не больше ${MAX_UPLOADED_REFS} картинок за один запрос`);
+    for (const u of uploadedRefs) {
+      const mime = (u?.mime || "image/png").toString().toLowerCase();
+      if (!ALLOWED_REF_MIME.test(mime)) return bad(400, "Образцом может быть только картинка (PNG, JPEG, WebP, GIF, HEIC)");
+      if (typeof u?.dataBase64 !== "string" || u.dataBase64.length > MAX_REF_BASE64_CHARS) {
+        return bad(400, "Картинка-образец больше 8 МБ");
+      }
+    }
+    // Файлы из личных папок чатов — только свои или связанного кабинета.
+    for (const r of references) {
+      if (r?.bucket !== "chat-attachments" && r?.bucket !== "generated-images") continue;
+      const owner = String(r?.path || "").split("/")[0];
+      if (owner === user.id) continue;
+      const { data: linked } = await userClient.rpc("can_access_linked_cabinet_ai_storage_owner", { _owner_id: owner });
+      if (linked !== true) return bad(403, "Нет доступа к выбранному файлу");
+    }
+
     const savedRefs: { bucket: string; path: string }[] = [];
     for (const u of uploadedRefs) {
       try {
--- /dev-server/supabase/functions/patient-chat/index.ts	2026-12-09 17:08:54.515956049 +0000
+++ supabase/functions/patient-chat/index.ts	2026-12-09 17:37:11.503016738 +0000
@@ -32,7 +32,7 @@
           status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
         });
       }
-      if (!["user", "assistant", "system"].includes(m.role)) {
+      if (!["user", "assistant"].includes(m.role)) {
         return new Response(JSON.stringify({ error: "Invalid message role" }), {
           status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
         });
--- /dev-server/supabase/functions/ai-chat/index.ts	2026-12-09 17:08:54.486956048 +0000
+++ supabase/functions/ai-chat/index.ts	2026-12-09 17:37:11.503016738 +0000
@@ -2,6 +2,7 @@
 // Validates Supabase JWT, forwards {model, messages} to OpenRouter,
 // streams chunks back to the client. OPENROUTER_API_KEY never leaves server.
 import { createClient } from "npm:@supabase/supabase-js@2";
+import { requireRole } from "../_shared/requireRole.ts";
 import { inlineStoragePdfs, PdfInlineError } from "../_shared/inlineStoragePdfs.ts";
 
 const corsHeaders = {
@@ -56,6 +57,9 @@
   if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
 
   try {
+    // Кабинет ИИ доступен только администратору: проверка роли на сервере.
+    const denied = await requireRole(req, ["admin"], corsHeaders);
+    if (denied) return denied;
     const authHeader = req.headers.get("Authorization");
     if (!authHeader?.startsWith("Bearer ")) {
       return new Response(JSON.stringify({ error: "Unauthorized" }), {
--- /dev-server/supabase/functions/ai-council/index.ts	2026-12-09 17:08:54.487956048 +0000
+++ supabase/functions/ai-council/index.ts	2026-12-09 17:37:11.504016738 +0000
@@ -5,6 +5,7 @@
 //   data: {"delta":"..."}   (repeated, summary tokens)
 //   data: [DONE]
 import { createClient } from "npm:@supabase/supabase-js@2";
+import { requireRole } from "../_shared/requireRole.ts";
 import { inlineStoragePdfs, PdfInlineError } from "../_shared/inlineStoragePdfs.ts";
 
 const corsHeaders = {
@@ -126,6 +127,9 @@
   if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
 
   try {
+    // Кабинет ИИ доступен только администратору: проверка роли на сервере.
+    const denied = await requireRole(req, ["admin"], corsHeaders);
+    if (denied) return denied;
     const authHeader = req.headers.get("Authorization");
     if (!authHeader?.startsWith("Bearer ")) {
       return new Response(JSON.stringify({ error: "Unauthorized" }), {
--- /dev-server/supabase/functions/ai-agent/index.ts	2026-12-09 17:08:54.485956048 +0000
+++ supabase/functions/ai-agent/index.ts	2026-12-09 17:37:11.503016738 +0000
@@ -231,10 +231,13 @@
         return { sections: data ?? [] };
       }
       case "treatment_catalog_search": {
+        // Запрос идёт в строку фильтра: убираем знаки, которые в ней служат синтаксисом.
+        const q = String(args.query ?? "").replace(/[,()%*\\"':]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
+        if (!q) return { items: [] };
         const { data } = await sb
           .from("treatment_catalog")
           .select("id, name, category, form, indications, default_dosage, default_duration")
-          .or(`name.ilike.%${args.query}%,indications.ilike.%${args.query}%`)
+          .or(`name.ilike.%${q}%,indications.ilike.%${q}%`)
           .limit(15);
         return { items: data ?? [] };
       }
--- /dev-server/supabase/functions/parse-medical-pdf/index.ts	2026-12-09 17:08:54.512956049 +0000
+++ supabase/functions/parse-medical-pdf/index.ts	2026-12-09 17:37:11.503016738 +0000
@@ -188,11 +188,11 @@
     const model = EXTRACTION_MODELS[i];
     try {
       const parsed = await callExtractionModel(model, fileDataUrl, fileName, kind, textContent);
-      console.log('parse-medical-pdf model ok', JSON.stringify({ model, fallback: i > 0, index: i, fileName, kind }));
+      console.log('parse-medical-pdf model ok', JSON.stringify({ model, fallback: i > 0, index: i, kind }));
       return parsed;
     } catch (e: any) {
       last = e?.message || String(e);
-      console.error('parse-medical-pdf model fail', JSON.stringify({ model, fileName, kind, error: last.slice(0, 500) }));
+      console.error('parse-medical-pdf model fail', JSON.stringify({ model, kind, error: last.slice(0, 500) }));
     }
   }
   throw new Error(`Не удалось разобрать документ ни одной моделью: ${last}`);
@@ -381,7 +381,7 @@
         .maybeSingle();
       if (cached?.result) {
         parsed = cached.result;
-        console.log('parse-medical-pdf cache hit', JSON.stringify({ patient_id, fileHash, fileName: file_name }));
+        console.log('parse-medical-pdf cache hit', JSON.stringify({ patient_id, fileHash }));
       }
     }
 
--- /dev-server/supabase/functions/notify-telegram-appointment/index.ts	2026-12-09 17:08:54.509956049 +0000
+++ supabase/functions/notify-telegram-appointment/index.ts	2026-12-09 17:37:11.503016738 +0000
@@ -7,8 +7,8 @@
 };
 
 const TELEGRAM_BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN");
-// Общий секрет с триггером pg_net (заголовок x-webhook-secret). Пока секрет
-// не задан в окружении функции, проверка не включена — обратная совместимость.
+// Общий секрет с триггером pg_net (заголовок x-webhook-secret). Без секрета
+// в окружении функция не принимает вызовы вовсе.
 const WEBHOOK_SECRET = Deno.env.get("APPOINTMENT_WEBHOOK_SECRET");
 const CHAT_ID = "7373296712";
 
@@ -27,7 +27,7 @@
 Deno.serve(async (req) => {
   if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
 
-  if (WEBHOOK_SECRET && req.headers.get("x-webhook-secret") !== WEBHOOK_SECRET) {
+  if (!WEBHOOK_SECRET || req.headers.get("x-webhook-secret") !== WEBHOOK_SECRET) {
     return new Response(JSON.stringify({ ok: false, error: "forbidden" }), {
       status: 403,
       headers: { ...corsHeaders, "Content-Type": "application/json" },
--- /dev-server/src/components/admin/research/ReviewPrintView.tsx	2026-12-09 17:08:54.223956039 +0000
+++ src/components/admin/research/ReviewPrintView.tsx	2026-12-09 17:37:11.505016738 +0000
@@ -1,4 +1,5 @@
 import { forwardRef } from 'react';
+import DOMPurify from 'dompurify';
 import { stripMarkers } from '@/lib/research/markers';
 import { splitContentByGallery } from '@/lib/markdown/galleryMarkers';
 import { publicStorageUrl } from '@/lib/storageFallback';
@@ -42,12 +43,12 @@
         {annotation && (
           <section>
             <h2>Аннотация</h2>
-            <div dangerouslySetInnerHTML={{ __html: stripMarkers(annotation) }} />
+            <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(stripMarkers(annotation)) }} />
           </section>
         )}
         {segments.map((seg, i) => {
           if (seg.type === 'text') {
-            return <section key={i} dangerouslySetInnerHTML={{ __html: seg.content }} />;
+            return <section key={i} dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(seg.content) }} />;
           }
           if (!seg.files.length) return null;
           const items = seg.files.map(parseEntry);
--- /dev-server/src/components/admin/research/OrchestratorArtifacts.tsx	2026-12-09 17:08:54.221956039 +0000
+++ src/components/admin/research/OrchestratorArtifacts.tsx	2026-12-09 17:37:11.505016738 +0000
@@ -1,6 +1,7 @@
 import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
 import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
 import { Badge } from "@/components/ui/badge";
+import DOMPurify from "dompurify";
 import { highlightMarkers } from "@/lib/research/markers";
 import { FileSearch, ScrollText, ShieldCheck, CheckCircle2, AlertTriangle, Circle } from "lucide-react";
 
@@ -30,7 +31,7 @@
 
   if (!hasSearch && !hasContent && !hasFc) return null;
 
-  const highlighted = content ? highlightMarkers(content) : "";
+  const highlighted = content ? DOMPurify.sanitize(highlightMarkers(content)) : "";
 
   return (
     <Card className="no-print">
--- /dev-server/src/lib/research/exportReviewPdf.ts	2026-12-09 17:08:54.400956045 +0000
+++ src/lib/research/exportReviewPdf.ts	2026-12-09 17:37:11.505016738 +0000
@@ -1,7 +1,8 @@
+import DOMPurify from 'dompurify';
 import { stripMarkers } from './markers';
 import { stripGalleryMarkers } from '@/lib/markdown/galleryMarkers';
 
-const clean = (s: string) => stripGalleryMarkers(stripMarkers(s || ''));
+const clean = (s: string) => DOMPurify.sanitize(stripGalleryMarkers(stripMarkers(s || '')));
 
 interface RefRow {
   number?: number;
--- /dev-server/src/pages/AdminConsultations.tsx	2026-12-09 17:08:54.423956046 +0000
+++ src/pages/AdminConsultations.tsx	2026-12-09 17:37:11.505016738 +0000
@@ -103,7 +103,7 @@
   });
 
   const getDocUrl = async (path: string) => {
-    const { data } = await supabase.storage.from("patient-documents").createSignedUrl(path, 3600);
+    const { data } = await supabase.storage.from("patient-documents").createSignedUrl(path, 300);
     return data?.signedUrl;
   };
 
```
