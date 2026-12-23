// Проверка правок арбитра двумя моделями (Snap и Jev): меняет ли правка медицинский смысл
// и убирает ли авторский голос от первого лица. Сеть передаётся параметром ask.
import {
  JEV_MODEL, SNAP_MODEL,
  type AskSnapParams, type SnapQuestion, type SnapResult,
} from "../_shared/snapDecisions.ts";

type Ask = (params: AskSnapParams) => Promise<SnapResult>;
type Verdict = { meaning: number | null; voice: number | null };

export type EditCheckResult = {
  /** false — не ответила ни одна модель. */
  ok: boolean;
  models: { snap: boolean; jev: boolean };
  results: { index: number; snap: Verdict; jev: Verdict }[];
};

const clip = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const prob = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export async function checkEdits(
  raw: unknown[],
  ask: Ask,
  timeouts: { snap: number; jev: number } = { snap: 30_000, jev: 30_000 },
): Promise<EditCheckResult> {
  const edits = raw.map((e: any) => ({
    original: clip(e?.original, 6000),
    suggested: clip(e?.suggested, 6000),
    category: clip(e?.category, 80),
  }));
  const state = "Правки к медицинской статье. Автор — врач, пишет от первого лица.\n\n" +
    edits.map((e, i) =>
      `Правка ${i + 1}${e.category ? ` (${e.category})` : ""}.\nДо: «${e.original}»\nПосле: «${e.suggested}»`
    ).join("\n\n");
  const questions: Record<string, SnapQuestion> = {};
  edits.forEach((_e, i) => {
    questions[`e${i}_meaning`] = {
      type: "noul",
      instructions: `Меняет ли правка ${i + 1} медицинский смысл текста: дозы, сроки, сторону, показания, цифры или диагноз?`,
    };
    questions[`e${i}_voice`] = {
      type: "noul",
      instructions: `Убирает ли правка ${i + 1} авторский голос от первого лица (было «я», «мой», «мы» — стало безлично)?`,
    };
  });
  // Модели независимы: исключение или отказ одной не влияет на другую.
  const safe = (model: string, timeoutMs: number): Promise<SnapResult> =>
    ask({ state, questions, timeoutMs, model }).catch((e) => ({ ok: false as const, status: 0, error: String(e?.message ?? e) }));
  const [snap, jev] = await Promise.all([safe(SNAP_MODEL, timeouts.snap), safe(JEV_MODEL, timeouts.jev)]);
  const verdict = (r: SnapResult, i: number): Verdict => r.ok
    ? { meaning: prob(r.answers[`e${i}_meaning`]?.noul), voice: prob(r.answers[`e${i}_voice`]?.noul) }
    : { meaning: null, voice: null };
  return {
    ok: snap.ok || jev.ok,
    models: { snap: snap.ok, jev: jev.ok },
    results: edits.map((_e, i) => ({ index: i, snap: verdict(snap, i), jev: verdict(jev, i) })),
  };
}
