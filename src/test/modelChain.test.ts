import { describe, expect, it, vi } from "vitest";
import {
  fetchWithModelChain,
  planModelChain,
  runModelChain,
  shouldFailover,
} from "../../supabase/functions/_shared/modelChain.ts";

const LOVABLE = "https://ai.gateway.lovable.dev/v1/chat/completions";
const OPENROUTER = "https://openrouter.ai/api/v1/chat/completions";
const keys = { lovable: "lk", openrouter: "ok" };
const init = (model: string): RequestInit => ({
  method: "POST",
  headers: { Authorization: "Bearer lk", "Content-Type": "application/json" },
  body: JSON.stringify({ model, messages: [{ role: "user", content: "x" }] }),
});

/** Ответы по очереди; запоминает адрес, модель и ключ каждой попытки. */
function upstream(replies: (Response | Error)[]) {
  const calls: { url: string; model: string; auth: string | null }[] = [];
  const impl = vi.fn(async (input: string | URL | Request, i?: RequestInit) => {
    calls.push({
      url: String(input),
      model: JSON.parse(String(i!.body)).model,
      auth: new Headers(i!.headers).get("Authorization"),
    });
    const r = replies[calls.length - 1];
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  return { impl, calls };
}
const ok = () => Response.json({ choices: [{ message: { content: "да" } }] });

describe("цепочка из трёх моделей", () => {
  it("строит ровно три ступени, третья — через другого поставщика", () => {
    const plan = planModelChain(LOVABLE, ["google/gemini-2.5-flash"], keys);
    expect(plan).toHaveLength(3);
    expect(plan.map((a) => a.gateway)).toEqual(["lovable", "lovable", "openrouter"]);
    expect(new Set(plan.map((a) => a.model)).size).toBe(3);
    expect(plan[2].url).toBe(OPENROUTER);
    expect(plan[2].key).toBe("ok");
  });

  it("для OpenRouter третья ступень идёт через Lovable AI", () => {
    const plan = planModelChain(OPENROUTER, ["anthropic/claude-opus-5"], keys);
    expect(plan.map((a) => a.gateway)).toEqual(["openrouter", "openrouter", "lovable"]);
    expect(plan[2].url).toBe(LOVABLE);
  });

  it("без ключа второго поставщика остаются три модели своего", () => {
    const plan = planModelChain(LOVABLE, ["google/gemini-2.5-flash"], { lovable: "lk" });
    expect(plan.map((a) => a.gateway)).toEqual(["lovable", "lovable", "lovable"]);
    expect(new Set(plan.map((a) => a.model)).size).toBe(3);
  });

  it("первая модель ответила — запасные не вызываются", async () => {
    const up = upstream([ok()]);
    const res = await fetchWithModelChain(LOVABLE, init("google/gemini-2.5-flash"), { keys, fetchImpl: up.impl });
    expect(res.ok).toBe(true);
    expect(up.calls).toHaveLength(1);
    expect(up.calls[0].model).toBe("google/gemini-2.5-flash");
  });

  it("первая отключена (404) — отвечает вторая", async () => {
    const up = upstream([new Response("No endpoints found", { status: 404 }), ok()]);
    const r = await runModelChain(LOVABLE, init("google/gemini-2.5-flash"), { keys, fetchImpl: up.impl });
    expect(r.response.ok).toBe(true);
    expect(r.index).toBe(1);
    expect(up.calls.map((c) => c.url)).toEqual([LOVABLE, LOVABLE]);
  });

  it("первая и вторая отказали — отвечает третья с ключом другого поставщика", async () => {
    const up = upstream([new Response("limit", { status: 429 }), new TypeError("network"), ok()]);
    const r = await runModelChain(LOVABLE, init("google/gemini-2.5-flash"), { keys, fetchImpl: up.impl });
    expect(r.response.ok).toBe(true);
    expect(r.index).toBe(2);
    expect(up.calls[2]).toMatchObject({ url: OPENROUTER, auth: "Bearer ok" });
  });

  it("все три отказали — возвращается последний ответ, четвёртой попытки нет", async () => {
    const up = upstream([
      new Response("a", { status: 500 }),
      new Response("b", { status: 503 }),
      new Response("c", { status: 402 }),
    ]);
    const res = await fetchWithModelChain(LOVABLE, init("google/gemini-2.5-flash"), { keys, fetchImpl: up.impl });
    expect(res.status).toBe(402);
    expect(await res.text()).toBe("c");
    expect(up.calls).toHaveLength(3);
  });

  it("ошибка самого запроса (400 не про модель) не перебирает модели", async () => {
    const up = upstream([new Response('{"error":"messages is required"}', { status: 400 })]);
    const res = await fetchWithModelChain(LOVABLE, init("google/gemini-2.5-flash"), { keys, fetchImpl: up.impl });
    expect(res.status).toBe(400);
    expect(up.calls).toHaveLength(1);
  });

  it("зависшая первая модель сменяется по таймауту", async () => {
    const calls: string[] = [];
    const impl = (async (_u: string, i?: RequestInit) => {
      const model = JSON.parse(String(i!.body)).model;
      calls.push(model);
      if (calls.length === 1) {
        return await new Promise<Response>((_, reject) =>
          i!.signal!.addEventListener("abort", () => reject(new DOMException("Timeout", "TimeoutError"))));
      }
      return ok();
    }) as unknown as typeof fetch;
    const r = await runModelChain(LOVABLE, init("google/gemini-2.5-flash"), { keys, fetchImpl: impl, attemptTimeoutMs: 20 });
    expect(r.index).toBe(1);
    expect(calls).toHaveLength(2);
  });

  it("посторонние адреса вызываются как раньше, один раз", async () => {
    const up = upstream([new Response("x", { status: 500 })]);
    const res = await fetchWithModelChain("https://api.perplexity.ai/chat/other", init("m"), { keys, fetchImpl: up.impl });
    expect(res.status).toBe(500);
    expect(up.calls).toHaveLength(1);
  });

  it("прямой Claude: три модели Claude по очереди, ключ и заголовки вызова сохраняются", async () => {
    const plan = planModelChain("https://api.anthropic.com/v1/messages", ["claude-sonnet-4-6"], keys);
    expect(plan.map((a) => a.model)).toEqual(["claude-sonnet-4-6", "claude-sonnet-5", "claude-sonnet-5-5"]);
    const haiku = planModelChain("https://api.anthropic.com/v1/messages", ["claude-haiku-4-5"], keys);
    expect(haiku).toHaveLength(3);
    expect(new Set(haiku.map((a) => a.model)).size).toBe(3);

    const seen: { model: string; key: string | null }[] = [];
    const impl = (async (_u: string, i?: RequestInit) => {
      seen.push({ model: JSON.parse(String(i!.body)).model, key: new Headers(i!.headers).get("x-api-key") });
      return seen.length < 3 ? new Response("overloaded", { status: 529 }) : Response.json({ content: [] });
    }) as unknown as typeof fetch;
    const res = await fetchWithModelChain(
      "https://api.anthropic.com/v1/messages",
      { method: "POST", headers: { "x-api-key": "ak" }, body: JSON.stringify({ model: "claude-sonnet-4-6", messages: [] }) },
      { fetchImpl: impl },
    );
    expect(res.ok).toBe(true);
    expect(seen.map((c) => c.model)).toEqual(["claude-sonnet-4-6", "claude-sonnet-5", "claude-sonnet-5-5"]);
    expect(seen.every((c) => c.key === "ak")).toBe(true);
  });

  it("правило отказа: модель/лимит/сбой — да, обычная ошибка запроса — нет", () => {
    for (const s of [404, 408, 429, 402, 500, 502, 503, 504]) expect(shouldFailover(s)).toBe(true);
    expect(shouldFailover(400, "model not found")).toBe(true);
    expect(shouldFailover(400, "messages is required")).toBe(false);
    expect(shouldFailover(422)).toBe(false);
  });
});
