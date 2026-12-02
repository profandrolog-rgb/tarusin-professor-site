import "https://deno.land/std@0.224.0/dotenv/load.ts";
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
const URL_ = Deno.env.get("VITE_SUPABASE_URL")!;
const ANON = Deno.env.get("VITE_SUPABASE_PUBLISHABLE_KEY")!;
const call = (h: Record<string, string>) =>
  fetch(`${URL_}/functions/v1/rx-normalize-items`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: ANON, ...h },
    body: JSON.stringify({ items: [{ name: "ибупрофен" }] }),
  });
Deno.test("без токена — 401", async () => {
  const r = await call({}); await r.text(); assertEquals(r.status, 401);
});
Deno.test("анонимный ключ вместо пользователя — 401", async () => {
  const r = await call({ Authorization: `Bearer ${ANON}` }); await r.text(); assertEquals(r.status, 401);
});
