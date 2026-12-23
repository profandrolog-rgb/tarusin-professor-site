import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { checkEdits } from "./editCheck.ts";
import { JEV_MODEL, SNAP_MODEL, type AskSnapParams, type SnapResult } from "../_shared/snapDecisions.ts";

const edits = [{ original: "5 мг", suggested: "50 мг", category: "факты" }];
const answer = (meaning: number, voice: number): SnapResult => ({
  ok: true, status: 200, usage: null, raw: null,
  answers: { e0_meaning: { noul: meaning }, e0_voice: { noul: voice } },
});

Deno.test("обе модели вызываются параллельно, ответы раздельные", async () => {
  const seen: string[] = [];
  const out = await checkEdits(edits, async (p: AskSnapParams) => {
    seen.push(p.model!);
    return p.model === SNAP_MODEL ? answer(0.9, 0.1) : answer(0.2, 0.8);
  });
  assertEquals(seen.sort(), [SNAP_MODEL, JEV_MODEL].sort());
  assertEquals(out.ok, true);
  assertEquals(out.results[0], { index: 0, snap: { meaning: 0.9, voice: 0.1 }, jev: { meaning: 0.2, voice: 0.8 } });
});

Deno.test("отказ Jev не ломает Snap: у Jev null, у Snap ответ", async () => {
  const out = await checkEdits(edits, async (p) => {
    if (p.model === JEV_MODEL) throw new Error("сеть");
    return answer(0.9, 0.1);
  });
  assertEquals(out.ok, true);
  assertEquals(out.models, { snap: true, jev: false });
  assertEquals(out.results[0].jev, { meaning: null, voice: null });
  assertEquals(out.results[0].snap, { meaning: 0.9, voice: 0.1 });
});

Deno.test("отказ Snap не ломает Jev", async () => {
  const out = await checkEdits(edits, async (p) =>
    p.model === SNAP_MODEL ? { ok: false, status: 0, error: "timeout" } : answer(0.7, 0.3));
  assertEquals(out.models, { snap: false, jev: true });
  assertEquals(out.results[0].jev, { meaning: 0.7, voice: 0.3 });
});

Deno.test("не ответили обе — ok:false", async () => {
  const out = await checkEdits(edits, async () => ({ ok: false, status: 502, error: "x" }));
  assertEquals(out.ok, false);
});
