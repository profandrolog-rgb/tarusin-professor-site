import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

function load(env: Record<string, string>, rpcResult: { data: unknown; error: unknown }) {
  const src = readFileSync("supabase/functions/_shared/cronAuth.ts", "utf8")
    .replace(/^import .*;\s*/gm, "")
    .replace("export async function", "async function");
  const code = ts.transpileModule(src + "\nexports.isCronRequest = isCronRequest;", {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const rpc = vi.fn(async () => rpcResult);
  const exports: { isCronRequest?: (r: Request) => Promise<boolean> } = {};
  runInNewContext(code, { exports, Deno: { env: { get: (k: string) => env[k] } }, createClient: () => ({ rpc }) });
  return { fn: exports.isCronRequest!, rpc };
}
const req = (k?: string) => new Request("https://x.test", { headers: k ? { "x-cron-key": k } : {} });
const env = { CRON_INVOKE_KEY: "env-key", SUPABASE_URL: "https://x.test", SUPABASE_SERVICE_ROLE_KEY: "svc" };

describe("isCronRequest", () => {
  it("accepts the env key without a database call", async () => {
    const { fn, rpc } = load(env, { data: false, error: null });
    expect(await fn(req("env-key"))).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("accepts a key confirmed by verify_cron_key", async () => {
    const { fn, rpc } = load(env, { data: true, error: null });
    expect(await fn(req("db-key"))).toBe(true);
    expect(rpc).toHaveBeenCalledWith("verify_cron_key", { p_key: "db-key" });
  });
  it("rejects a wrong key, a missing key and an rpc error", async () => {
    expect(await load(env, { data: false, error: null }).fn(req("bad"))).toBe(false);
    expect(await load(env, { data: true, error: null }).fn(req())).toBe(false);
    expect(await load(env, { data: true, error: { message: "x" } }).fn(req("bad"))).toBe(false);
  });
});
