// автозамена снятых моделей на старшие
import "./modelSuccessor.ts";
// Цепочка из трёх моделей: отказала первая — отвечает вторая, затем третья.
// Третья ступень идёт через ДРУГОГО поставщика (Lovable AI ↔ OpenRouter), чтобы
// отключённая модель, исчерпанный лимит или сбой одного шлюза не останавливали работу.
// Оба шлюза принимают одинаковое тело chat/completions, меняются только адрес, ключ и модель.

export type ChainGateway = "lovable" | "openrouter" | "anthropic";

export interface ChainAttempt {
  gateway: ChainGateway;
  url: string;
  model: string;
  key: string;
  /** true — ступень того же шлюза, что и исходный вызов: заголовки вызова сохраняются. */
  home: boolean;
}

export interface ChainKeys {
  lovable?: string;
  openrouter?: string;
}

export const CHAIN_LENGTH = 3;

const CHAT_URL: Record<"lovable" | "openrouter", string> = {
  lovable: "https://ai.gateway.lovable.dev/v1/chat/completions",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
};

/** Запасные модели по порядку предпочтения; идентификаторы сверены с обоими каталогами 10.12.2026. */
const RESERVES: Record<"lovable" | "openrouter", string[]> = {
  lovable: ["google/gemini-3-flash-preview", "openai/gpt-5.4-mini", "google/gemini-3.8-flash"],
  openrouter: ["google/gemini-3.8-flash", "openai/gpt-6-luna", "anthropic/claude-sonnet-5.5"],
};

/** Прямой Anthropic: ответ в своём формате, поэтому все три ступени — модели Claude того же класса. */
const ANTHROPIC_RESERVES = {
  haiku: ["claude-haiku-4-5-20251001", "claude-haiku-5-5", "claude-sonnet-4-6"],
  other: ["claude-sonnet-4-6", "claude-sonnet-5", "claude-sonnet-5-5"],
};

export function gatewayOf(url: string): ChainGateway | null {
  let host = "";
  let path = "";
  try {
    const u = new URL(url);
    host = u.hostname;
    path = u.pathname;
  } catch {
    return null;
  }
  if (host === "api.anthropic.com" && path.endsWith("/v1/messages")) return "anthropic";
  if (!path.endsWith("/chat/completions")) return null;
  if (host === "ai.gateway.lovable.dev") return "lovable";
  if (host === "openrouter.ai") return "openrouter";
  return null;
}

const vendor = (model: string) => model.split("/")[0];

export function envChainKeys(): ChainKeys {
  const env = (globalThis as any).Deno?.env;
  return {
    lovable: env?.get?.("LOVABLE_API_KEY") || undefined,
    openrouter: env?.get?.("OPENROUTER_API_KEY") || undefined,
  };
}

/**
 * План попыток: заданные модели по порядку на своём шлюзе, затем запасные до трёх ступеней.
 * Последняя ступень — через другой шлюз, если его ключ есть; иначе ещё одна модель своего.
 */
export function planModelChain(url: string, models: string[], keys: ChainKeys): ChainAttempt[] {
  const home = gatewayOf(url);
  if (!home) return [];
  if (home === "anthropic") {
    const own = [...new Set(models.filter(Boolean))].slice(0, CHAIN_LENGTH);
    const pool = ANTHROPIC_RESERVES[own.some((m) => m.includes("haiku")) ? "haiku" : "other"];
    const all = [...own, ...pool.filter((m) => !own.includes(m))].slice(0, CHAIN_LENGTH);
    return all.map((model) => ({ gateway: "anthropic", url, model, key: "", home: true }));
  }
  const other = home === "lovable" ? "openrouter" : "lovable";
  const homeKey = keys[home] ?? "";
  const otherKey = keys[other];
  const own = [...new Set(models.filter(Boolean))];
  const attempts: ChainAttempt[] = own
    .slice(0, CHAIN_LENGTH)
    .map((model) => ({ gateway: home, url, model, key: homeKey, home: true }));

  const homeSlots = otherKey ? CHAIN_LENGTH - 1 : CHAIN_LENGTH;
  for (const model of RESERVES[home]) {
    if (attempts.length >= homeSlots) break;
    if (attempts.some((a) => a.model === model)) continue;
    attempts.push({ gateway: home, url, model, key: homeKey, home: true });
  }
  if (otherKey && attempts.length < CHAIN_LENGTH) {
    const usedVendors = new Set(attempts.map((a) => vendor(a.model)));
    const pool = RESERVES[other];
    // Другой разработчик модели предпочтительнее: общий сбой у одного разработчика не роняет всю цепочку.
    const model = pool.find((m) => !usedVendors.has(vendor(m))) ?? pool[0];
    attempts.push({ gateway: other, url: CHAT_URL[other], model, key: otherKey, home: false });
  }
  return attempts;
}

/** Отказ ступени, при котором имеет смысл следующая: модель/шлюз недоступны, лимит, сбой сервера. */
export function shouldFailover(status: number, bodyText = ""): boolean {
  if (status === 400) return /model|not[_ ]found|unsupported|unavailable|provider/i.test(bodyText);
  if ([401, 402, 403, 404, 408, 409, 425, 429].includes(status)) return true;
  return status >= 500;
}

export interface ChainOptions {
  /** Свои модели по порядку; по умолчанию — модель из тела запроса. */
  models?: string[];
  /** Сколько ждать заголовков ответа от не последней ступени. Последняя ждёт без этого предела. */
  attemptTimeoutMs?: number;
  keys?: ChainKeys;
  fetchImpl?: typeof fetch;
  label?: string;
}

export interface ChainResult {
  response: Response;
  attempt: ChainAttempt | null;
  index: number;
}

function headersFor(attempt: ChainAttempt, original: HeadersInit | undefined): Headers {
  if (attempt.home) return new Headers(original);
  const h = new Headers();
  const ct = new Headers(original).get("Content-Type");
  h.set("Content-Type", ct || "application/json");
  h.set("Authorization", `Bearer ${attempt.key}`);
  return h;
}

/** Поля, которые понимает только OpenRouter: при переходе на другой шлюз они отбрасываются. */
const OPENROUTER_ONLY_FIELDS = ["provider", "plugins", "transforms", "route", "models"];

function bodyFor(attempt: ChainAttempt, body: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...body, model: attempt.model };
  if (!attempt.home && attempt.gateway === "lovable") for (const f of OPENROUTER_ONLY_FIELDS) delete next[f];
  return next;
}

/** Замена `fetch` для chat/completions: тот же вызов, но с тремя ступенями. */
export async function runModelChain(url: string, init: RequestInit, opts: ChainOptions = {}): Promise<ChainResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const label = opts.label || "model-chain";
  let body: Record<string, unknown> | null = null;
  try {
    body = typeof init.body === "string" ? JSON.parse(init.body) : null;
  } catch {
    body = null;
  }
  const bodyModel = typeof body?.model === "string" ? (body.model as string) : "";
  const models = opts.models?.length ? opts.models : [bodyModel];
  const attempts = body && models[0] ? planModelChain(url, models, opts.keys ?? envChainKeys()) : [];
  if (!attempts.length) return { response: await doFetch(url, init), attempt: null, index: 0 };

  const timeoutMs = opts.attemptTimeoutMs ?? 60_000;
  const outer = init.signal ?? null;
  let lastResponse: Response | null = null;
  let lastError: unknown = null;

  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    const isLast = i === attempts.length - 1;
    if (outer?.aborted) throw outer.reason ?? new DOMException("Aborted", "AbortError");
    const ctrl = new AbortController();
    const onOuterAbort = () => ctrl.abort(outer?.reason);
    outer?.addEventListener("abort", onOuterAbort, { once: true });
    const timer = isLast ? null : setTimeout(() => ctrl.abort(new DOMException("Timeout", "TimeoutError")), timeoutMs);
    try {
      const res = await doFetch(attempt.url, {
        ...init,
        headers: headersFor(attempt, init.headers),
        body: JSON.stringify(bodyFor(attempt, body)),
        signal: ctrl.signal,
      });
      if (timer) clearTimeout(timer);
      if (res.ok) {
        if (i > 0) console.warn(`[${label}] ответила запасная ступень ${i + 1}: ${attempt.gateway} ${attempt.model}`);
        return { response: res, attempt, index: i };
      }
      const text = await res.text().catch(() => "");
      lastResponse = new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
      lastError = null;
      console.error(`[${label}] отказ ступени ${i + 1}: ${attempt.gateway} ${attempt.model} → HTTP ${res.status} ${text.slice(0, 200)}`);
      if (!shouldFailover(res.status, text)) return { response: lastResponse, attempt, index: i };
    } catch (e) {
      if (timer) clearTimeout(timer);
      if (outer?.aborted) throw e;
      lastError = e;
      lastResponse = null;
      console.error(`[${label}] отказ ступени ${i + 1}: ${attempt.gateway} ${attempt.model} → ${(e as Error)?.name || "Error"}: ${(e as Error)?.message || e}`);
    } finally {
      outer?.removeEventListener("abort", onOuterAbort);
    }
  }
  if (lastResponse) return { response: lastResponse, attempt: attempts[attempts.length - 1], index: attempts.length - 1 };
  throw lastError ?? new Error(`${label}: ни одна модель не ответила`);
}

export async function fetchWithModelChain(url: string, init: RequestInit, opts: ChainOptions = {}): Promise<Response> {
  return (await runModelChain(url, init, opts)).response;
}
