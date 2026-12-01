# Этап 2А: защита трёх клинических функций

Только выбранные замечания:
- `lov_finding_5ac8747d8b4d1a46`: сбор анамнеза чужого пациента.
- `lov_finding_4cb8b2f7a3203334`: извлечение и запись анализов чужого пациента.
- `lov_finding_2127d6930299d2d0`: изменение метаболической карты без роли администратора.

## Доступ

Перед чтением клинических данных и вызовом ИИ проверяется серверная роль `admin` через существующую `has_role`. Без сессии/при неверной сессии — 401; без этой роли или при ошибке её проверки — 403. У существующего врача-администратора работа сохраняется. Роли `surgeon`, `editor` и `parent` не получают новые права на анамнез, лабораторию и изменение метаболической карты: текущие правила лаборатории и карты разрешают эти операции только администратору. Роль `doctor` в проект не добавляется.

## Объём

Три существующих функции и один новый файл проверок. Маршрутизация, CORS, модели ИИ, расчёты, галереи, конфигурация, зависимости и данные пациентов не меняются. Развёртывание этих новых правок и публикация — только по отдельной команде. Остальные выбранные замечания остаются следующими этапами; исправленными не отмечаются.

## Проверки после согласования

Для каждой функции: отсутствие сессии; неверная сессия; отказ ролям parent/editor/surgeon; ошибка проверки роли; успешный доступ администратора. Отказ должен произойти до чтения пациентов и вызова ИИ. После изменения — проверка существующего кабинета и функции под учётной записью администратора без изменения существующих пациентов.

## Точный diff функций

```diff
--- a/supabase/functions/summarize-patient-anamnesis/index.ts
+++ b/supabase/functions/summarize-patient-anamnesis/index.ts
@@ -45,6 +45,14 @@
     const { data: claims, error: claimsErr } = await authed.auth.getClaims(authHeader.replace("Bearer ", ""));
     if (claimsErr || !claims?.claims) {
       return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
+    }
+
+    const { data: isAdmin, error: roleError } = await authed.rpc("has_role", {
+      _user_id: claims.claims.sub,
+      _role: "admin",
+    });
+    if (roleError || isAdmin !== true) {
+      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
     }
 
     const body = await req.json().catch(() => ({}));
```

```diff
--- a/supabase/functions/extract-visit-labs/index.ts
+++ b/supabase/functions/extract-visit-labs/index.ts
@@ -110,6 +110,13 @@
     const { data: userData, error: userErr } = await userClient.auth.getUser();
     if (userErr || !userData?.user) {
       return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
+    }
+    const { data: isAdmin, error: roleError } = await userClient.rpc('has_role', {
+      _user_id: userData.user.id,
+      _role: 'admin',
+    });
+    if (roleError || isAdmin !== true) {
+      return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
     }
     if (!LOVABLE_API_KEY) {
       return new Response(JSON.stringify({ error: 'AI not configured' }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
```

```diff
--- a/supabase/functions/interpret-metabolic-indices/index.ts
+++ b/supabase/functions/interpret-metabolic-indices/index.ts
@@ -22,6 +22,27 @@
 Deno.serve(async (req) => {
   if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
   try {
+    const auth = req.headers.get("Authorization");
+    if (!auth?.startsWith("Bearer ")) {
+      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
+    }
+    const url = Deno.env.get("SUPABASE_URL");
+    const anon = Deno.env.get("SUPABASE_ANON_KEY");
+    if (!url || !anon) {
+      return new Response(JSON.stringify({ error: "Internal error" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
+    }
+    const authed = createClient(url, anon, { global: { headers: { Authorization: auth } } });
+    const { data: claims, error: claimsError } = await authed.auth.getClaims(auth.slice(7));
+    if (claimsError || !claims?.claims?.sub) {
+      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
+    }
+    const { data: isAdmin, error: roleError } = await authed.rpc("has_role", {
+      _user_id: claims.claims.sub,
+      _role: "admin",
+    });
+    if (roleError || isAdmin !== true) {
+      return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
+    }
     const { patient_id, indices, patient_sex, force } = await req.json();
     if (!patient_id || !Array.isArray(indices)) {
       return new Response(JSON.stringify({ error: "patient_id and indices[] required" }), {
```

## Точный diff нового теста

```diff
--- /dev/null
+++ b/src/test/clinicalFunctionRoles.test.ts
@@ -0,0 +1,101 @@
+import { readFileSync } from 'node:fs';
+import { runInNewContext } from 'node:vm';
+import ts from 'typescript';
+import { describe, expect, it, vi } from 'vitest';
+
+const names = ['summarize-patient-anamnesis', 'extract-visit-labs', 'interpret-metabolic-indices'];
+
+async function invoke(name: string, role: string, authenticated = true, roleFails = false, token = true, method = 'POST') {
+  const source = readFileSync(`supabase/functions/${name}/index.ts`, 'utf8')
+    .replace(/^import .*;\s*$/gm, '');
+  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
+  let handler: ((req: Request) => Promise<Response>) | undefined;
+  const from = vi.fn((table: string) => {
+    const result = { data: table === 'patients' ? { full_name: 'Synthetic patient' } : [], error: null };
+    const query: Record<string, unknown> = {};
+    for (const key of ['select', 'eq', 'order']) query[key] = () => query;
+    query.maybeSingle = async () => table === 'metabolic_maps'
+      ? { data: { id: 'synthetic-map', indices_interpretation: { hash: 'cached-hash', groups: [] } }, error: null }
+      : result;
+    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
+    return query;
+  });
+  const rpc = vi.fn(async (_name: string, args: Record<string, string>) => ({
+    data: !roleFails && authenticated && role === args._role,
+    error: roleFails ? new Error('Role check failed') : null,
+  }));
+  const claims = async () => ({ data: authenticated ? { claims: { sub: 'verified-user' } } : null, error: authenticated ? null : new Error('Invalid token') });
+  const createClient = vi.fn(() => ({
+    auth: { getClaims: claims, getUser: async () => ({ data: { user: authenticated ? { id: 'verified-user' } : null }, error: authenticated ? null : new Error('Invalid token') }) },
+    rpc, from,
+  }));
+  const fetch = vi.fn(() => { throw new Error('AI must not be called'); });
+  runInNewContext(code, {
+    Deno: { serve: (fn: typeof handler) => { handler = fn; }, env: { get: (key: string) => key === 'SUPABASE_URL' ? 'https://example.test' : 'test-value' } },
+    createClient, fetch, Response, Request, TextEncoder,
+    crypto: { subtle: { digest: async () => new Uint8Array([0]).buffer } },
+    console, setTimeout, clearTimeout,
+    callWithFallback: fetch, extractCompletion: vi.fn(),
+  });
+  if (!handler) throw new Error('Handler not registered');
+  // Match the deterministic digest used above without calling AI.
+  if (name === 'interpret-metabolic-indices') {
+    from.mockImplementation(() => {
+      const query: Record<string, unknown> = {};
+      for (const key of ['select', 'eq']) query[key] = () => query;
+      query.maybeSingle = async () => ({ data: { id: 'synthetic-map', indices_interpretation: { hash: '00', groups: [] } }, error: null });
+      return query;
+    });
+  }
+  const req = new Request('https://example.test', {
+    method,
+    headers: token ? { Authorization: 'Bearer synthetic-token', 'Content-Type': 'application/json' } : {},
+    ...(method === 'POST' ? { body: JSON.stringify({ patient_id: 'synthetic-patient', indices: [] }) } : {}),
+  });
+  const response = await handler(req);
+  return { response, from, rpc, fetch };
+}
+
+for (const name of names) {
+  describe(`${name}: clinical role protection`, () => {
+    it('rejects a missing session before reading patient data', async () => {
+      const r = await invoke(name, 'admin', true, false, false);
+      expect(r.response.status).toBe(401);
+      expect(r.from).not.toHaveBeenCalled();
+      expect(r.fetch).not.toHaveBeenCalled();
+    });
+    it('rejects an invalid session before reading patient data', async () => {
+      const r = await invoke(name, 'admin', false);
+      expect(r.response.status).toBe(401);
+      expect(r.from).not.toHaveBeenCalled();
+      expect(r.fetch).not.toHaveBeenCalled();
+    });
+    for (const role of ['parent', 'editor', 'surgeon']) {
+      it(`denies ${role} access to administrator-only clinical data`, async () => {
+        const r = await invoke(name, role);
+        expect(r.response.status).toBe(403);
+        expect(r.from).not.toHaveBeenCalled();
+        expect(r.fetch).not.toHaveBeenCalled();
+        expect(r.rpc).toHaveBeenCalledWith('has_role', { _user_id: 'verified-user', _role: 'admin' });
+      });
+    }
+    it('fails closed when the server cannot verify the role', async () => {
+      const r = await invoke(name, 'admin', true, true);
+      expect(r.response.status).toBe(403);
+      expect(r.from).not.toHaveBeenCalled();
+      expect(r.fetch).not.toHaveBeenCalled();
+    });
+    it('preserves administrator access to existing empty-history/cache paths', async () => {
+      const r = await invoke(name, 'admin');
+      expect(r.response.status).toBe(200);
+      expect(r.from).toHaveBeenCalled();
+      expect(r.rpc).toHaveBeenCalledWith('has_role', { _user_id: 'verified-user', _role: 'admin' });
+      expect(r.fetch).not.toHaveBeenCalled();
+    });
+    it('preserves OPTIONS without patient access', async () => {
+      const r = await invoke(name, 'parent', false, false, false, 'OPTIONS');
+      expect(r.response.status).toBe(200);
+      expect(r.from).not.toHaveBeenCalled();
+    });
+  });
+}
```
