import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { askSnap, JEV_MODEL, SNAP_MODEL, SNAP_URL } from "./snapDecisions.ts";
import { gatewayOfUrl, pickSuccessor } from "./modelSuccessor.ts";

const questions = { q: { type: "noul" as const, instructions: "Вымышленный вопрос?" } };

async function sentBody(model?: string) {
  const realFetch = globalThis.fetch;
  const hadKey = Deno.env.get("OPENROUTER_API_KEY");
  if (!hadKey) Deno.env.set("OPENROUTER_API_KEY", "test-key");
  let body: Record<string, unknown> = {};
  globalThis.fetch = ((_url: unknown, init?: RequestInit) => {
    body = JSON.parse(String(init?.body));
    return Promise.resolve(new Response(JSON.stringify({ answers: { q: { noul: 0.5 } } }), { status: 200 }));
  }) as typeof fetch;
  try {
    const r = await askSnap({ state: "вымышленный текст", questions, ...(model ? { model } : {}) });
    assertEquals(r.ok, true);
  } finally {
    globalThis.fetch = realFetch;
    if (!hadKey) Deno.env.delete("OPENROUTER_API_KEY");
  }
  return body;
}

Deno.test("Jev уходит с provider { zdr: true, data_collection: \"deny\" }", async () => {
  const body = await sentBody(JEV_MODEL);
  assertEquals(body.model, "typesafe/jev-1.16");
  assertEquals(body.provider, { zdr: true, data_collection: "deny" });
});

Deno.test("Snap уходит без provider", async () => {
  for (const body of [await sentBody(SNAP_MODEL), await sentBody()]) {
    assertEquals(body.model, SNAP_MODEL);
    assertEquals("provider" in body, false);
  }
});

Deno.test("закреплённые Snap и Jev не подменяются преемником: Decisions API вне перезаписи", () => {
  // Без исключения более новая версия из каталога заменила бы закреплённую.
  const catalog = [{ id: "typesafe/jev-1.20" }] as Parameters<typeof pickSuccessor>[1];
  assertEquals(pickSuccessor(JEV_MODEL, catalog)?.to, "typesafe/jev-1.20");
  assertEquals(gatewayOfUrl(SNAP_URL), null);
  assertEquals(gatewayOfUrl("https://openrouter.ai/api/v1/chat/completions"), "openrouter");
});
