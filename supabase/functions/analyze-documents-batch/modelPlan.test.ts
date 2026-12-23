import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { attemptsForModel, isSubquadratic, maxTokensForModel, snapAllowed } from "./modelPlan.ts";
import { buildSnapCheck, runCheckers, SNAP_CONTEXT_TOKENS, summarizeSnapAnswers } from "./snapCheck.ts";
import { JEV_CONTEXT_TOKENS, JEV_MODEL, SNAP_MODEL, type AskSnapParams, type SnapResult } from "../_shared/snapDecisions.ts";

const SAVANT = "subquadratic/subq-savant-1.5";

Deno.test("без отметки «обезличено» Savant не вызывается: идут только запасные модели", () => {
  const attempts = attemptsForModel(SAVANT, false);
  assert(attempts.length > 0);
  assert(attempts.every((m) => !isSubquadratic(m)), attempts.join(", "));
  assertEquals(attempts[0], "google/gemini-3.8-flash");
});

Deno.test("с отметкой «обезличено» Savant идёт первым, запасные остаются", () => {
  const attempts = attemptsForModel(SAVANT, true);
  assertEquals(attempts[0], SAVANT);
  assert(attempts.length > 1);
});

Deno.test("без отметки Snap запрещён, с отметкой разрешён", () => {
  assertEquals(snapAllowed(false), false);
  assertEquals(snapAllowed(true), true);
  // «truthy», но не true — не считается отметкой
  assertEquals(snapAllowed("true" as unknown as boolean), false);
});

Deno.test("прежний порядок для модели по умолчанию не изменился", () => {
  const expected = ["anthropic/claude-sonnet-4.5", "anthropic/claude-sonnet-5.5", "google/gemini-3.8-flash", "openai/gpt-6-luna", "google/gemini-3-flash-preview"];
  assertEquals(attemptsForModel("anthropic/claude-sonnet-4.5", false), expected);
  assertEquals(attemptsForModel("anthropic/claude-sonnet-4.5", true), expected);
});

Deno.test("лимит ответа: Savant 32000, остальные 16000", () => {
  assertEquals(maxTokensForModel(SAVANT), 32_000);
  assertEquals(maxTokensForModel("anthropic/claude-sonnet-4.5"), 16_000);
});

Deno.test("Snap: по два вопроса на подпакет и два по сводке", () => {
  const plan = buildSnapCheck([{ content: "разбор 1" }, { error: "сбой" }], "сводка");
  assert(!plan.tooLarge);
  if (plan.tooLarge) return;
  assertEquals(Object.keys(plan.questions).sort(), [
    "sub0_unreadable", "sub0_urgency", "sub1_unreadable", "sub1_urgency", "summary_missed", "summary_unsupported",
  ]);
  assertEquals(plan.questions.sub0_urgency.type, "score");
  assert(plan.state.includes("разбор 1") && plan.state.includes("сводка") && plan.state.includes("сбой"));
});

Deno.test("Snap: слишком большой текст не обрезается, а помечается", () => {
  const plan = buildSnapCheck([{ content: "я".repeat(SNAP_CONTEXT_TOKENS * 2 + 10) }], "сводка");
  assertEquals(plan.tooLarge, true);
});

Deno.test("Snap: сводка ответов выбирает самый вероятный уровень срочности", () => {
  const out = summarizeSnapAnswers({
    sub0_urgency: { probabilities: { "0": 0.01, "1": 0.09, "2": 0.9 }, confidence: 0.95 },
    sub0_unreadable: { noul: 0.02 },
    summary_unsupported: { noul: 0.1 },
    summary_missed: { noul: 0.7 },
  }, [{ subbatch_index: 0 }]);
  assertEquals(out.subbatches[0].urgency_level, 2);
  assertEquals(out.subbatches[0].urgency_label, "срочно");
  assertEquals(out.summary_missed, 0.7);
});

const okAnswer: SnapResult = {
  ok: true, status: 200, usage: null, raw: null,
  answers: {
    sub0_urgency: { probabilities: { "0": 0.1, "1": 0.1, "2": 0.8 }, confidence: 0.9 },
    sub0_unreadable: { noul: 0.01 }, summary_unsupported: { noul: 0.1 }, summary_missed: { noul: 0.1 },
  },
};
const PARTIAL = [{ subbatch_index: 0, content: "разбор" }];

Deno.test("без отметки «обезличено» нет запросов ни к Snap, ни к Jev", async () => {
  const calls: string[] = [];
  const out = await runCheckers(PARTIAL, "сводка", false, async (p: AskSnapParams) => { calls.push(p.model!); return okAnswer; });
  assertEquals(out, null);
  assertEquals(calls, []);
});

Deno.test("с отметкой вызываются обе модели, предел времени общий — 20 секунд", async () => {
  const calls: { model: string; timeoutMs: number }[] = [];
  const out = await runCheckers(PARTIAL, "сводка", true, async (p) => { calls.push({ model: p.model!, timeoutMs: p.timeoutMs! }); return okAnswer; });
  assertEquals(calls.map((c) => c.model).sort(), [SNAP_MODEL, JEV_MODEL].sort());
  assert(calls.every((c) => c.timeoutMs === 20_000));
  assert(out?.ok && out.snap.ok && out.jev.ok);
});

Deno.test("отказ одной проверяющей модели не ломает другую", async () => {
  const out = await runCheckers(PARTIAL, "сводка", true, async (p) => {
    if (p.model === SNAP_MODEL) throw new Error("сбой Snap");
    return okAnswer;
  });
  assertEquals(out?.ok, true);
  assertEquals(out?.snap.ok, false);
  assertEquals(out?.jev.ok, true);
});

Deno.test("слишком большой объём для Jev: Jev помечен, Snap работает", async () => {
  const calls: string[] = [];
  const big = [{ subbatch_index: 0, content: "я".repeat(JEV_CONTEXT_TOKENS * 2 + 100) }];
  const out = await runCheckers(big, "сводка", true, async (p) => { calls.push(p.model!); return okAnswer; });
  assertEquals(calls, [SNAP_MODEL]);
  assertEquals(out?.snap.ok, true);
  assertEquals(out?.jev, { ok: false, reason: "too_large", message: "слишком большой объём", estimated_tokens: (out?.jev as any).estimated_tokens });
});

Deno.test("запасные для google/gemini-3.1-pro-preview идут в прежнем порядке", () => {
  const model = "google/gemini-3.1-pro-preview";
  const expected = [model, "google/gemini-4-hydrogen", "google/gemini-3.8-flash", "anthropic/claude-sonnet-5.5", "openai/gpt-6-luna"];
  assertEquals(attemptsForModel(model, false), expected);
  assertEquals(attemptsForModel(model, true), expected);
});

Deno.test("в таблицах запасных нет служебных заглушек вместо имён моделей", async () => {
  const { FALLBACK_MODELS, MODEL_FALLBACKS } = await import("./modelPlan.ts");
  const names = [...FALLBACK_MODELS, ...Object.keys(MODEL_FALLBACKS), ...Object.values(MODEL_FALLBACKS).flat()];
  for (const n of names) assert(/^[a-z0-9-]+\/[a-z0-9.:-]+$/.test(n), n);
});
