// Автозамена снятых и снимаемых моделей ИИ на старшие версии того же семейства —
// без участия администратора.
//
// Поставщики регулярно снимают модели (10.12.2026 из OpenRouter пропала
// gemini-2.5-flash и сломала латынь в рецептах; 11.12 снимаются gpt-5 и gpt-5-mini).
// Этот модуль перехватывает POST-запросы к моделям (OpenRouter, шлюз Lovable,
// Anthropic) и перед отправкой сверяет модель с живым каталогом поставщика:
//   • модель есть и не снимается в ближайшие 7 дней — запрос уходит как есть;
//   • модели нет или у неё назначена дата снятия — подставляется самая новая
//     модель того же разработчика, линейки и класса (mini→mini, sonnet→sonnet,
//     flash→flash…), не старше исходной и не дороже её более чем в 4 раза;
//   • каталог недоступен или преемника нет — запрос уходит как есть
//     (дальше срабатывают запасные ступени modelChain).
// Подключение: `import "../_shared/modelSuccessor.ts";` в функции (modelChain
// подключает его сам). Повторное подключение безопасно.

export type Gateway = "openrouter" | "lovable" | "anthropic";

export interface CatalogModel {
  id: string;
  created?: number; // секунды
  expiration?: number | null; // секунды
  price?: number | null; // за токен запроса
  textOut?: boolean;
}

const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
const FAIL_TTL_MS = 10 * 60 * 1000;
const EXPIRY_HORIZON_S = 7 * 24 * 60 * 60;
const MAX_PRICE_RATIO = 4;

/** Слова, задающие класс модели: преемник обязан иметь тот же набор. */
const TIER_WORDS = [
  "fable", "mythos", "opus", "sonnet", "haiku",
  "flash", "lite", "pro", "max", "mini", "nano", "plus", "prime",
  "luna", "sol", "terra", "astra", "lightning", "ultra", "super",
  "image", "transcribe", "tts", "audio", "embedding", "vision", "vl", "omni",
  "code", "coder", "thinking", "reasoning", "chat", "instruct", "search", "research",
  "deep", "fast", "turbo", "large", "medium", "small", "cyber", "legal", "online",
];
const TIER_SET = new Set(TIER_WORDS);

export function gatewayOfUrl(url: string): Gateway | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  // Decisions API (Snap, Jev): версии проверяющих закреплены, преемника не подставляем.
  if (u.hostname === "openrouter.ai" && u.pathname === "/api/v1/decisions") return null;
  if (u.hostname === "openrouter.ai" && u.pathname.startsWith("/api/v1/")) return "openrouter";
  if (u.hostname === "ai.gateway.lovable.dev" && u.pathname.startsWith("/v1/")) return "lovable";
  if (u.hostname === "api.anthropic.com" && u.pathname.startsWith("/v1/messages")) return "anthropic";
  return null;
}

interface Family { vendor: string; product: string; tiers: string; version: number[] }

/** Разбор id: разработчик, линейка (gpt, gemini, claude…), класс и номер версии. */
export function familyOf(id: string): Family {
  const clean = id.replace(/:[a-z-]+$/i, "").toLowerCase();
  const [vendor, rest0] = clean.includes("/") ? [clean.split("/")[0], clean.split("/").slice(1).join("/")] : ["anthropic", clean];
  // даты-версии (20251001, 0813, 2512) — не часть номера модели
  const rest = rest0.replace(/-(?:19|20)\d{6}\b/g, "").replace(/-\d{4}\b/g, "");
  // preview/exp/latest — стадия выпуска, а не класс модели
  const parts = rest.split(/[-_]/).filter((p) => p && !/^(?:preview|exp|beta|alpha|free|latest)$/.test(p));
  let product = "";
  const tiers: string[] = [];
  const version: number[] = [];
  for (const p of parts) {
    const m = p.match(/^([a-z]+)?(\d+(?:\.\d+)*)?([a-z]+)?$/);
    if (!m) continue;
    const [, word, num, tail] = m;
    // Первое слово — линейка; все остальные слова (mini, sonnet, codex, omni…) —
    // класс: у преемника они должны совпадать, иначе gpt-5-mini «заменится» на codex-mini.
    if (word && !product && !TIER_SET.has(word)) product = word;
    else if (word) tiers.push(word);
    if (num) for (const n of num.split(".")) version.push(Number(n));
    if (tail) tiers.push(tail);
  }
  return { vendor, product, tiers: [...new Set(tiers)].sort().join("+"), version };
}

function cmpVersion(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

const isVariant = (id: string) => /:/.test(id) || /(?:^|[-/])(?:preview|exp|beta|alpha|free)(?:$|[-:])/i.test(id);

/**
 * Решение по одной модели. null — менять не нужно (или нечем).
 * Чистая функция: удобна для тестов.
 */
export function pickSuccessor(
  id: string,
  catalog: CatalogModel[],
  nowSec = Math.floor(Date.now() / 1000),
  knownPrice?: number | null,
): { to: string; reason: "missing" | "expiring" } | null {
  if (!id || !catalog.length) return null;
  const byId = new Map(catalog.map((m) => [m.id, m]));
  const base = id.replace(/:[a-z-]+$/i, "");
  const own = byId.get(id) ?? byId.get(base);
  const expiringSoon = (m?: CatalogModel) => !!m?.expiration && m.expiration - nowSec < EXPIRY_HORIZON_S;
  let reason: "missing" | "expiring";
  if (!own) reason = "missing";
  else if (expiringSoon(own)) reason = "expiring";
  else return null;

  const fam = familyOf(id);
  const ownPrice = own?.price ?? knownPrice ?? null;
  const fits = (m: CatalogModel, sameProduct: boolean, allowPreview = false) => {
    if (m.id === id || m.id === base || m.textOut === false) return false;
    if (/:/.test(m.id) || (!allowPreview && isVariant(m.id))) return false;
    if (m.id.includes("/") !== id.includes("/")) return false; // тот же формат id, что у поставщика
    if (expiringSoon(m) || (m.expiration && m.expiration <= nowSec)) return false;
    const f = familyOf(m.id);
    if (f.vendor !== fam.vendor || f.tiers !== fam.tiers) return false;
    if (sameProduct && f.product !== fam.product) return false;
    if (own?.created && m.created && m.created < own.created) return false;
    if (cmpVersion(f.version, fam.version) < 0 && (!own?.created || !m.created)) return false;
    if (ownPrice && m.price && ownPrice > 0 && m.price > ownPrice * MAX_PRICE_RATIO) return false;
    return true;
  };
  const newestFirst = (a: CatalogModel, b: CatalogModel) =>
    (b.created ?? 0) - (a.created ?? 0) || cmpVersion(familyOf(b.id).version, familyOf(a.id).version);
  const stable = catalog.filter((m) => !isVariant(m.id));
  // Сначала стабильные модели той же линейки, затем любой линейки разработчика;
  // предварительные (preview) — только если стабильных преемников нет.
  const loose = catalog.filter((m) => !/:/.test(m.id));
  const pick = stable.filter((m) => fits(m, true)).sort(newestFirst)[0]
    ?? stable.filter((m) => fits(m, false)).sort(newestFirst)[0]
    ?? loose.filter((m) => fits(m, true, true)).sort(newestFirst)[0];
  return pick ? { to: pick.id, reason } : null;
}

// ─── Каталоги ────────────────────────────────────────────────────────────

type Cached = { at: number; list: CatalogModel[] | null };
const cache = new Map<Gateway, Cached>();
const inflight = new Map<Gateway, Promise<CatalogModel[] | null>>();
let rawFetch: typeof fetch = globalThis.fetch.bind(globalThis);

const env = (k: string): string | undefined => (globalThis as any).Deno?.env?.get?.(k) ?? (globalThis as any).process?.env?.[k];

async function loadCatalog(gw: Gateway): Promise<CatalogModel[] | null> {
  const signal = AbortSignal.timeout(3500);
  try {
    if (gw === "openrouter") {
      const r = await rawFetch("https://openrouter.ai/api/v1/models", { signal });
      if (!r.ok) return null;
      const data = (await r.json())?.data ?? [];
      return data.map((m: any) => ({
        id: m.id,
        created: m.created,
        expiration: m.expiration_date ? Math.floor(Date.parse(m.expiration_date) / 1000) : null,
        price: m.pricing?.prompt != null ? Number(m.pricing.prompt) : null,
        textOut: Array.isArray(m.architecture?.output_modalities) ? m.architecture.output_modalities.includes("text") : undefined,
      }));
    }
    if (gw === "lovable") {
      const key = env("LOVABLE_API_KEY");
      if (!key) return null;
      const r = await rawFetch("https://ai.gateway.lovable.dev/v1/models", { headers: { Authorization: `Bearer ${key}` }, signal });
      if (!r.ok) return null;
      const data = (await r.json())?.data ?? [];
      // Неполный каталог шлюза опаснее его отсутствия: подменили бы рабочую модель.
      if (data.length < 10) return null;
      return data.map((m: any) => ({ id: m.id, created: m.created }));
    }
    const key = env("ANTHROPIC_API_KEY");
    if (!key) return null;
    const r = await rawFetch("https://api.anthropic.com/v1/models?limit=1000", {
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      signal,
    });
    if (!r.ok) return null;
    const data = (await r.json())?.data ?? [];
    return data.map((m: any) => ({ id: m.id, created: m.created_at ? Math.floor(Date.parse(m.created_at) / 1000) : undefined }));
  } catch {
    return null;
  }
}

export async function catalogFor(gw: Gateway): Promise<CatalogModel[] | null> {
  const hit = cache.get(gw);
  if (hit && Date.now() - hit.at < (hit.list ? CATALOG_TTL_MS : FAIL_TTL_MS)) return hit.list;
  let p = inflight.get(gw);
  if (!p) {
    p = loadCatalog(gw).then((list) => {
      cache.set(gw, { at: Date.now(), list: list && list.length ? list : null });
      inflight.delete(gw);
      return list && list.length ? list : null;
    });
    inflight.set(gw, p);
  }
  return p;
}

const decided = new Map<string, string | null>();

/** Модель, которую стоит отправить вместо `id` (или сам `id`). Никогда не бросает. */
export async function resolveModel(gw: Gateway, id: string): Promise<string> {
  const key = `${gw}|${id}`;
  if (decided.has(key)) return decided.get(key) ?? id;
  const catalog = await catalogFor(gw);
  if (!catalog) return id; // без каталога решение не кэшируем
  const s = pickSuccessor(id, catalog);
  decided.set(key, s?.to ?? null);
  setTimeout(() => decided.delete(key), CATALOG_TTL_MS);
  if (s) console.warn(`[model-successor] ${gw}: ${id} → ${s.to} (${s.reason === "missing" ? "снята" : "снимается"})`);
  return s?.to ?? id;
}

/** Перепись тела запроса: model и (для OpenRouter) список models. */
export async function rewriteBody(gw: Gateway, body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  let changed = false;
  const next = { ...body };
  if (typeof body.model === "string" && body.model) {
    const to = await resolveModel(gw, body.model);
    if (to !== body.model) { next.model = to; changed = true; }
  }
  if (gw === "openrouter" && Array.isArray(body.models)) {
    const list = await Promise.all((body.models as unknown[]).map((m) => (typeof m === "string" ? resolveModel(gw, m) : m)));
    if (list.some((m, i) => m !== (body.models as unknown[])[i])) { next.models = [...new Set(list)]; changed = true; }
  }
  return changed ? next : null;
}

// ─── Перехват fetch ──────────────────────────────────────────────────────

const MARK = Symbol.for("tarusin.modelSuccessor");

export function installModelSuccessor(): void {
  const g = globalThis as any;
  if (g[MARK] || typeof g.fetch !== "function") return;
  rawFetch = g.fetch.bind(g);
  const original = rawFetch;
  g.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      const gw = method === "POST" ? gatewayOfUrl(url) : null;
      if (gw && init && typeof init.body === "string" && init.body.length < 50_000_000) {
        const body = JSON.parse(init.body);
        if (body && typeof body === "object") {
          const next = await rewriteBody(gw, body);
          if (next) return original(input, { ...init, body: JSON.stringify(next) });
        }
      }
    } catch {
      /* не JSON или каталог недоступен — отправляем как есть */
    }
    return original(input, init);
  };
  g[MARK] = true;
}

installModelSuccessor();
