// Единое сообщение о сбое запроса к базе вместо молчаливой пустоты.
//
// Если запрос не прошёл (обрыв связи, медленный маршрут, просроченный вход), экран
// раньше показывал пустой список — выглядело как пропажа данных. Теперь врач видит
// короткое уведомление: что именно не загрузилось и что данные целы. Одинаковые
// сообщения в течение 15 секунд не повторяются.
import { toast } from "sonner";

const LABELS: Record<string, string> = {
  patients: "пациенты",
  patient_visits: "протоколы визитов",
  lab_results: "анализы",
  ultrasound_results: "УЗИ",
  prescriptions: "рецепты",
  prescription_items: "препараты рецепта",
  extemporaneous_ingredients: "компоненты рецепта",
  treatment_plans: "планы лечения",
  treatment_plan_items: "назначения плана",
  treatment_catalog: "каталог лечения",
  surgery_catalog: "каталог операций",
  surgery_referrals: "путёвки на операцию",
  surgery_exam_catalog: "перечень обследований",
  examinations_catalog: "каталог обследований",
  operations_journal: "журнал операций",
  consultation_cases: "консультации",
  consultation_rounds: "консультации",
  patient_cards: "картотека",
  patient_documents: "документы пациента",
  anthropometry_measurements: "антропометрия",
  diagnosis_recommendations: "шаблоны рекомендаций",
  disease_articles: "статьи",
  articles: "статьи",
  user_roles: "права доступа",
  medications: "справочник препаратов",
  drug_reference: "справочник препаратов",
};

const recent = new Map<string, number>();
const WRITE_RE = /\.(insert|update|upsert|delete)\(/;

export function labelFor(source: string): string {
  return LABELS[source] ?? source.replace(/_/g, " ");
}

/**
 * Сообщить о сбое запроса. `source` — таблица, функция или хранилище;
 * `write` — это была запись (тогда «не сохранилось»).
 */
export function reportLoadError(source: string, error: unknown, opts: { write?: boolean; statement?: string } = {}): void {
  if (!error) return;
  const write = opts.write ?? (opts.statement ? WRITE_RE.test(opts.statement) : false);
  const label = labelFor(source);
  const key = `${write ? "w" : "r"}:${label}`;
  const now = Date.now();
  if ((recent.get(key) ?? 0) > now - 15_000) return;
  recent.set(key, now);
  const message =
    typeof error === "object" && error && "message" in error ? String((error as { message: unknown }).message) : String(error);
  console.error(`[load-error] ${source}:`, error);
  // На публичных страницах посетителю такие уведомления ни к чему — только в рабочих разделах.
  const path = typeof window !== "undefined" ? window.location.pathname : "";
  if (!/^\/(?:admin|cabinet|portal|parent|p|s)(?:\/|$)/.test(path)) return;
  try {
    if (write) {
      toast.error(`Не сохранилось: ${label}`, { description: `${message}. Повторите действие.` });
    } else {
      toast.error(`Не загрузилось: ${label}`, {
        description: `${message}. Это сбой связи — данные в базе целы. Обновите страницу или повторите.`,
      });
    }
  } catch {
    /* вне React-дерева уведомления недоступны */
  }
}
