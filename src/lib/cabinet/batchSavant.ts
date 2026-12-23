// Пакетный анализ: Savant и Snap хранят запросы, поэтому доступны только
// при явной отметке врача «документы обезличены».

export const SAVANT_MODEL = "subquadratic/subq-savant-1.5";
export type BatchModelChoice = "default" | "savant";

/**
 * Что уходит при запуске пакета.
 * «Как сейчас» — поле model не передаётся вовсе (прежнее поведение).
 * Savant попадает в запись только вместе с отметкой; флаг уходит на сервер только при отметке.
 */
export function batchLaunch(choice: BatchModelChoice, deidentified: boolean): {
  insert: { model?: string };
  body: { deidentified?: true };
} {
  return {
    insert: choice === "savant" && deidentified ? { model: SAVANT_MODEL } : {},
    body: deidentified ? { deidentified: true } : {},
  };
}

export type SnapCheckEntry = {
  stage?: string;
  ok?: boolean;
  reason?: string;
  subbatches?: { subbatch_index?: number; urgency_label?: string | null; unreadable?: number | null }[];
  summary_unsupported?: number | null;
  summary_missed?: number | null;
};

/** Последняя запись проверки Snap в журнале пакета. */
export function lastSnapCheck(log: unknown): SnapCheckEntry | null {
  if (!Array.isArray(log)) return null;
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i] as SnapCheckEntry | null;
    if (e && e.stage === "snap_check") return e;
  }
  return null;
}
