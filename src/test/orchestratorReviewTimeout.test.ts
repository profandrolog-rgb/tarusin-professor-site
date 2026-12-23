import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

// Execute the production model caller with a controlled provider, not real paid calls.
function load(fetchMock: typeof fetch) {
  const source = readFileSync("supabase/functions/orchestrate-article/index.ts", "utf8");
  const once = source.slice(source.indexOf("function callModelOnce("), source.indexOf("// Fire-and-forget"));
  const caller = source.slice(source.indexOf("async function callModel("), source.indexOf("function tryParseJson("));
  const code = ts.transpileModule(once + caller + "\nexports.callModel = callModel;", {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  type Caller = (key: string, venice: undefined, origin: string, model: string, messages: unknown[], temperature: number, purpose: string) => Promise<string>;
  const exports: { callModel?: Caller } = {};
  const metrics = vi.fn();
  runInNewContext(code, {
    exports, fetch: fetchMock, AbortController, setTimeout, clearTimeout, Date, console,
    shouldUseProxy: () => false, getProxyClient: () => null,
    maxTokensForPurpose: () => 16_000,
    isQwenMax: (model: string) => /qwen.*max/i.test(model),
    withQwenMaxLock: (fn: () => Promise<string>) => fn(),
    is429: (msg: string) => /HTTP 429/.test(msg),
    sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    recordAttempt: metrics, classifyError: () => "timeout",
  });
  if (!exports.callModel) throw new Error("Production model caller did not load");
  return { call: (model: string, purpose = "review") => exports.callModel?.("test-key", undefined, "https://example.test", model, [], 0.2, purpose), metrics };
}

afterEach(() => vi.useRealTimers());

describe("article review provider deadline", () => {
  it.each(["tencent/hy3", "openai/gpt-5.5-pro", "qwen/qwen3-max"])("aborts %s at 60 seconds without retry", async (model) => {
    vi.useFakeTimers();
    const provider = vi.fn<typeof fetch>((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }));
    const { call, metrics } = load(provider);
    const result = call(model);
    const assertion = expect(result).rejects.toThrow("timeout after 60s");
    await vi.advanceTimersByTimeAsync(59_999);
    expect(metrics).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    expect(provider).toHaveBeenCalledTimes(1);
    expect(metrics).toHaveBeenCalledWith(expect.objectContaining({ ok: false, duration_ms: 60_000 }));
  });

  it.each([429, 502])("does not retry review after HTTP %s, including Qwen", async (status) => {
    for (const model of ["tencent/hy3", "qwen/qwen3-max"]) {
      const provider = vi.fn<typeof fetch>(async () => new Response("provider unavailable", { status }));
      await expect(load(provider).call(model)).rejects.toThrow(`HTTP ${status}`);
      expect(provider).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps a successful peer result when another model times out", async () => {
    vi.useFakeTimers();
    const provider = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.model === "tencent/hy3") {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: "peer review" } }] }));
    });
    const { call } = load(provider);
    const results = Promise.allSettled([call("tencent/hy3"), call("mistralai/mistral-large")]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await results).toEqual([
      { status: "rejected", reason: expect.objectContaining({ message: "timeout after 60s" }) },
      { status: "fulfilled", value: "peer review" },
    ]);
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it.each(["consolidate", "rewrite"])("does not shorten %s or remove its existing retries", async (purpose) => {
    vi.useFakeTimers();
    const provider = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("temporary error", { status: 502 }))
      .mockImplementationOnce(async () => {
        await new Promise((resolve) => setTimeout(resolve, 70_000));
        return new Response(JSON.stringify({ choices: [{ message: { content: "article result" } }] }));
      });
    const result = load(provider).call("openai/gpt-5.5-pro", purpose);
    await vi.advanceTimersByTimeAsync(70_000);
    await expect(result).resolves.toBe("article result");
    expect(provider).toHaveBeenCalledTimes(2);
  });
  describe("SubQ Savant (subquadratic/*)", () => {
    const SAVANT = "subquadratic/subq-savant-1.5";
    const ok = (message: Record<string, unknown>) =>
      new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message }] }), { status: 200 });

    it("review waits 120 seconds, not 60, and does not retry", async () => {
      vi.useFakeTimers();
      const provider = vi.fn<typeof fetch>((_url, init) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      }));
      const { call, metrics } = load(provider);
      const assertion = expect(call(SAVANT)).rejects.toThrow("timeout after 120s");
      await vi.advanceTimersByTimeAsync(119_999);
      expect(metrics).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await assertion;
      expect(provider).toHaveBeenCalledTimes(1);
    });

    it("sends max_tokens 24000 and no temperature; other models keep theirs", async () => {
      const provider = vi.fn<typeof fetch>(async () => ok({ content: "{}" }));
      const { call } = load(provider);
      await call(SAVANT);
      await call("tencent/hy3");
      const savant = JSON.parse(String(provider.mock.calls[0][1]?.body));
      const other = JSON.parse(String(provider.mock.calls[1][1]?.body));
      expect(savant.max_tokens).toBe(24_000);
      expect("temperature" in savant).toBe(false);
      expect(other.max_tokens).toBe(16_000);
      expect(other.temperature).toBe(0.2);
    });

    it("empty content is an error, the encrypted reasoning string is never returned", async () => {
      const provider = vi.fn<typeof fetch>(async () => ok({ content: "", reasoning: "rt1.1.ENCRYPTED" }));
      await expect(load(provider).call(SAVANT)).rejects.toThrow("пустой ответ");
      const legacy = vi.fn<typeof fetch>(async () => ok({ content: "", reasoning: "plain reasoning" }));
      await expect(load(legacy).call("tencent/hy3")).resolves.toBe("plain reasoning");
    });
  });
});