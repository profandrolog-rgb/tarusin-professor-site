/** Протокол амбулаторной операции: поля, рекомендации и запись для журнала операций. */

export const AMB_ANTISEPTICS = [
  "раствором перекиси водорода 3%",
  "водным раствором хлоргексидина 0,05%",
  "бетадином",
  "спиртовым раствором бриллиантового зеленого 1%",
  "фукорцином",
] as const;

export const AMB_NUROFEN_DOSES = [50, 100, 200] as const;

export const AMB_DEFAULT_SURGEON = "Профессор, д.м.н. Тарусин Дмитрий Игоревич";

export interface AmbulatorySurgeryData {
  diagnosis_before?: string;
  diagnosis_after?: string;
  indications?: string;
  contraindications?: string;
  anesthetic_allergy?: string;
  time_start?: string;
  time_end?: string;
  anesthesia?: string;
  surgeon?: string;
  assistant?: string;
  operation_protocol?: string;
  complications?: string;
  histology?: "" | "Да" | "Нет";
  rec_daily_dressing?: boolean;
  rec_antiseptics?: string[];
  suture_removal_day?: number | null;
  nurofen_dose?: number | null;
  nurofen_times?: number | null;
  rec_extra?: string;
  journal_entry_id?: string | null;
}

/** Название и дата операции лежат на верхнем уровне протокола: их читают перевязки и осмотры после операции. */
export const DEFAULT_AMBULATORY_SURGERY = {
  operation_name: "",
  operation_date: "",
  amb: {
    diagnosis_before: "",
    diagnosis_after: "",
    indications: "",
    contraindications: "Противопоказаний нет",
    anesthetic_allergy: "Не отмечены",
    time_start: "",
    time_end: "",
    anesthesia: "",
    surgeon: AMB_DEFAULT_SURGEON,
    assistant: "",
    operation_protocol: "",
    complications: "",
    histology: "",
    rec_daily_dressing: true,
    rec_antiseptics: [],
    suture_removal_day: null,
    nurofen_dose: null,
    nurofen_times: null,
    rec_extra: "",
    journal_entry_id: null,
  } as AmbulatorySurgeryData,
};

export function parsePositiveInt(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Дата операции; пока не указана — дата приёма. */
export function ambOperationDate(data: Record<string, unknown> | null | undefined, visitDate?: string | null): string {
  return text(data?.operation_date) || (visitDate || "").slice(0, 10);
}

/** Время операции одной строкой для печати. */
export function ambTimeText(amb: AmbulatorySurgeryData): string {
  const start = text(amb.time_start);
  const end = text(amb.time_end);
  if (start && end) return `${start} – ${end}`;
  if (start) return `начало ${start}`;
  if (end) return `окончание ${end}`;
  return "";
}

/** Рекомендации: в печать попадает только отмеченное и заполненное. */
export function ambRecommendationLines(amb: AmbulatorySurgeryData): string[] {
  const lines: string[] = [];
  if (amb.rec_daily_dressing) lines.push("Смена повязки ежедневно.");
  const antiseptics = AMB_ANTISEPTICS.filter((a) => (amb.rec_antiseptics || []).includes(a));
  if (antiseptics.length) lines.push(`Обработка шва (раны) ${antiseptics.join(", ")}.`);
  if (amb.suture_removal_day) lines.push(`Снятие швов на ${amb.suture_removal_day} сутки.`);
  if (amb.nurofen_dose) {
    const times = amb.nurofen_times ? ` до ${amb.nurofen_times} раз в сутки` : "";
    lines.push(`При болях — нурофен ${amb.nurofen_dose} мг${times}.`);
  }
  const extra = text(amb.rec_extra);
  if (extra) lines.push(extra);
  return lines;
}

export interface AmbJournalPayload {
  operation_date: string;
  patient_name: string;
  patient_birth_date: string;
  diagnosis: string;
  operation_name: string;
  protocol_notes: string | null;
  surgeon_name: string;
  assistant_name: string | null;
  complications: string | null;
}

/**
 * Запись для журнала операций. Возвращает null, пока нет обязательного для журнала:
 * ФИО, даты рождения, названия операции и диагноза.
 */
export function buildAmbJournalPayload(input: {
  patientName?: string | null;
  birthDate?: string | null;
  visitDate?: string | null;
  visitDiagnosis?: string | null;
  data: Record<string, unknown> | null | undefined;
}): AmbJournalPayload | null {
  const data = input.data || {};
  const amb = ((data.amb as AmbulatorySurgeryData) || {}) as AmbulatorySurgeryData;
  const patient_name = text(input.patientName);
  const patient_birth_date = text(input.birthDate);
  const operation_name = text(data.operation_name);
  const diagnosis = text(amb.diagnosis_after) || text(amb.diagnosis_before) || text(input.visitDiagnosis);
  const operation_date = ambOperationDate(data, input.visitDate);
  if (!patient_name || !patient_birth_date || !operation_name || !diagnosis || !operation_date) return null;
  return {
    operation_date,
    patient_name,
    patient_birth_date,
    diagnosis,
    operation_name,
    protocol_notes: text(amb.operation_protocol) || null,
    surgeon_name: text(amb.surgeon) || AMB_DEFAULT_SURGEON,
    assistant_name: text(amb.assistant) || null,
    complications: text(amb.complications) || null,
  };
}
