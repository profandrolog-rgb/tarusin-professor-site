import { describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";

// Корень сбоев «signal is aborted without reason»: общий для вкладок замок
// navigator.locks в библиотеке входа. С supabase-js 2.107+ вход работает без
// замка — фиксируем это, чтобы откат версии не вернул старую проблему.
describe("supabase auth без межвкладочного замка", () => {
  it("getSession и setSession не обращаются к navigator.locks", async () => {
    const request = vi.fn((_name: string, _opts: unknown, cb?: () => unknown) => Promise.resolve(cb?.()));
    const prev = (globalThis.navigator as any).locks;
    Object.defineProperty(globalThis.navigator, "locks", { value: { request }, configurable: true });
    try {
      const store = new Map<string, string>();
      const client = createClient("https://example.test", "anon-key", {
        auth: {
          persistSession: true,
          autoRefreshToken: false,
          storage: {
            getItem: (k) => store.get(k) ?? null,
            setItem: (k, v) => void store.set(k, v),
            removeItem: (k) => void store.delete(k),
          },
        },
        global: { fetch: (async () => new Response("{}", { status: 503 })) as typeof fetch },
      });
      await client.auth.getSession();
      await client.auth.setSession({ access_token: "a.b.c", refresh_token: "r" }).catch(() => undefined);
      expect(request).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis.navigator, "locks", { value: prev, configurable: true });
    }
  });
});
