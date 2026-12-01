# Безопасность: этап 1А — отключить только старое развёртывание Timeweb

## Точный объём
- Две устаревшие функции отвечают 410 и больше не читают секреты, не выдают данные и не запускают развёртывание.
- Сохраняется обработка OPTIONS и существующие заголовки CORS.
- Функции не удаляются: исключается случайное восстановление опасных обработчиков при следующем развёртывании.
- Шесть локальных проверок: GET, POST и OPTIONS для каждой функции; проверяется отсутствие чтения секретов и внешних запросов.
- Изменяются только два указанных обработчика; добавляется один тест.
- Кабинет, пациенты, осмотры, рецепты, печать, маршрутизация, зависимости и настройки не меняются.

## Только выбранные замечания
- `lov_finding_67b90dbd46094867`
- `lov_finding_c386cb527edefd88`
- `lov_finding_f8552e060f92fcbc`

## Проверки после подтверждения
1. Выполнить шесть проверок отключённых обработчиков.
2. Повторить существующие тесты переключения адресов и приёма без изменения их кода.
3. Повторно открыть кабинет и список пациентов под вашим аккаунтом.
4. Проверить сценарий осмотра и сохранения только на отдельно созданной тестовой записи, не на существующих пациентах.
5. Отметить замечания исправленными только после применения и проверки соответствующей защиты; до развёртывания отдельно указывать, что рабочие обработчики ещё не обновлены.

## Отдельное разрешение
Этот diff не включает коммит, публикацию или развёртывание серверных функций. Без отдельной команды рабочий сайт не изменится, а уязвимые рабочие обработчики останутся прежними.

## Последующие этапы
- 1Б: орфография, перевод и обработка видео; сохранить служебные вызовы очередей.
- 1В: научные материалы и Telegram; не включать проверку нового секрета до настройки отправителя.
- 2: доступ к данным пациентов; сохранить разрешённые клинические сценарии администратора и ограничения хирурга.
- 3: аналитика — проверка прав без изменения расчётов.
- 4: выгрузки, печать, ссылки, ИИ и комментарии; не запрещать администратору его собственные инструкции.
Каждый следующий блок получает отдельный точный diff и проверку до применения.

## Полный diff этапа 1А

```diff
--- a/supabase/functions/timeweb-list-apps/index.ts
+++ b/supabase/functions/timeweb-list-apps/index.ts
@@ -1,42 +1,11 @@
 import { corsHeaders } from "../_shared/cors.ts";
 
 Deno.serve(async (req) => {
-  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
-  const token = Deno.env.get("TIMEWEB_API_TOKEN");
-  if (!token) return new Response(JSON.stringify({ error: "no token" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
-  const auth = { Authorization: `Bearer ${token}` };
-  const url = new URL(req.url);
-  const appId = url.searchParams.get("app_id");
-  const action = url.searchParams.get("action"); // "deploy" to force new deploy
-  const commit = url.searchParams.get("commit");
-
-  try {
-    if (appId && action === "deploy") {
-      const paths = [
-        { method: "POST", path: `/api/v1/apps/${appId}/deploy`, body: commit ? { commit_sha: commit } : {} },
-        { method: "POST", path: `/api/v1/apps/${appId}/deploys`, body: commit ? { commit_sha: commit } : {} },
-      ];
-      const probes: any[] = [];
-      for (const p of paths) {
-        const r = await fetch(`https://api.timeweb.cloud${p.path}`, { method: p.method, headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(p.body) });
-        const t = await r.text();
-        probes.push({ ...p, status: r.status, body: t.slice(0, 2000) });
-      }
-      return new Response(JSON.stringify({ probes }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
-    }
-
-    if (appId) {
-      const [appR, depR] = await Promise.all([
-        fetch(`https://api.timeweb.cloud/api/v1/apps/${appId}`, { headers: auth }),
-        fetch(`https://api.timeweb.cloud/api/v1/apps/${appId}/deploys?limit=3`, { headers: auth }),
-      ]);
-      return new Response(JSON.stringify({ app: await appR.json().catch(()=>null), deploys: await depR.json().catch(()=>null) }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
-    }
-
-    const r = await fetch(`https://api.timeweb.cloud/api/v1/apps?limit=100`, { headers: auth });
-    const body = await r.json();
-    return new Response(JSON.stringify(body), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
-  } catch (e) {
-    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
+  if (req.method === "OPTIONS") {
+    return new Response("ok", { headers: corsHeaders });
   }
+  return new Response(
+    JSON.stringify({ error: "Этот способ развёртывания отключён" }),
+    { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json" } },
+  );
 });
--- a/supabase/functions/trigger-timeweb-deploy/index.ts
+++ b/supabase/functions/trigger-timeweb-deploy/index.ts
@@ -1,92 +1,11 @@
 import { corsHeaders } from "../_shared/cors.ts";
-
-const TIMEWEB_APP_ID = "225711";
-// Репозиторий для получения последнего коммита при ручном запуске
-const GITHUB_REPO = "profandrolog-rgb/tarusin-professor-site";
-const GITHUB_BRANCH = "main";
-
-async function fetchLatestCommitSha(): Promise<string | null> {
-  try {
-    const res = await fetch(
-      `https://api.github.com/repos/${GITHUB_REPO}/commits/${GITHUB_BRANCH}`,
-      { headers: { Accept: "application/vnd.github+json", "User-Agent": "tarusin-site-deploy" } },
-    );
-    if (!res.ok) {
-      console.error("GitHub API failed", res.status, await res.text());
-      return null;
-    }
-    const data = await res.json();
-    return data?.sha ?? null;
-  } catch (e) {
-    console.error("GitHub fetch error", e);
-    return null;
-  }
-}
 
 Deno.serve(async (req) => {
   if (req.method === "OPTIONS") {
     return new Response("ok", { headers: corsHeaders });
   }
-
-  const token = Deno.env.get("TIMEWEB_API_TOKEN");
-  if (!token) {
-    return new Response(JSON.stringify({ error: "TIMEWEB_API_TOKEN is not configured" }), {
-      status: 500,
-      headers: { ...corsHeaders, "Content-Type": "application/json" },
-    });
-  }
-
-  // Получаем commit_sha из тела запроса или из GitHub
-  let commitSha: string | null = null;
-  try {
-    const body = await req.json().catch(() => ({}));
-    if (typeof body?.commit_sha === "string" && /^[0-9a-f]{40}$/.test(body.commit_sha)) {
-      commitSha = body.commit_sha;
-    }
-  } catch { /* no body */ }
-
-  if (!commitSha) {
-    commitSha = await fetchLatestCommitSha();
-  }
-
-  if (!commitSha) {
-    return new Response(
-      JSON.stringify({ error: "Не удалось определить commit_sha для деплоя" }),
-      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
-    );
-  }
-
-  try {
-    const res = await fetch(`https://api.timeweb.cloud/api/v1/apps/${TIMEWEB_APP_ID}/deploy`, {
-      method: "POST",
-      headers: {
-        Authorization: `Bearer ${token}`,
-        "Content-Type": "application/json",
-      },
-      body: JSON.stringify({ commit_sha: commitSha }),
-    });
-
-    const text = await res.text();
-    let body: unknown = text;
-    try { body = JSON.parse(text); } catch { /* keep text */ }
-
-    if (!res.ok) {
-      console.error("Timeweb deploy failed", res.status, text);
-      return new Response(
-        JSON.stringify({ error: "Timeweb API error", status: res.status, body, commit_sha: commitSha }),
-        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
-      );
-    }
-
-    return new Response(JSON.stringify({ ok: true, commit_sha: commitSha, body }), {
-      status: 200,
-      headers: { ...corsHeaders, "Content-Type": "application/json" },
-    });
-  } catch (e) {
-    console.error("Trigger error", e);
-    return new Response(JSON.stringify({ error: "Internal error" }), {
-      status: 500,
-      headers: { ...corsHeaders, "Content-Type": "application/json" },
-    });
-  }
+  return new Response(
+    JSON.stringify({ error: "Этот способ развёртывания отключён" }),
+    { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json" } },
+  );
 });
--- /dev/null
+++ b/src/test/retiredTimewebFunctions.test.ts
@@ -0,0 +1,35 @@
+import { readFileSync } from "node:fs";
+import { runInNewContext } from "node:vm";
+import ts from "typescript";
+import { describe, expect, it, vi } from "vitest";
+
+describe("Retired Timeweb deployment endpoints", () => {
+  for (const name of ["timeweb-list-apps", "trigger-timeweb-deploy"]) {
+    for (const method of ["GET", "POST", "OPTIONS"]) {
+      it(`${name}: ${method} cannot read secrets or contact deployment services`, async () => {
+        const source = readFileSync(`supabase/functions/${name}/index.ts`, "utf8")
+          .replace(/^import .*;\s*/m, "");
+        const code = ts.transpileModule(source, {
+          compilerOptions: { target: ts.ScriptTarget.ES2022 },
+        }).outputText;
+        let handler: ((req: Request) => Promise<Response>) | undefined;
+        const fetch = vi.fn(() => { throw new Error("Deployment service must not be called"); });
+        const getEnv = vi.fn(() => { throw new Error("Deployment secrets must not be read"); });
+        runInNewContext(code, {
+          Deno: { serve: (fn: typeof handler) => { handler = fn; }, env: { get: getEnv } },
+          corsHeaders: { "Access-Control-Allow-Origin": "*" },
+          Response, fetch,
+        });
+        if (!handler) throw new Error("Handler not registered");
+        const response = await handler(new Request(
+          "https://example.test?app_id=225711&action=deploy&commit=" + "a".repeat(40),
+          { method, ...(method === "POST" ? { body: JSON.stringify({ commit_sha: "b".repeat(40) }) } : {}) },
+        ));
+        expect(response.status).toBe(method === "OPTIONS" ? 200 : 410);
+        expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
+        expect(fetch).not.toHaveBeenCalled();
+        expect(getEnv).not.toHaveBeenCalled();
+      });
+    }
+  }
+});
```

## Зафиксированный список выбранных замечаний (81)

- `lov_finding_021722e03e77eb7c` — public.analytics_irt_plans_per_month(date,date,text,text)
- `lov_finding_04e70d470f6da0df` — supabase/functions/send-patient-memo/index.ts
- `lov_finding_0dccb2e2c732227a` — backups signed links
- `lov_finding_0f274dc448e85f5d` — supabase/functions/research-review-orchestrate/index.ts
- `lov_finding_0f32d69f370ebec9` — Parents-material lead CSV export
- `lov_finding_1794cebaf2967832` — src/pages/AdminMedicalReferences.tsx
- `lov_finding_19909ca51c64d620` — supabase/functions/text-spellcheck/index.ts
- `lov_finding_2127d6930299d2d0` — supabase/functions/interpret-metabolic-indices/index.ts
- `lov_finding_23abf2e2d7e4f462_6cdf554f` — supabase/functions/ai-pubmed/index.ts
- `lov_finding_23abf2e2d7e4f462_9c90bbce` — supabase/functions/ai-pubmed/index.ts
- `lov_finding_253b6041fc197d34` — supabase/functions/enrich-video/index.ts
- `lov_finding_2a5bc082038b58b3` — public.analytics_top_templates(date,date,text,text,int4)
- `lov_finding_2b94c81bcc18f499` — supabase/functions/translate-rubrics-batch/index.ts
- `lov_finding_2c807c2447cb3176` — supabase/functions/parse-medical-pdf/index.ts
- `lov_finding_2f7c0d3673306a06` — supabase/functions/surgery-referral-bot/index.ts
- `lov_finding_2fd009d8ab5121bb_13a12f9b` — ReviewPrintView annotation
- `lov_finding_2fd009d8ab5121bb_b4adee68` — ReviewPrintView review content
- `lov_finding_34e66622ca4e7855` — supabase/functions/article-video-filebrowser/index.ts
- `lov_finding_41c421c48348d6c7` — supabase/functions/extract-visit-labs/index.ts
- `lov_finding_4a2b6965ed470db3` — supabase/functions/translate-content/index.ts
- `lov_finding_4b7de85bffae5200` — Patient backup CSV export
- `lov_finding_4c9faaea5a96801c` — supabase/functions/generate-image/index.ts
- `lov_finding_4cb8b2f7a3203334` — supabase/functions/extract-visit-labs/index.ts
- `lov_finding_4f9526a13cdc14af` — supabase/functions/patient-chat/index.ts
- `lov_finding_50031e8401f75256_de8cfcb4` — supabase/functions/ai-chat/index.ts
- `lov_finding_50031e8401f75256_f24d4b54` — supabase/functions/ai-chat/index.ts
- `lov_finding_51e7db71ec3346de` — supabase/functions/generate-image/index.ts
- `lov_finding_586ab6978c82731a` — public.analytics_irt_top_protocols(date,date,text,text)
- `lov_finding_5ac8747d8b4d1a46` — supabase/functions/summarize-patient-anamnesis/index.ts
- `lov_finding_5d85c56a49fc75c6` — public.analytics_irt_nosology_distribution(date,date,text,text)
- `lov_finding_5df1268df57fdd8f` — Treatment-plan search CSV export
- `lov_finding_5eb5134830bde42e` — supabase/functions/research-materials-signurl/index.ts
- `lov_finding_659ca67bd17c4d15` — supabase/functions/enrich-video/index.ts
- `lov_finding_67b90dbd46094867` — supabase/functions/timeweb-list-apps/index.ts
- `lov_finding_7030f0ed44ece46a_0a2f474c` — public.analytics_doctors_list()
- `lov_finding_7030f0ed44ece46a_3be70c29` — public.analytics_doctors_list()
- `lov_finding_7030f0ed44ece46a_41ac9430` — public.analytics_duration_histogram(date,date,text,text)
- `lov_finding_7030f0ed44ece46a_a2160816` — public.analytics_avg_cost_by_tag(date,date,text,text)
- `lov_finding_77118b3c5c3b4434` — public.analytics_irt_meridian_distribution(date,date,text,text)
- `lov_finding_7b45aa3205d3095a` — supabase/functions/article-video-filebrowser/index.ts
- `lov_finding_80cc3a9f6e2dbc76_6005523c` — generated-images signed links
- `lov_finding_80cc3a9f6e2dbc76_755e8b12` — Entry: A user with the linked-cabinet admin grant can open a conversation and receive one-hour bearer links for its attachments and generated images. The execut
- `lov_finding_88c82a38d6bfce36` — ai-agent: treatment_catalog_search query filter
- `lov_finding_8a3cf3c1c0da674b_558aab04` — public.analytics_irt_meridian_trends(date,date,text,text)
- `lov_finding_8a3cf3c1c0da674b_c76d1c81` — public.analytics_irt_compare_periods(date,date,text,text)
- `lov_finding_8a3cf3c1c0da674b_e70ddf34` — public.analytics_irt_plans_last_12m(text,text)
- `lov_finding_8df4c0479c6bb47e` — supabase/functions/parse-medical-pdf/index.ts — medical-document extraction logs
- `lov_finding_8ec334b5dd0be0a7` — supabase/functions/transcribe-video/index.ts
- `lov_finding_94cf4d6577a536c6` — public.analytics_irt_plans_last_12m(text,text)
- `lov_finding_9559eafe7594ebc9` — supabase/functions/translate-watchdog/index.ts
- `lov_finding_996a1ccc64e42429` — Research review PDF export HTML
- `lov_finding_a4c54f4b77dde781` — public.analytics_top_catalog(date,date,text,text,int4)
- `lov_finding_a6ad8900130e2bd8` — notify-telegram-appointment
- `lov_finding_ac362775dd5bf907` — supabase/functions/index-video/index.ts
- `lov_finding_ad7afcbb0ebe1bd2` — src/pages/AdminAnalytics.tsx
- `lov_finding_afa87364094368f0` — public.analytics_irt_meridian_trends(date,date,text,text)
- `lov_finding_b136377cac1de774_12e88b7a` — public.analytics_irt_meridian_distribution(date,date,text,text)
- `lov_finding_b136377cac1de774_3460b7b4` — public.analytics_irt_plans_per_month(date,date,text,text)
- `lov_finding_b136377cac1de774_e1542f32` — public.analytics_irt_modality_usage(date,date,text,text)
- `lov_finding_b77c1e0e87940c41` — public.blog_comments
- `lov_finding_b7f149c31db1dc75` — supabase/functions/ai-pubmed-fulltext/index.ts
- `lov_finding_bbef07da4c1639b3` — supabase/functions/research-review-import/index.ts
- `lov_finding_bc8d49657d0e5efc` — supabase/functions/ai-council/index.ts
- `lov_finding_c151db4c08cd6cc1` — public.analytics_section_usage(date,date,text,text)
- `lov_finding_c1ca6be159065996` — supabase/functions/backup-treatment-data/index.ts
- `lov_finding_c386cb527edefd88` — supabase/functions/trigger-timeweb-deploy/index.ts
- `lov_finding_c64f3fe1276b6e4f` — patient-documents signed links
- `lov_finding_c9a8555be0eb8797` — supabase/functions/index-video/index.ts
- `lov_finding_cc056254685a7cce` — OrchestratorArtifacts draft preview
- `lov_finding_d75de80dcf540a34` — public.analytics_plans_per_month(date,date,text,text)
- `lov_finding_dab99db8eb53c13c` — public.analytics_irt_dashboard(date,date,text,text,int4)
- `lov_finding_e21e380c875621f5` — public.analytics_irt_nosology_distribution(date,date,text,text)
- `lov_finding_e456491420dd9085` — supabase/functions/ai-agent/index.ts
- `lov_finding_e4a1006b90cd7aac` — supabase/functions/index-video/index.ts
- `lov_finding_e5dc4a03f763c981` — supabase/functions/translate-content/index.ts
- `lov_finding_ec3b5541f7232644` — research-materials-analyze
- `lov_finding_edd66577e687284b` — supabase/functions/ai-agent/index.ts
- `lov_finding_f8552e060f92fcbc` — supabase/functions/timeweb-list-apps/index.ts
- `lov_finding_f9e480ca5083786c` — public.analytics_irt_top_points(date,date,text,text)
- `lov_finding_fa6b0e212475d7b7` — public.analytics_irt_modality_usage(date,date,text,text)
- `lov_finding_fc67840de0694d07` — supabase/functions/research-materials-extract/index.ts
