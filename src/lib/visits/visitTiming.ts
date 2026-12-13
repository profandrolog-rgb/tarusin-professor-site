/**
 * Учёт фактической длительности приёма (таблица visit_timings).
 * Здесь только отметки времени: никаких ФИО, диагнозов и текста протокола.
 * Все записи идут через функции базы visit_timing_*; время берётся с сервера.
 * Сбой таймера никогда не должен мешать работе с протоколом — вызовы изолированы от сохранения.
 */
import { supabase } from "@/integrations/supabase/client";

export type VisitKind =
  | "primary" | "repeat" | "consult_uzi" | "varicocele_complex"
  | "uzi" | "postop" | "dressing" | "other";

export type PlannedMinutes = 30 | 60;

export const VISIT_KINDS: { key: VisitKind; label: string }[] = [
  { key: "primary", label: "Первичный" },
  { key: "repeat", label: "Повторный" },
  { key: "consult_uzi", label: "Консультация + УЗИ" },
  { key: "varicocele_complex", label: "Комплекс варикоцеле" },
  { key: "uzi", label: "Отдельное УЗИ" },
  { key: "postop", label: "Послеоперационный осмотр" },
  { key: "dressing", label: "Перевязка" },
  { key: "other", label: "Прочее" },
];

export const visitKindLabel = (k: string | null | undefined): string =>
  VISIT_KINDS.find((v) => v.key === k)?.label ?? "Прочее";

/** Соответствие типа протокола типу визита (врач может изменить в блоке таймера). */
export const PROTOCOL_TO_VISIT_KIND: Record<string, VisitKind> = {
  primary_short: "primary",
  girl_urology: "primary",
  repeat_with_labs: "repeat",
  dynamic: "repeat",
  dynamic_with_uzi: "consult_uzi",
  repeat_with_uzi: "consult_uzi",
  uzi_reproductive: "uzi",
  uzi_urinary: "uzi",
  uzi_bladder: "uzi",
  uzi_abdominal: "uzi",
  postop_day3: "postop",
  postop_day7: "postop",
  postop_day10: "postop",
  postop_dressing: "dressing",
  ultrashort: "other",
  online_consult: "other",
  peptide_program: "other",
  physio_session: "other",
  ambulatory_surgery: "other",
  unknown: "other",
};

const DEFAULT_PLANNED: Record<VisitKind, PlannedMinutes> = {
  primary: 30, repeat: 30, consult_uzi: 30, varicocele_complex: 60,
  uzi: 30, postop: 30, dressing: 30, other: 30,
};

export function defaultTimingPlan(protocolType: string | null | undefined): { kind: VisitKind; planned: PlannedMinutes } {
  const kind = (protocolType && PROTOCOL_TO_VISIT_KIND[protocolType]) || "other";
  return { kind, planned: DEFAULT_PLANNED[kind] };
}

export interface VisitTiming {
  id: string;
  visit_id: string;
  doctor_id: string;
  visit_kind: VisitKind;
  planned_minutes: PlannedMinutes;
  started_at: string;
  start_source: "auto_create" | "manual" | "correction";
  ended_at: string | null;
  end_source: "manual" | "auto_next_visit" | "auto_close" | "correction" | null;
  needs_review: boolean;
  review_reason: string | null;
  paid_amount: number | null;
}

export interface TimingState {
  timing: VisitTiming | null;
  /** серверные часы минус часы этого устройства, мс */
  serverOffsetMs: number;
  otherDoctor: boolean;
  own: boolean;
  isAdmin: boolean;
  skipped?: string;
}

export type TimingStatus = "none" | "running" | "ended" | "review" | "other_doctor";

export function timingStatus(s: Pick<TimingState, "timing" | "otherDoctor"> | null): TimingStatus {
  if (!s) return "none";
  if (s.otherDoctor) return "other_doctor";
  const t = s.timing;
  if (!t) return "none";
  if (t.needs_review) return "review";
  return t.ended_at ? "ended" : "running";
}

export const STATUS_LABEL: Record<TimingStatus, string> = {
  none: "Не начат",
  running: "Идёт",
  ended: "Завершён",
  review: "Требует проверки",
  other_doctor: "Замер ведёт другой врач",
};

export const SOURCE_LABEL: Record<string, string> = {
  auto_create: "автоматически",
  auto_next_visit: "автоматически (начат следующий приём)",
  auto_close: "автоматически",
  manual: "вручную",
  correction: "исправлено",
};

/** Прошедшее время: от серверного started_at, часы устройства поправлены на разницу с сервером. */
export function elapsedMs(t: Pick<VisitTiming, "started_at" | "ended_at">, clientNowMs: number, serverOffsetMs: number): number {
  const start = Date.parse(t.started_at);
  const end = t.ended_at ? Date.parse(t.ended_at) : clientNowMs + serverOffsetMs;
  return Math.max(0, end - start);
}

export function formatDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

const MSK_OFFSET_MS = 3 * 60 * 60 * 1000; // Europe/Moscow: постоянно UTC+3

function mskParts(iso: string) {
  const d = new Date(Date.parse(iso) + MSK_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
    seconds: pad(d.getUTCSeconds()),
    ru: `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`,
  };
}

export const moscowDate = (iso: string): string => mskParts(iso).date;
export const formatMoscowTime = (iso: string | null | undefined): string => (iso ? mskParts(iso).time : "—");
export const formatMoscowDateTime = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  const p = mskParts(iso);
  return `${p.ru} ${p.time}`;
};
/** Значение для поля datetime-local (с секундами) в московском времени. */
export const toMoscowInput = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const p = mskParts(iso);
  return `${p.date}T${p.time}:${p.seconds}`;
};
/** Поле datetime-local (московское время, секунды необязательны) → ISO. Пустая строка → null. */
export const fromMoscowInput = (value: string): string | null => {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?/.exec(value);
  if (!m) return null;
  const ms = Date.parse(`${m[1]}${m[2] ?? ":00"}+03:00`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
};

export type TimingErrorKind = "network" | "denied" | "invalid";

export class TimingError extends Error {
  kind: TimingErrorKind;
  constructor(kind: TimingErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

function classify(error: { code?: string; message?: string } | null | undefined): TimingError {
  const code = error?.code || "";
  if (code === "42501") return new TimingError("denied", "Нет доступа к замеру этого приёма");
  if (code === "22023" || code === "P0002") return new TimingError("invalid", error?.message || "Отметка отклонена");
  return new TimingError("network", error?.message || "Нет связи");
}

async function call(name: string, args: Record<string, unknown>): Promise<TimingState> {
  const t0 = Date.now();
  let res: { data: unknown; error: { code?: string; message?: string } | null };
  try {
    res = await (supabase.rpc as any)(name, args);
  } catch (e) {
    throw new TimingError("network", (e as Error)?.message || "Нет связи");
  }
  const t1 = Date.now();
  if (res.error) throw classify(res.error);
  const d = (res.data ?? {}) as any;
  const serverNow = Date.parse(d.server_now);
  return {
    timing: (d.timing ?? null) as VisitTiming | null,
    serverOffsetMs: Number.isNaN(serverNow) ? 0 : serverNow - Math.round((t0 + t1) / 2),
    otherDoctor: !!d.other_doctor,
    own: !!d.own,
    isAdmin: !!d.is_admin,
    skipped: d.skipped,
  };
}

export const timingApi = {
  get: (visitId: string) => call("visit_timing_get", { _visit_id: visitId }),
  autoStart: (visitId: string, kind: VisitKind, planned: PlannedMinutes) =>
    call("visit_timing_start", { _visit_id: visitId, _source: "auto_create", _visit_kind: kind, _planned_minutes: planned }),
  manualStart: (visitId: string, kind: VisitKind, planned: PlannedMinutes, restart = false) =>
    call("visit_timing_manual_start", { _visit_id: visitId, _restart: restart, _visit_kind: kind, _planned_minutes: planned }),
  end: (visitId: string) => call("visit_timing_end", { _visit_id: visitId, _source: "manual" }),
  setPlan: (visitId: string, kind: VisitKind, planned: PlannedMinutes) =>
    call("visit_timing_set_plan", { _visit_id: visitId, _visit_kind: kind, _planned_minutes: planned }),
  correct: (visitId: string, p: { startedAt: string | null; endedAt: string | null; kind: VisitKind; planned: PlannedMinutes; reason: string }) =>
    call("visit_timing_correct", {
      _visit_id: visitId, _started_at: p.startedAt, _ended_at: p.endedAt,
      _visit_kind: p.kind, _planned_minutes: p.planned, _reason: p.reason,
    }),
};

/* ---------- Несохранённые отметки: переживают перезагрузку вкладки ---------- */

export type PendingAction = "auto_start" | "manual_start" | "end";
export interface PendingMark { action: PendingAction; at: number; kind: VisitKind; planned: PlannedMinutes }

const key = (visitId: string) => `visitTiming:pending:${visitId}`;

export function markPending(visitId: string, mark: PendingMark): void {
  try { sessionStorage.setItem(key(visitId), JSON.stringify(mark)); } catch { /* хранилище недоступно — не мешаем работе */ }
}
export function readPending(visitId: string): PendingMark | null {
  try {
    const raw = sessionStorage.getItem(key(visitId));
    if (!raw) return null;
    const m = JSON.parse(raw) as PendingMark;
    return m && typeof m.action === "string" ? m : null;
  } catch { return null; }
}
/** Снимает отметку; с `at` — только если это та же отметка (более новую не трогает). */
export function clearPending(visitId: string, at?: number): void {
  try {
    if (at !== undefined && readPending(visitId)?.at !== at) return;
    sessionStorage.removeItem(key(visitId));
  } catch { /* noop */ }
}

export function runPending(visitId: string, mark: PendingMark): Promise<TimingState> {
  switch (mark.action) {
    case "auto_start": return timingApi.autoStart(visitId, mark.kind, mark.planned);
    case "manual_start": return timingApi.manualStart(visitId, mark.kind, mark.planned, false);
    case "end": return timingApi.end(visitId);
  }
}

/**
 * Автостарт при создании нового протокола. Никогда не бросает исключений и не ждёт ответа:
 * отметка остаётся в sessionStorage, блок таймера на странице протокола повторит её при сбое сети.
 * Не вызывать при импорте и при открытии истории.
 */
export function requestAutoStart(visitId: string, protocolType: string): void {
  try {
    const { kind, planned } = defaultTimingPlan(protocolType);
    const mark: PendingMark = { action: "auto_start", at: Date.now(), kind, planned };
    markPending(visitId, mark);
    void timingApi.autoStart(visitId, kind, planned)
      .then(() => clearPending(visitId, mark.at))
      .catch((e) => { if ((e as TimingError)?.kind !== "network") clearPending(visitId, mark.at); });
  } catch { /* таймер не должен мешать созданию протокола */ }
}
