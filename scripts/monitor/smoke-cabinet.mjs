#!/usr/bin/env node
// Автопроверка рабочего кабинета на боевом tarusin.pro после каждой выкладки.
//
// Служебная учётная запись smoke-test@tarusin.pro без пароля: сессию выдаёт
// Edge-функция smoke-session только по OIDC-токену GitHub Actions этого workflow
// (никаких секретов и паролей; письмо не отправляется). Роль admin нужна, чтобы
// открыть кабинет и рецепты; данные пациентов в отчёт не попадают — только
// счётчики и наличие элементов.
//
// Сценарий: вход → кабинет → список визитов → история рецептов → создание
// тестового пациента и протокола (номер истории «ТЕСТ-АВТО», счётчик историй не
// расходуется) → страница протокола: вкладки, анализы, каталог операций →
// удаление тестовых записей → выход.
//
// Нужны: permissions id-token: write, VITE_SUPABASE_URL/PUBLISHABLE_KEY (.env).
import { readFileSync, appendFileSync } from "node:fs";
import { chromium } from "playwright";

const SITE = process.env.SMOKE_SITE || "https://tarusin.pro";
const EMAIL = "smoke-test@tarusin.pro";
const env = Object.fromEntries(
  readFileSync(".env", "utf8").split("\n").filter((l) => /^VITE_SUPABASE_/.test(l))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^["']|["']$/g, "").trim()]; }),
);
const SB = env.VITE_SUPABASE_URL;
const ANON = env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!SB || !ANON) { console.log("SKIP: нет адреса базы в .env"); process.exit(2); }

const results = [];
const ok = (name, detail = "") => results.push({ name, ok: true, detail });
const fail = (name, detail = "") => results.push({ name, ok: false, detail });

// OIDC-токен GitHub Actions (permissions: id-token: write) — вместо любых секретов.
async function githubOidc() {
  const u = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, t = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!u || !t) throw new Error("нет OIDC GitHub (нужно permissions: id-token: write)");
  const r = await fetch(`${u}&audience=tarusin-smoke`, { headers: { Authorization: `Bearer ${t}` } });
  const j = await r.json();
  if (!j?.value) throw new Error("GitHub не выдал OIDC-токен");
  return j.value;
}
const smoke = async (action) => {
  const r = await fetch(`${SB}/functions/v1/smoke-session`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await githubOidc()}`, apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`smoke-session ${action}: HTTP ${r.status} ${j?.error ?? ""}`);
  return j;
};
const session = () => smoke("start");

const asUser = (tok) => (path, init = {}) => fetch(`${SB}${path}`, {
  ...init,
  headers: { apikey: ANON, Authorization: `Bearer ${tok}`, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers || {}) },
  signal: AbortSignal.timeout(20000),
});

const NAVIGATION_ATTEMPTS = 3;
const NAVIGATION_TIMEOUT_MS = 60000;
const NAVIGATION_RETRY_PAUSE_MS = 20000;
const navigationPause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const retryableNavigationError = (e) => e?.name === "TimeoutError" || /Timeout\s+\d+ms\s+exceeded|net::|ERR_[A-Z_]+|NS_ERROR_|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|NetworkError|Failed to fetch/i.test(String(e?.message || e));
const requestHostPath = (raw) => {
  try { const u = new URL(raw); return `${u.host}${u.pathname}`; }
  catch { return "неизвестный адрес"; }
};
async function gotoWithRetry(page, url, unanswered) {
  for (let attempt = 1; attempt <= NAVIGATION_ATTEMPTS; attempt++) {
    unanswered.clear();
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });
      return attempt;
    } catch (e) {
      if (!retryableNavigationError(e)) throw e;
      if (attempt === NAVIGATION_ATTEMPTS) {
        const requests = [...new Set(unanswered.values())];
        throw new Error(`сайт не открылся с серверов GitHub за ${NAVIGATION_ATTEMPTS} попытки; адрес ${requestHostPath(url)}; запросы без ответа: ${requests.length ? requests.join(", ") : "не зафиксированы"}`);
      }
      await navigationPause(NAVIGATION_RETRY_PAUSE_MS);
    }
  }
}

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

  const unanswered = new Map();
  page.on("request", (r) => { if (/^https?:\/\//.test(r.url())) unanswered.set(r, requestHostPath(r.url())); });
  page.on("response", (r) => unanswered.delete(r.request()));
  page.on("requestfinished", (r) => unanswered.delete(r));

  const mainAttempts = await gotoWithRetry(page, `${SITE}/`, unanswered);
  if (mainAttempts > 1) ok("Главная страница", `открылась; попыток: ${mainAttempts}`);
  const keys = await page.evaluate(() => Object.keys(localStorage));
  const storageKey = keys.find((k) => /^sb-.+-auth-token$/.test(k)) || "sb-api2-auth-token";
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [storageKey, JSON.stringify(sess)]);

  const visible = async (path, check, name) => {
    const t0 = Date.now();
    const attempts = await gotoWithRetry(page, `${SITE}${path}`, unanswered);
    try {
      const detail = await check();
      if (page.url().includes("/auth")) throw new Error("перенаправило на вход");
      const alerts = await page.locator('[role="alert"]').count();
      const toastErr = await page.locator("[data-sonner-toast][data-type='error']").count();
      if (alerts || toastErr) throw new Error(`на странице ошибки: плашек ${alerts}, уведомлений ${toastErr}`);
      ok(name, `${detail}; ${((Date.now() - t0) / 1000).toFixed(1)} с${attempts > 1 ? `; попыток: ${attempts}` : ""}`);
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
  // Функции кабинета ИИ пускают только администратора. Пробный вызов с заведомо
  // неверным телом: проверка роли проходит до разбора тела, модели не вызываются.
  for (const fn of ["ai-chat", "ai-council", "ai-pubmed", "ai-pubmed-fulltext", "generate-image", "analyze-documents-batch", "parse-medical-pdf"]) {
    const r = await fetch(`${SB}/functions/v1/${fn}`, {
      method: "POST",
      headers: { apikey: ANON, Authorization: `Bearer ${sess.access_token}`, "Content-Type": "application/json" },
      body: "{not-json",
      signal: AbortSignal.timeout(30000),
    }).catch((e) => ({ status: `сеть: ${e?.message || e}` }));
    try { await r.body?.cancel?.(); } catch { /* */ }
    if (r.status === 401 || r.status === 403 || typeof r.status === "string") fail(`Доступ администратора: ${fn}`, `HTTP ${r.status}`);
  }
  if (!results.some((x) => x.name.startsWith("Доступ администратора"))) ok("Доступ администратора к функциям ИИ", "7 функций пропускают администратора");

  const benign = consoleErrors.filter((e) => !/favicon|Failed to load resource: the server responded with a status of 40[134]/.test(e));
  if (benign.length) fail("Ошибки в консоли", benign.slice(0, 3).join(" | "));
  else ok("Ошибки в консоли", "нет");
} catch (e) {
  fail("Автопроверка", String(e?.message || e).slice(0, 300));
} finally {
  // уборка служебным ключом — даже если проверка упала посередине
  if (sess?.access_token) {
    const api = asUser(sess.access_token);
    if (visitId) await api(`/rest/v1/patient_visits?id=eq.${visitId}`, { method: "DELETE" }).catch(() => {});
    if (patientId) await api(`/rest/v1/patients?id=eq.${patientId}`, { method: "DELETE" }).catch(() => {});
  }
  // страховка: служебная уборка всего с номером истории «ТЕСТ-АВТО»
  await smoke("cleanup").catch((e) => fail("Уборка тестовых записей", String(e?.message || e)));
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
