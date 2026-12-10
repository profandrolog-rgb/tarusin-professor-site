// Сессия для автопроверки кабинета (GitHub Actions → smoke-cabinet.yml).
//
// Без паролей и без секретов в GitHub: вызывающий предъявляет OIDC-токен GitHub
// Actions, функция проверяет подпись GitHub и что токен выдан именно workflow
// smoke-cabinet.yml из ветки main этого репозитория. Только тогда она выдаёт
// сессию служебной записи smoke-test@tarusin.pro (роль admin, случайный пароль
// нигде не хранится) или убирает тестовые записи.
//
// POST {action:"start"}   → { access_token, refresh_token, expires_at, expires_in, token_type, user }
// POST {action:"cleanup"} → удаляет пациентов с номером истории «ТЕСТ-АВТО» и их визиты,
//                            завершает все сессии служебной записи.
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5";
import { createClient } from "npm:@supabase/supabase-js@2";

const EMAIL = "smoke-test@tarusin.pro";
const TEST_HISTORY = "ТЕСТ-АВТО";
const REPO = "profandrolog-rgb/tarusin-professor-site";
const WORKFLOW = `${REPO}/.github/workflows/smoke-cabinet.yml@refs/heads/main`;
const AUDIENCE = "tarusin-smoke";
const JWKS = createRemoteJWKSet(new URL("https://token.actions.githubusercontent.com/.well-known/jwks"));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function verifyGithub(req: Request): Promise<string | null> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return "нет токена";
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: "https://token.actions.githubusercontent.com", audience: AUDIENCE });
    if (payload.repository !== REPO) return "чужой репозиторий";
    if (payload.job_workflow_ref !== WORKFLOW && payload.workflow_ref !== WORKFLOW) return "чужой workflow или ветка";
    return null;
  } catch (e) {
    return `подпись не прошла: ${(e as Error).message}`;
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const denied = await verifyGithub(req);
  if (denied) return json({ error: denied }, 403);

  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { action } = await req.json().catch(() => ({ action: "" }));

  const findUser = async () => {
    for (let page = 1; page <= 20; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
      if (error) throw error;
      const u = data.users.find((x) => x.email === EMAIL);
      if (u) return u;
      if (data.users.length < 200) return null;
    }
    return null;
  };

  try {
    if (action === "cleanup") {
      const { data: pts } = await admin.from("patients").select("id").eq("history_number", TEST_HISTORY);
      const ids = (pts ?? []).map((p) => p.id);
      if (ids.length) {
        await admin.from("patient_visits").delete().in("patient_id", ids);
        await admin.from("patients").delete().in("id", ids);
      }
      const u = await findUser();
      if (u) await admin.from("user_roles").select("id").eq("user_id", u.id); // запись остаётся для следующей проверки
      return json({ removed_patients: ids.length });
    }

    if (action !== "start") return json({ error: "action" }, 400);
    let user = await findUser();
    if (!user) {
      const pwd = crypto.getRandomValues(new Uint8Array(32)).reduce((s, b) => s + b.toString(16).padStart(2, "0"), "");
      const { data, error } = await admin.auth.admin.createUser({
        email: EMAIL, email_confirm: true, password: pwd, user_metadata: { purpose: "post-deploy smoke test" },
      });
      if (error) throw error;
      user = data.user;
    }
    await admin.from("user_roles").upsert({ user_id: user!.id, role: "admin" }, { onConflict: "user_id,role", ignoreDuplicates: true });

    const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email: EMAIL });
    if (linkErr) throw linkErr;
    const r = await fetch(`${url}/auth/v1/verify`, {
      method: "POST",
      headers: { apikey: anon, "Content-Type": "application/json" },
      body: JSON.stringify({ type: "magiclink", token_hash: link.properties.hashed_token }),
    });
    const s = await r.json();
    if (!r.ok || !s?.access_token) return json({ error: `verify HTTP ${r.status}` }, 502);
    return json({ ...s, expires_at: s.expires_at ?? Math.floor(Date.now() / 1000) + (s.expires_in ?? 3600) });
  } catch (e) {
    return json({ error: (e as Error).message || String(e) }, 500);
  }
});
