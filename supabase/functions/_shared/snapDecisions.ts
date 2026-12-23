// Проверяющие модели (Snap, Jev) через OpenRouter Decisions API (POST /api/v1/decisions).
// Это НЕ chat/completions: на вход — текст state и именованные вопросы,
// на выход — answers по имени вопроса. Функция не бросает исключений.
// Ключ и содержимое state не логируются.

export const SNAP_MODEL = "subquadratic/subq-snap-1.3";
/** Второй проверяющий: закреплённая версия, не «latest». */
export const JEV_MODEL = "typesafe/jev-1.16";
export const SNAP_CONTEXT_TOKENS = 384_000;
export const JEV_CONTEXT_TOKENS = 262_144;
export const SNAP_URL = "https://openrouter.ai/api/v1/decisions";
export const SNAP_MAX_QUESTIONS = 256;

/** "noul" — вероятность «да» 0..1 (поле noul). */
export interface SnapNoulQuestion {
  type: "noul";
  instructions: string;
}
/** "choice" — criteria: вариант → описание; ответ choice, probabilities, confidence. */
export interface SnapChoiceQuestion {
  type: "choice";
  instructions: string;
  criteria: Record<string, string>;
}
/**
 * "score" — criteria: массив из 2–10 упорядоченных уровней (от низшего к высшему).
 * Ответ: score (ожидаемый уровень, 0 — первый), legend, probabilities по индексам, confidence.
 */
export interface SnapScoreQuestion {
  type: "score";
  instructions: string;
  criteria: string[];
}
export type SnapQuestion = SnapNoulQuestion | SnapChoiceQuestion | SnapScoreQuestion;

export interface SnapAnswer {
  noul?: number;
  choice?: string;
  score?: number;
  legend?: Record<string, string>;
  probabilities?: Record<string, number>;
  confidence?: number;
  [key: string]: unknown;
}

export type SnapResult =
  | { ok: true; status: number; answers: Record<string, SnapAnswer>; usage: unknown; raw: unknown }
  | { ok: false; status: number; error: string };

export interface AskSnapParams {
  state: string;
  questions: Record<string, SnapQuestion>;
  timeoutMs?: number;
  /** По умолчанию Snap; для Jev — JEV_MODEL. */
  model?: string;
}

/** Jev: без хранения и без сбора данных у поставщика. У Snap такого маршрута нет (404), ему не передаём. */
export const JEV_PROVIDER = { zdr: true, data_collection: "deny" } as const;

/** Тело запроса к Decisions API: provider добавляется только для Jev. */
export function buildDecisionsBody(model: string, state: string, questions: Record<string, SnapQuestion>) {
  return model === JEV_MODEL ? { model, state, questions, provider: JEV_PROVIDER } : { model, state, questions };
}

export async function askSnap({ state, questions, timeoutMs = 30_000, model = SNAP_MODEL }: AskSnapParams): Promise<SnapResult> {
  const key = Deno.env.get("OPENROUTER_API_KEY");
  if (!key) return { ok: false, status: 0, error: "OPENROUTER_API_KEY is not set" };
  if (typeof state !== "string" || !state) return { ok: false, status: 0, error: "state must be a non-empty string" };
  const names = Object.keys(questions ?? {});
  if (names.length === 0) return { ok: false, status: 0, error: "no questions" };
  if (names.length > SNAP_MAX_QUESTIONS) {
    return { ok: false, status: 0, error: `too many questions: ${names.length} > ${SNAP_MAX_QUESTIONS}` };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(SNAP_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(buildDecisionsBody(model, state, questions)),
      signal: ctrl.signal,
    });
    const text = await resp.text();
    if (!resp.ok) return { ok: false, status: resp.status, error: text.slice(0, 4000) };
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      return { ok: false, status: resp.status, error: `non-JSON response: ${text.slice(0, 1000)}` };
    }
    if (!data || typeof data.answers !== "object" || data.answers === null) {
      return { ok: false, status: resp.status, error: `no answers in response: ${text.slice(0, 2000)}` };
    }
    return { ok: true, status: resp.status, answers: data.answers, usage: data.usage ?? null, raw: data };
  } catch (e) {
    const aborted = e instanceof DOMException && e.name === "AbortError";
    return {
      ok: false,
      status: 0,
      error: aborted ? `timeout after ${timeoutMs} ms` : (e instanceof Error ? e.message : String(e)),
    };
  } finally {
    clearTimeout(timer);
  }
}
