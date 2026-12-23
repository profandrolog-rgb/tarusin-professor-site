// Вопросы Snap к готовому пакетному анализу: срочность и нечитаемые файлы по каждому
// подпакету, сверка сводки с разборами. Чистые функции без сети — вызывает их index.ts.
import type { SnapAnswer, SnapQuestion } from "../_shared/snapDecisions.ts";

export const SNAP_CONTEXT_TOKENS = 384_000;
export const URGENCY_LEVELS = ["плановое", "внимание врача в ближайшие дни", "срочно"];

type Partial = { subbatch_index?: number; files?: string[]; content?: string; error?: string };

/** Осторожная оценка: кириллица занимает около одного токена на два символа. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 2);

export type SnapCheckPlan =
  | { tooLarge: true; estimatedTokens: number }
  | { tooLarge: false; estimatedTokens: number; state: string; questions: Record<string, SnapQuestion> };

export function buildSnapCheck(partial: Partial[], finalText: string): SnapCheckPlan {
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
    instructions: "Есть ли в итоговой сводке числовые значения или факты, которых нет ни в одном разборе подпакетов?",
  };
  questions.summary_missed = {
    type: "noul",
    instructions: "Пропущены ли в итоговой сводке существенные отклонения от нормы, которые есть в разборах подпакетов?",
  };
  const questionText = Object.values(questions).map((q) => q.instructions).join("\n");
  const estimatedTokens = estimateTokens(state) + estimateTokens(questionText);
  // Не обрезаем молча: слишком большой текст помечается, проверка не выполняется.
  if (estimatedTokens > SNAP_CONTEXT_TOKENS) return { tooLarge: true, estimatedTokens };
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
