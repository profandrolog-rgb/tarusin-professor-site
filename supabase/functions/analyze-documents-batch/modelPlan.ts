// Порядок моделей пакетного анализа и правило доступа к Savant.
// Поставщик Savant и Snap (Subquadratic) хранит запросы, режима без хранения нет,
// поэтому обе модели разрешены только при явной отметке врача «документы обезличены».

export const SUBQUADRATIC_PREFIX = "subquadratic/";

export const FALLBACK_MODELS = [
  "google/gemini-3.8-flash",
  "anthropic/claude-sonnet-5.5",
  "openai/gpt-6-luna",
  "google/gemini-3-flash-preview",
];

export const MODEL_FALLBACKS: Record<string, string[]> = {
  "anthropic/claude-sonnet-5.5": ["google/gemini-3.8-flash", "openai/gpt-6-luna"],
  "anthropic/claude-sonnet-4.6": ["anthropic/claude-sonnet-5.5", "google/gemini-3.8-flash"],
  "anthropic/claude-sonnet-4.5": ["anthropic/claude-sonnet-5.5", "google/gemini-3.8-flash"],
  "google/gemini-2.5-pro": ["google/gemini-4-hydrogen", "google/gemini-3.8-flash"],
  "google/gemini-3.1-pro-preview": ["google/gemini-4-hydrogen", "google/gemini-3.8-flash"],
};

const unique = (items: string[]) => items.filter((item, index, arr) => Boolean(item) && arr.indexOf(item) === index);

export const isSubquadratic = (model: string) => model.startsWith(SUBQUADRATIC_PREFIX);

/** Snap вызывается только для обезличенных пакетов. */
export const snapAllowed = (deidentified: boolean) => deidentified === true;

/** Savant — 32000, остальные модели — прежние 16000. */
export const maxTokensForModel = (model: string) => (isSubquadratic(model) ? 32_000 : 16_000);

/**
 * Модели по порядку. Без отметки «обезличено» в списке нет ни одной модели Subquadratic:
 * запрошенный Savant пропускается, сразу идут запасные.
 */
export function attemptsForModel(model: string, deidentified: boolean): string[] {
  const all = unique([model, ...(MODEL_FALLBACKS[model] ?? []), ...FALLBACK_MODELS]);
  const allowed = deidentified ? all : all.filter((m) => !isSubquadratic(m));
  return allowed.slice(0, 5);
}
