import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

async function invoke(headers: HeadersInit) {
  const source = readFileSync("supabase/functions/scrape-reviews/index.ts", "utf8")
    .replace(/^import .*;\s*/gm, "");
  const code = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let handler: ((req: Request) => Promise<Response>) | undefined;
  const fetch = vi.fn(async (_url: string, _options: { body: string }) => new Response(JSON.stringify({ data: { markdown: "" } }), { status: 200 }));
  const maybeSingle = vi.fn(async () => ({ data: { role: "admin" }, error: null }));
  const createClient = vi.fn(() => ({
    auth: { getUser: async () => ({ data: { user: { id: "admin-user" } }, error: null }) },
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle }) }) }) }),
  }));
  const secrets: Record<string, string> = {
    CRON_INVOKE_KEY: "synthetic-cron-key",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-key",
    SUPABASE_ANON_KEY: "synthetic-anon-key",
    SUPABASE_URL: "https://example.test",
    FIRECRAWL_API_KEY: "synthetic-firecrawl-key",
  };
  runInNewContext(code, {
    Deno: { serve: (fn: typeof handler) => { handler = fn; }, env: { get: (key: string) => secrets[key] } },
    Response,
    fetch,
    createClient,
    isCronRequest: async (req: Request) => {
      const k = req.headers.get("x-cron-key");
      return k === secrets.CRON_INVOKE_KEY || k === "synthetic-db-key";
    },
    console,
  });
  if (!handler) throw new Error("Handler not registered");
  const response = await handler(new Request("https://example.test", { method: "POST", headers }));
  return { response, fetch, createClient };
}

describe("scrape-reviews authorization", () => {
  it("accepts the configured x-cron-key without an Authorization header", async () => {
    const { response, fetch, createClient } = await invoke({ "x-cron-key": "synthetic-cron-key" });
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map(([url, options]) => JSON.parse(options.body).url)).toEqual([
      "https://prodoctorov.ru/moskva/vrach/32554-tarusin/",
      "https://yandex.ru/medicine/doctor/tarusin_dmitriy_FoTXtQPJy5wOJ",
    ]);
    expect(createClient).toHaveBeenCalledTimes(1);
    expect(createClient).toHaveBeenCalledWith("https://example.test", "synthetic-service-key");
  });

  it("preserves service_role access", async () => {
    const { response, fetch } = await invoke({ Authorization: "Bearer synthetic-service-key" });
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("preserves authenticated administrator access", async () => {
    const { response, fetch } = await invoke({ Authorization: "Bearer synthetic-admin-jwt" });
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("accepts the database cron key", async () => {
    const { response } = await invoke({ "x-cron-key": "synthetic-db-key" });
    expect(response.status).toBe(200);
  });

  it("does not let an incorrect cron key bypass authentication", async () => {
    const { response, fetch } = await invoke({ "x-cron-key": "wrong-key" });
    expect(response.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });
});
