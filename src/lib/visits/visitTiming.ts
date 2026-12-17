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

/**
 * Плановый интервал по умолчанию: первичный, комплекс варикоцеле и консультация+УЗИ — 60 мин;
 * повторный — 30 (можно выбрать 60); остальные типы — 30 как исходное значение, врач выбирает сам.
 */
const DEFAULT_PLANNED: Record<VisitKind, PlannedMinutes> = {
  primary: 60, consult_uzi: 60, varicocele_complex: 60, repeat: 30,
  uzi: 30, postop: 30, dressing: 30, other: 30,
};

export const defaultPlannedFor = (kind: VisitKind): PlannedMinutes => DEFAULT_PLANNED[kind] ?? 30;

export function defaultTimingPlan(protocolType: string | null | undefined): { kind: VisitKind; planned: PlannedMinutes } {
  const kind = (protocolType && PROTOCOL_TO_VISIT_KIND[protocolType]) || "other";
  return { kind, planned: defaultPlannedFor(kind) };
}

export interface ActiveAppointment {
  started_at: string; visit_kind: VisitKind; planned_minutes: PlannedMinutes;
  /** идёт подготовка: пациент ещё не вошёл */
  prep?: boolean;
}

/**
 * Тип и план общего приёма, когда к идущему приёму добавляется ещё один протокол:
 * консультация (первичная/повторная) + УЗИ → «Консультация + УЗИ»; план не уменьшается.
 */
export function mergedPlan(active: ActiveAppointment, addedProtocolType: string): { kind: VisitKind; planned: PlannedMinutes } {
  const added = defaultTimingPlan(addedProtocolType).kind;
  const consult = (k: VisitKind) => k === "primary" || k === "repeat";
  const kind: VisitKind =
    (consult(active.visit_kind) && added === "uzi") || (active.visit_kind === "uzi" && consult(added))
      ? "consult_uzi" : active.visit_kind;
  const planned = Math.max(active.planned_minutes, defaultPlannedFor(kind)) as PlannedMinutes;
  return { kind, planned };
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
  /** сумма завершённых пауз, секунды (в длительность приёма не входит) */
  paused_seconds: number;
  /** начало идущей паузы; null — приём не на паузе */
  paused_at: string | null;
  /** идёт подготовка: протокол открыт, пациент ещё не вошёл, отсчёт приёма не начат */
  in_prep: boolean;
  /** когда началась подготовка; null — замер без подготовки (старые и начатые вручную приёмы) */
  prep_started_at: string | null;
  /** длительность подготовки до начала приёма, секунды (в длительность приёма не входит) */
  prep_seconds: number;
}

export interface TimingState {
  timing: VisitTiming | null;
  /** серверные часы минус часы этого устройства, мс */
  serverOffsetMs: number;
  otherDoctor: boolean;
  own: boolean;
  isAdmin: boolean;
  /** этот протокол присоединён к приёму, начатому в другом протоколе */
  linked: boolean;
  /** сколько протоколов у этого приёма */
  protocols: number;
  /** идущий приём этого же пациента в другом протоколе (нужен явный выбор врача) */
  active: ActiveAppointment | null;
  skipped?: string;
}

export type TimingStatus = "none" | "prep" | "running" | "paused" | "ended" | "review" | "other_doctor";

export function timingStatus(s: Pick<TimingState, "timing" | "otherDoctor"> | null): TimingStatus {
  if (!s) return "none";
  if (s.otherDoctor) return "other_doctor";
  const t = s.timing;
  if (!t) return "none";
  if (isPrep(t)) return "prep";
  if (t.needs_review) return "review";
  if (t.ended_at) return "ended";
  return t.paused_at ? "paused" : "running";
}

export const STATUS_LABEL: Record<TimingStatus, string> = {
  none: "Не начат",
  prep: "Подготовка",
  running: "Идёт",
  paused: "На паузе",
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

type TimingSpan = Pick<VisitTiming, "started_at" | "ended_at">
  & Partial<Pick<VisitTiming, "paused_seconds" | "paused_at" | "in_prep" | "prep_started_at" | "prep_seconds">>;

/** Идёт подготовка: пациент ещё не вошёл, приём не считается. */
export const isPrep = (t: TimingSpan | null | undefined): boolean => !!t && !t.ended_at && !!t.in_prep;

/**
 * Время подготовки: пока она идёт — от её начала до текущего момента; после начала приёма —
 * от начала подготовки до начала приёма. У замеров без подготовки — 0.
 */
export function prepMs(t: TimingSpan, clientNowMs: number, serverOffsetMs: number): number {
  if (isPrep(t)) {
    const from = Date.parse(t.prep_started_at || t.started_at);
    return Math.max(0, clientNowMs + serverOffsetMs - from);
  }
  return Math.max(0, Number(t.prep_seconds) || 0) * 1000;
}

const spanEnd = (t: TimingSpan, clientNowMs: number, serverOffsetMs: number): number =>
  t.ended_at ? Date.parse(t.ended_at) : clientNowMs + serverOffsetMs;

/** Длительность идущей паузы (0, если приём не на паузе). */
export function currentPauseMs(t: TimingSpan, clientNowMs: number, serverOffsetMs: number): number {
  if (!t.paused_at || isPrep(t)) return 0;
  const from = Math.max(Date.parse(t.paused_at), Date.parse(t.started_at));
  return Math.max(0, spanEnd(t, clientNowMs, serverOffsetMs) - from);
}

/** Сумма всех пауз приёма: завершённые плюс идущая. */
export function pausedMs(t: TimingSpan, clientNowMs: number, serverOffsetMs: number): number {
  const closed = Math.max(0, Number(t.paused_seconds) || 0) * 1000;
  return closed + currentPauseMs(t, clientNowMs, serverOffsetMs);
}

/**
 * Длительность приёма: от начала приёма (started_at) до окончания (или до текущего момента) минус паузы.
 * Подготовка в неё не входит: пока пациент не вошёл, длительность равна нулю.
 * Часы устройства поправлены на разницу с сервером.
 */
export function elapsedMs(t: TimingSpan, clientNowMs: number, serverOffsetMs: number): number {
  if (isPrep(t)) return 0;
  const total = spanEnd(t, clientNowMs, serverOffsetMs) - Date.parse(t.started_at);
  return Math.max(0, total - pausedMs(t, clientNowMs, serverOffsetMs));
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
  const timing: VisitTiming | null = d.timing
    ? {
      ...d.timing, paused_seconds: Number(d.pause?.paused_seconds) || 0, paused_at: d.pause?.paused_at ?? null,
      in_prep: !!d.prep?.in_prep, prep_started_at: d.prep?.prep_started_at ?? null, prep_seconds: Number(d.prep?.prep_seconds) || 0,
    }
    : null;
  return {
    timing,
    serverOffsetMs: Number.isNaN(serverNow) ? 0 : serverNow - Math.round((t0 + t1) / 2),
    otherDoctor: !!d.other_doctor,
    own: !!d.own,
    isAdmin: !!d.is_admin,
    linked: !!d.linked,
    protocols: Number(d.protocols) || (d.timing ? 1 : 0),
    active: (d.active ?? null) as ActiveAppointment | null,
    skipped: d.skipped,
  };
}

/** delaySeconds — сколько секунд прошло от нажатия до отправки; опоздавшую отметку сервер помечает «требует проверки». */
export const timingApi = {
  get: (visitId: string) => call("visit_timing_get", { _visit_id: visitId }),
  autoStart: (visitId: string, kind: VisitKind, planned: PlannedMinutes, delaySeconds = 0) =>
    call("visit_timing_start", { _visit_id: visitId, _source: "auto_create", _visit_kind: kind, _planned_minutes: planned, _delay_seconds: delaySeconds }),
  /** Новый протокол: замер начинается в состоянии «Подготовка», отсчёт приёма ещё не идёт. */
  prepStart: (visitId: string, kind: VisitKind, planned: PlannedMinutes) =>
    call("visit_timing_prep_start", { _visit_id: visitId, _visit_kind: kind, _planned_minutes: planned }),
  /** «Пациент вошёл»: начало приёма после подготовки (manual — кнопкой, auto_input — вводом в клинические поля). */
  startVisit: (visitId: string, source: "manual" | "auto_input", delaySeconds = 0) =>
    call("visit_timing_start_visit", { _visit_id: visitId, _source: source, _delay_seconds: delaySeconds }),
  /** «Отменить» сразу после автоматического начала: возврат в подготовку. */
  undoStartVisit: (visitId: string) => call("visit_timing_undo_start_visit", { _visit_id: visitId }),
  manualStart: (visitId: string, kind: VisitKind, planned: PlannedMinutes, restart = false, delaySeconds = 0) =>
    call("visit_timing_manual_start", { _visit_id: visitId, _restart: restart, _visit_kind: kind, _planned_minutes: planned, _delay_seconds: delaySeconds }),
  /** «Продолжить текущий приём»: протокол присоединяется к идущему приёму этого пациента. */
  attach: (visitId: string, kind: VisitKind, planned: PlannedMinutes) =>
    call("visit_timing_attach", { _visit_id: visitId, _visit_kind: kind, _planned_minutes: planned }),
  end: (visitId: string, delaySeconds = 0) =>
    call("visit_timing_end", { _visit_id: visitId, _source: "manual", _delay_seconds: delaySeconds }),
  /** Пауза (paused=true) и снятие паузы (false); время паузы не входит в длительность приёма. */
  pause: (visitId: string, paused: boolean, delaySeconds = 0) =>
    call("visit_timing_pause", { _visit_id: visitId, _paused: paused, _delay_seconds: delaySeconds }),
  setPlan: (visitId: string, kind: VisitKind, planned: PlannedMinutes) =>
    call("visit_timing_set_plan", { _visit_id: visitId, _visit_kind: kind, _planned_minutes: planned }),
  correct: (visitId: string, p: { startedAt: string | null; endedAt: string | null; kind: VisitKind; planned: PlannedMinutes; reason: string }) =>
    call("visit_timing_correct", {
      _visit_id: visitId, _started_at: p.startedAt, _ended_at: p.endedAt,
      _visit_kind: p.kind, _planned_minutes: p.planned, _reason: p.reason,
    }),
};

/* ---------- Несохранённые отметки: переживают перезагрузку вкладки ---------- */

export type PendingAction =
  | "auto_start" | "prep_start" | "manual_start" | "start_visit" | "auto_start_visit" | "end" | "pause" | "resume";
export interface PendingMark { action: PendingAction; at: number; kind: VisitKind; planned: PlannedMinutes }

const key = (visitId: string) => `visitTiming:pending:${visitId}`;

/** Очередь несохранённых отметок по порядку нажатий (старый формат — одна отметка — тоже читается). */
export function readPendingAll(visitId: string): PendingMark[] {
  try {
    const raw = sessionStorage.getItem(key(visitId));
    if (!raw) return [];
    const v = JSON.parse(raw);
    const list = Array.isArray(v) ? v : [v];
    return list.filter((m) => m && typeof m.action === "string") as PendingMark[];
  } catch { return []; }
}
function writePending(visitId: string, list: PendingMark[]): void {
  if (list.length) sessionStorage.setItem(key(visitId), JSON.stringify(list));
  else sessionStorage.removeItem(key(visitId));
}
/** Добавляет отметку в конец очереди: более ранние неотправленные отметки (например, пауза) не теряются. */
export function markPending(visitId: string, mark: PendingMark): void {
  try { writePending(visitId, [...readPendingAll(visitId), mark]); } catch { /* хранилище недоступно — не мешаем работе */ }
}
/** Самая ранняя несохранённая отметка — она отправляется первой. */
export function readPending(visitId: string): PendingMark | null {
  return readPendingAll(visitId)[0] ?? null;
}
/** Снимает отметки; с `at` — только эту отметку (остальные в очереди не трогает). */
export function clearPending(visitId: string, at?: number): void {
  try {
    if (at === undefined) { sessionStorage.removeItem(key(visitId)); return; }
    const list = readPendingAll(visitId);
    const i = list.findIndex((m) => m.at === at);
    if (i < 0) return;
    list.splice(i, 1);
    writePending(visitId, list);
  } catch { /* noop */ }
}

export function runPending(visitId: string, mark: PendingMark): Promise<TimingState> {
  const delay = Math.max(0, Math.round((Date.now() - mark.at) / 1000));
  switch (mark.action) {
    case "auto_start": return timingApi.autoStart(visitId, mark.kind, mark.planned, delay);
    case "prep_start": return timingApi.prepStart(visitId, mark.kind, mark.planned);
    case "start_visit": return timingApi.startVisit(visitId, "manual", delay);
    case "auto_start_visit": return timingApi.startVisit(visitId, "auto_input", delay);
    case "manual_start": return timingApi.manualStart(visitId, mark.kind, mark.planned, false, delay);
    case "end": return timingApi.end(visitId, delay);
    case "pause": return timingApi.pause(visitId, true, delay);
    case "resume": return timingApi.pause(visitId, false, delay);
  }
}

/**
 * Замер с учётом ещё не сохранённых отметок: «Пациент вошёл», «Пауза» и «Продолжить» видны сразу,
 * даже пока ответ сервера не пришёл (или нет связи); после ответа действует серверное значение.
 */
export function withPendingPause<T extends VisitTiming>(t: T, mark: PendingMark | PendingMark[] | null, serverOffsetMs: number): T {
  if (Array.isArray(mark)) return mark.reduce((acc, m) => withPendingPause(acc, m, serverOffsetMs), t);
  if (!mark || t.ended_at) return t;
  const at = mark.at + serverOffsetMs;
  if (mark.action === "start_visit" || mark.action === "auto_start_visit") {
    if (!isPrep(t)) return t;
    const from = Date.parse(t.prep_started_at || t.started_at);
    const start = Math.max(at, from);
    return { ...t, in_prep: false, started_at: new Date(start).toISOString(), prep_seconds: (start - from) / 1000 };
  }
  if (isPrep(t)) return t;
  if (mark.action === "pause" && !t.paused_at) {
    return { ...t, paused_at: new Date(Math.max(at, Date.parse(t.started_at))).toISOString() };
  }
  if (mark.action === "resume" && t.paused_at) {
    const from = Math.max(Date.parse(t.paused_at), Date.parse(t.started_at));
    return { ...t, paused_seconds: (Number(t.paused_seconds) || 0) + Math.max(0, at - from) / 1000, paused_at: null };
  }
  return t;
}

/**
 * Новый протокол: замер начинается в состоянии «Подготовка» (пациент ещё не вошёл), отсчёт приёма не идёт.
 * Приём начинает кнопка «Пациент вошёл» или первый ввод в клинические поля (см. visitAutoStart.ts).
 * Никогда не бросает исключений и не ждёт ответа: отметка остаётся в sessionStorage, блок таймера
 * на странице протокола повторит её при сбое сети. Если у этого пациента уже идёт приём, сервер его
 * не закрывает: блок таймера спросит врача, продолжить текущий приём или начать новый.
 * Не вызывать при импорте и при открытии истории.
 */
export function requestAutoStart(visitId: string, protocolType: string): void {
  try {
    const { kind, planned } = defaultTimingPlan(protocolType);
    const mark: PendingMark = { action: "prep_start", at: Date.now(), kind, planned };
    markPending(visitId, mark);
    void timingApi.prepStart(visitId, kind, planned)
      .then(() => clearPending(visitId, mark.at))
      .catch((e) => { if ((e as TimingError)?.kind !== "network") clearPending(visitId, mark.at); });
  } catch { /* таймер не должен мешать созданию протокола */ }
}
