// Вопросы проверяющих моделей (Snap и Jev) к готовому пакетному анализу: срочность и нечитаемые файлы по каждому
// подпакету, сверка сводки с разборами. Чистые функции без сети — вызывает их index.ts.
import {
  JEV_CONTEXT_TOKENS, JEV_MODEL, SNAP_CONTEXT_TOKENS, SNAP_MODEL,
  type AskSnapParams, type SnapAnswer, type SnapQuestion, type SnapResult,
} from "../_shared/snapDecisions.ts";
import { snapAllowed } from "./modelPlan.ts";

export { SNAP_CONTEXT_TOKENS };
export const URGENCY_LEVELS = ["плановое", "внимание врача в ближайшие дни", "срочно"];

type Partial = { subbatch_index?: number; files?: string[]; content?: string; error?: string };

/** Осторожная оценка: кириллица занимает около одного токена на два символа. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 2);

export type SnapCheckPlan =
  | { tooLarge: true; estimatedTokens: number }
  | { tooLarge: false; estimatedTokens: number; state: string; questions: Record<string, SnapQuestion> };

export function buildSnapCheck(partial: Partial[], finalText: string, contextTokens = SNAP_CONTEXT_TOKENS): SnapCheckPlan {
  const parts = partial.map((p, i) =>
    `=== РАЗБОР ПОДПАКЕТА ${i + 1} ===\n${p.error ? `ОШИБКА: ${p.error}` : (p.content ?? "")}`);
  const state = `${parts.join("\n\n")}\n\n=== ИТОГОВАЯ СВОДКА ===\n${finalText}`;
  const questions: Record<string, SnapQuestion> = {};
  partial.forEach((_p, i) => {
    questions[`sub${i}_urgency`] = {
      type: "score",
      instructions: `Насколько срочно врачу нужно отреагировать на отклонения, описанные в разборе подпакета ${i + 1}?`,
      criteria: URGENCY_LEVELS,
    };
    questions[`sub${i}_unreadable`] = {
      type: "noul",
      instructions: `Есть ли в разборе подпакета ${i + 1} файлы, которые не удалось прочитать (нечитаемые, пустые, повреждённые или ошибка разбора)?`,
    };
  });
  questions.summary_unsupported = {
    type: "noul",
    // Только сведения из документов. Выводы и рекомендации сводки новыми фактами не считаются.
    instructions:
      "Есть ли в итоговой сводке числовые значения показателей, даты, диагнозы из документов или названия препаратов, " +
      "которых нет ни в одном разборе подпакетов? Выводы, трактовка и рекомендации врача-ассистента не считаются.",
  };
  questions.summary_missed = {
    type: "noul",
    instructions: "Пропущены ли в итоговой сводке существенные отклонения от нормы, которые есть в разборах подпакетов?",
  };
  const questionText = Object.values(questions).map((q) => q.instructions).join("\n");
  const estimatedTokens = estimateTokens(state) + estimateTokens(questionText);
  // Не обрезаем молча: слишком большой текст помечается, проверка не выполняется.
  if (estimatedTokens > contextTokens) return { tooLarge: true, estimatedTokens };
  return { tooLarge: false, estimatedTokens, state, questions };
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);

export function summarizeSnapAnswers(answers: Record<string, SnapAnswer>, partial: Partial[]) {
  const subbatches = partial.map((p, i) => {
    const u = answers[`sub${i}_urgency`] ?? {};
    const probs = (u.probabilities ?? {}) as Record<string, number>;
    let level: number | null = null;
    for (const [k, v] of Object.entries(probs)) {
      if (level === null || v > (probs[String(level)] ?? -1)) level = Number(k);
    }
    return {
      subbatch_index: p.subbatch_index ?? i,
      urgency_level: level,
      urgency_label: level === null ? null : (URGENCY_LEVELS[level] ?? null),
      urgency_confidence: num(u.confidence),
      unreadable: num(answers[`sub${i}_unreadable`]?.noul),
    };
  });
  return {
    subbatches,
    summary_unsupported: num(answers.summary_unsupported?.noul),
    summary_missed: num(answers.summary_missed?.noul),
  };
}

type Ask = (params: AskSnapParams) => Promise<SnapResult>;

export type CheckerOutcome =
  | ({ ok: true } & ReturnType<typeof summarizeSnapAnswers>)
  | { ok: false; reason: "too_large" | "error"; message?: string; estimated_tokens?: number };

const CHECKERS = [
  { key: "snap" as const, model: SNAP_MODEL, context: SNAP_CONTEXT_TOKENS },
  { key: "jev" as const, model: JEV_MODEL, context: JEV_CONTEXT_TOKENS },
];

/**
 * Обе проверяющие модели параллельно, каждая со своим пределом по объёму и общим пределом времени.
 * Без отметки «обезличено» не делает ни одного запроса и возвращает null.
 * Отказ или слишком большой объём у одной модели не мешает другой.
 */
export async function runCheckers(
  partial: Partial[],
  finalText: string,
  deidentified: boolean,
  ask: Ask,
  timeoutMs = 20_000,
): Promise<{ ok: boolean; snap: CheckerOutcome; jev: CheckerOutcome } | null> {
  if (!snapAllowed(deidentified)) return null;
  const one = async (c: typeof CHECKERS[number]): Promise<CheckerOutcome> => {
    try {
      const plan = buildSnapCheck(partial, finalText, c.context);
      if (plan.tooLarge) {
        return { ok: false, reason: "too_large", message: "слишком большой объём", estimated_tokens: plan.estimatedTokens };
      }
      const r = await ask({ state: plan.state, questions: plan.questions, timeoutMs, model: c.model });
      if (!r.ok) return { ok: false, reason: "error", message: String(r.error).slice(0, 300) };
      return { ok: true, ...summarizeSnapAnswers(r.answers, partial) };
    } catch (e) {
      return { ok: false, reason: "error", message: (e as Error).message.slice(0, 300) };
    }
  };
  const [snap, jev] = await Promise.all(CHECKERS.map(one));
  return { ok: snap.ok || jev.ok, snap, jev };
}
