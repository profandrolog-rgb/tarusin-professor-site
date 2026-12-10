#!/usr/bin/env node
// Автопроверка рабочего кабинета на боевом tarusin.pro после каждой выкладки.
//
// Служебная учётная запись smoke-test@tarusin.pro без пароля: вход только через
// служебный ключ (magic link генерируется на сервере, письмо не отправляется),
// случайный пароль при создании нигде не сохраняется. Роль admin нужна, чтобы
// открыть кабинет и рецепты; данные пациентов в отчёт не попадают — только
// счётчики и наличие элементов.
//
// Сценарий: вход → кабинет → список визитов → история рецептов → создание
// тестового пациента и протокола (номер истории «ТЕСТ-АВТО», счётчик историй не
// расходуется) → страница протокола: вкладки, анализы, каталог операций →
// удаление тестовых записей → выход.
//
// Нужны: SUPABASE_SERVICE_ROLE_KEY, VITE_SUPABASE_URL/PUBLISHABLE_KEY (.env).
import { readFileSync, appendFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright";

const SITE = process.env.SMOKE_SITE || "https://tarusin.pro";
const EMAIL = "smoke-test@tarusin.pro";
const env = Object.fromEntries(
  readFileSync(".env", "utf8").split("\n").filter((l) => /^VITE_SUPABASE_/.test(l))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^["']|["']$/g, "").trim()]; }),
);
const SB = env.VITE_SUPABASE_URL;
const ANON = env.VITE_SUPABASE_PUBLISHABLE_KEY;
const SRK = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SB || !ANON || !SRK) { console.log("SKIP: нет ключей"); process.exit(2); }

const results = [];
const ok = (name, detail = "") => results.push({ name, ok: true, detail });
const fail = (name, detail = "") => results.push({ name, ok: false, detail });

const admin = (path, init = {}) => fetch(`${SB}${path}`, {
  ...init,
  headers: { apikey: SRK, Authorization: `Bearer ${SRK}`, "Content-Type": "application/json", ...(init.headers || {}) },
  signal: AbortSignal.timeout(20000),
});

async function session() {
  // 1) служебный пользователь (повторное создание → 422, это нормально)
  await admin("/auth/v1/admin/users", {
    method: "POST",
    body: JSON.stringify({ email: EMAIL, email_confirm: true, password: randomBytes(24).toString("base64url"), user_metadata: { purpose: "post-deploy smoke test" } }),
  });
  // 2) одноразовая ссылка входа — письмо не отправляется
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email: EMAIL }) })).json();
  const userId = link?.user?.id ?? link?.id;
  const tokenHash = link?.properties?.hashed_token ?? link?.hashed_token;
  if (!userId || !tokenHash) throw new Error("generate_link не вернул токен");
  // 3) роль admin (идемпотентно)
  await admin("/rest/v1/user_roles?on_conflict=user_id,role", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify({ user_id: userId, role: "admin" }),
  });
  // 4) обмен на сессию
  const r = await fetch(`${SB}/auth/v1/verify`, {
    method: "POST",
    headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "magiclink", token_hash: tokenHash }),
    signal: AbortSignal.timeout(20000),
  });
  const s = await r.json();
  if (!s?.access_token) throw new Error(`verify: HTTP ${r.status}`);
  return { ...s, expires_at: s.expires_at ?? Math.floor(Date.now() / 1000) + (s.expires_in ?? 3600) };
}

const asUser = (tok) => (path, init = {}) => fetch(`${SB}${path}`, {
  ...init,
  headers: { apikey: ANON, Authorization: `Bearer ${tok}`, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers || {}) },
  signal: AbortSignal.timeout(20000),
});

let patientId = null;
let visitId = null;
let sess = null;
const browser = await chromium.launch();
try {
  sess = await session();
  ok("Вход служебной записи", "magic link → сессия");
  const api = asUser(sess.access_token);

  const page = await browser.newPage();
  const consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(String(e).slice(0, 200)));
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });

  await page.goto(`${SITE}/`, { waitUntil: "domcontentloaded", timeout: 60000 });
  const keys = await page.evaluate(() => Object.keys(localStorage));
  const storageKey = keys.find((k) => /^sb-.+-auth-token$/.test(k)) || "sb-api2-auth-token";
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [storageKey, JSON.stringify(sess)]);

  const visible = async (path, check, name) => {
    const t0 = Date.now();
    await page.goto(`${SITE}${path}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    try {
      const detail = await check();
      if (page.url().includes("/auth")) throw new Error("перенаправило на вход");
      const alerts = await page.locator('[role="alert"]').count();
      const toastErr = await page.locator("[data-sonner-toast][data-type='error']").count();
      if (alerts || toastErr) throw new Error(`на странице ошибки: плашек ${alerts}, уведомлений ${toastErr}`);
      ok(name, `${detail}; ${((Date.now() - t0) / 1000).toFixed(1)} с`);
    } catch (e) {
      fail(name, String(e?.message || e).slice(0, 200));
    }
  };

  await visible("/cabinet", async () => {
    await page.getByText("Новый диалог").first().waitFor({ timeout: 30000 });
    return "кабинет открыт";
  }, "Кабинет ИИ");

  await visible("/admin/visits", async () => {
    await page.locator('a[href^="/admin/visits/"]').first().waitFor({ timeout: 30000 });
    return `визитов в списке: ${await page.locator('a[href^="/admin/visits/"]').count()}`;
  }, "Список визитов");

  await visible("/admin/prescriptions", async () => {
    await page.getByRole("tab", { name: "История рецептов" }).click({ timeout: 30000 });
    await page.waitForTimeout(4000);
    const empty = await page.getByText("Рецепты не найдены").count();
    if (empty) throw new Error("история рецептов пуста");
    return "история рецептов загружена";
  }, "Рецепты");

  // Тестовый пациент и протокол — через тот же API, что у кабинета (права и RLS как у врача)
  const pr = await api("/rest/v1/patients", { method: "POST", body: JSON.stringify({ full_name: "ТЕСТ Автопроверка", birth_date: "2015-01-01", history_number: "ТЕСТ-АВТО" }) });
  const prow = (await pr.json())?.[0];
  if (!pr.ok || !prow?.id) throw new Error(`создание пациента: HTTP ${pr.status}`);
  patientId = prow.id;
  const vr = await api("/rest/v1/patient_visits", { method: "POST", body: JSON.stringify({ patient_id: patientId, protocol_type: "primary_short", visit_date: new Date().toISOString().slice(0, 10) }) });
  const vrow = (await vr.json())?.[0];
  if (!vr.ok || !vrow?.id) fail("Создание протокола", `HTTP ${vr.status}`);
  else {
    visitId = vrow.id;
    ok("Создание протокола", "запись создана через API");
    await visible(`/admin/visits/${visitId}`, async () => {
      await page.getByRole("tab", { name: /Оперативное лечение/ }).click({ timeout: 30000 });
      await page.getByText("Выбрать из каталога").first().click({ timeout: 15000 });
      await page.locator('[role="dialog"] [role="checkbox"]').first().waitFor({ timeout: 20000 });
      const n = await page.locator('[role="dialog"] [role="checkbox"]').count();
      await page.keyboard.press("Escape");
      const labs = await page.getByText("Распознанные анализы визита").count();
      return `каталог операций: ${n}; блок анализов: ${labs ? "есть" : "нет"}`;
    }, "Протокол: вкладки и каталог операций");
  }
  const benign = consoleErrors.filter((e) => !/favicon|Failed to load resource: the server responded with a status of 40[134]/.test(e));
  if (benign.length) fail("Ошибки в консоли", benign.slice(0, 3).join(" | "));
  else ok("Ошибки в консоли", "нет");
} catch (e) {
  fail("Автопроверка", String(e?.message || e).slice(0, 300));
} finally {
  // уборка служебным ключом — даже если проверка упала посередине
  if (visitId) await admin(`/rest/v1/patient_visits?id=eq.${visitId}`, { method: "DELETE" }).catch(() => {});
  if (patientId) await admin(`/rest/v1/patients?id=eq.${patientId}`, { method: "DELETE" }).catch(() => {});
  await admin(`/rest/v1/patients?history_number=eq.${encodeURIComponent("ТЕСТ-АВТО")}`, { method: "DELETE" }).catch(() => {});
  if (sess?.access_token) await fetch(`${SB}/auth/v1/logout`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${sess.access_token}` } }).catch(() => {});
  await browser.close();
}

const bad = results.filter((r) => !r.ok);
const table = ["| Проверка | Итог | Подробности |", "|---|---|---|", ...results.map((r) => `| ${r.name} | ${r.ok ? "OK" : "СБОЙ"} | ${r.detail.replace(/\|/g, "/")} |`)].join("\n");
console.log(table);
if (process.env.SMOKE_REPORT) appendFileSync(process.env.SMOKE_REPORT, `${new Date().toISOString()}\n\n${table}\n`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${bad.length ? "🚨" : "✅"} Автопроверка кабинета\n\n${table}\n`);
if (bad.length && process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
  const text = `🚨 Автопроверка кабинета после выкладки: сбоев ${bad.length}\n` + bad.map((r) => `• ${r.name}: ${r.detail}`).join("\n");
  await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text }),
  }).catch(() => {});
}
process.exit(bad.length ? 1 : 0);
