import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

describe("Retired Timeweb deployment endpoints", () => {
  for (const name of ["timeweb-list-apps", "trigger-timeweb-deploy", "timeweb-deploy-status"]) {
    for (const method of ["GET", "POST", "OPTIONS"]) {
      it(`${name}: ${method} cannot read secrets or contact deployment services`, async () => {
        const source = readFileSync(`supabase/functions/${name}/index.ts`, "utf8")
          .replace(/^import .*;\s*/m, "");
        const code = ts.transpileModule(source, {
          compilerOptions: { target: ts.ScriptTarget.ES2022 },
        }).outputText;
        let handler: ((req: Request) => Promise<Response>) | undefined;
        const fetch = vi.fn(() => { throw new Error("Deployment service must not be called"); });
        const getEnv = vi.fn(() => { throw new Error("Deployment secrets must not be read"); });
        runInNewContext(code, {
          Deno: { serve: (fn: typeof handler) => { handler = fn; }, env: { get: getEnv } },
          corsHeaders: { "Access-Control-Allow-Origin": "*" },
          Response, fetch,
        });
        if (!handler) throw new Error("Handler not registered");
        const response = await handler(new Request(
          "https://example.test?logs=1&deploy_id=123&app_id=225711&action=deploy&commit=" + "a".repeat(40),
          { method, ...(method === "POST" ? { body: JSON.stringify({ commit_sha: "b".repeat(40) }) } : {}) },
        ));
        expect(response.status).toBe(method === "OPTIONS" ? 200 : 410);
        expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
        expect(fetch).not.toHaveBeenCalled();
        expect(getEnv).not.toHaveBeenCalled();
      });
    }
  }
});
