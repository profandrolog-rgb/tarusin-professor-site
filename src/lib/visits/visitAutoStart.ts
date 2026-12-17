/**
 * Автоматическое начало приёма после «Подготовки»: приём начинается, когда врач сам начинает
 * печатать в полях, которые заполняются при пациенте. Здесь нет ни запросов, ни текста протокола:
 * только решение «это поле запускает приём или нет» и передача сигнала блоку таймера.
 */

/** Поля протокола (верхний уровень protocol_data), ввод в которые означает, что пациент в кабинете. */
const TRIGGER_FIELDS: Record<string, string> = {
  complaints: "жалобы",
  local_status: "локальный статус",
  somatic: "соматический статус",
  general_status: "соматический статус",
  sexual_formula: "половую формулу",
  sexual_formula_text: "половую формулу",
  psych_status: "психоэмоциональный статус",
  psych_status_full: "психоэмоциональный статус",
  psych_conclusion: "психоэмоциональный статус",
};

export const AUTO_START_FIELD_KEYS: readonly string[] = Object.keys(TRIGGER_FIELDS);

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Что начал заполнять врач: название первого изменившегося клинического поля («жалобы», «локальный статус»…)
 * или null, если изменились только поля, которые заполняются и без пациента (анамнез, анализы,
 * назначения, рекомендации, заметки и т. п.).
 */
export function autoStartField(prev: unknown, next: unknown): string | null {
  const a = (prev && typeof prev === "object" ? prev : {}) as Record<string, unknown>;
  const b = (next && typeof next === "object" ? next : {}) as Record<string, unknown>;
  for (const key of AUTO_START_FIELD_KEYS) {
    if (!same(a[key], b[key])) return TRIGGER_FIELDS[key];
  }
  return null;
}

const TEXT_INPUT_TYPES = new Set(["", "text", "search", "tel", "url", "number"]);

/**
 * Ручной ввод текста врачом: настоящее (не программное) событие ввода в текстовом поле.
 * Автозаполнение ИИ, шаблоны, импорт и распознавание меняют данные без такого события,
 * а галочки и списки текстом не считаются.
 */
export function isManualTextInput(event: { isTrusted?: boolean; target?: EventTarget | null } | null | undefined): boolean {
  if (!event || event.isTrusted !== true) return false;
  const el = event.target as (HTMLElement & { type?: string }) | null;
  if (!el || typeof el.tagName !== "string") return false;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName === "INPUT") return TEXT_INPUT_TYPES.has(String(el.type || "").toLowerCase());
  return el.isContentEditable === true;
}

export const AUTO_START_EVENT = "visit-timing:clinical-input";
export interface AutoStartDetail { visitId: string; field: string }

/** Сообщает блоку таймера, что врач начал заполнять клиническое поле. Никогда не бросает исключений. */
export function notifyClinicalInput(visitId: string, field: string): void {
  try {
    window.dispatchEvent(new CustomEvent<AutoStartDetail>(AUTO_START_EVENT, { detail: { visitId, field } }));
  } catch { /* таймер не должен мешать вводу */ }
}

const offKey = (visitId: string) => `visitTiming:autoStartOff:${visitId}`;
/** После «Отменить» автоматическое начало для этого протокола выключено: приём начинает только кнопка. */
export function disableAutoStart(visitId: string): void {
  try { sessionStorage.setItem(offKey(visitId), "1"); } catch { /* noop */ }
}
export function autoStartDisabled(visitId: string): boolean {
  try { return sessionStorage.getItem(offKey(visitId)) === "1"; } catch { return false; }
}
