import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { attemptsForModel, isSubquadratic, maxTokensForModel, snapAllowed } from "./modelPlan.ts";
import { buildSnapCheck, SNAP_CONTEXT_TOKENS, summarizeSnapAnswers } from "./snapCheck.ts";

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
