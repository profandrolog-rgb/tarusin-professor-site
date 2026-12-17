import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Play, Pause, Square, Clock, Pencil, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  VISIT_KINDS, STATUS_LABEL, SOURCE_LABEL, TimingError,
  clearPending, currentPauseMs, defaultPlannedFor, defaultTimingPlan, mergedPlan, elapsedMs, formatDuration, formatMoscowDateTime, formatMoscowTime,
  fromMoscowInput, markPending, moscowDate, readPending, readPendingAll, runPending, timingApi, timingStatus, toMoscowInput, withPendingPause,
  type PendingAction, type PlannedMinutes, type TimingState, type VisitKind,
} from "@/lib/visits/visitTiming";

interface Props {
  visitId: string;
  protocolType: string;
  /** дата визита YYYY-MM-DD: для прошлых визитов замер не запускается */
  visitDate: string;
}

const RETRY_MS = 10_000;
const selectCls = "h-9 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60";

/** Сбой в блоке таймера не должен ронять страницу протокола. */
class TimerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.warn("[visit-timer] сбой блока таймера:", error); }
  render() { return this.state.failed ? null : this.props.children; }
}

export function VisitTimerBar(props: Props) {
  return (
    <TimerBoundary>
      <TimerBarInner key={props.visitId} {...props} />
    </TimerBoundary>
  );
}

function TimerBarInner({ visitId, protocolType, visitDate }: Props) {
  const initialPlan = defaultTimingPlan(protocolType);
  const [state, setState] = useState<TimingState | null>(null);
  const [kind, setKind] = useState<VisitKind>(initialPlan.kind);
  const [planned, setPlanned] = useState<PlannedMinutes>(initialPlan.planned);
  const [busy, setBusy] = useState<PendingAction | "load" | "restart" | "attach" | null>("load");
  const [unsaved, setUnsaved] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const [correctOpen, setCorrectOpen] = useState(false);

  const mounted = useRef(true);
  const inFlight = useRef(false);
  const again = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const apply = useCallback((s: TimingState) => {
    if (!mounted.current) return;
    setState(s);
    if (s.timing) { setKind(s.timing.visit_kind); setPlanned(s.timing.planned_minutes); }
  }, []);

  /** Отправляет несохранённую отметку (если есть) либо читает состояние. Никогда не бросает исключений. */
  const flush = useCallback(async () => {
    if (inFlight.current) { again.current = true; return; }
    inFlight.current = true;
    if (retryTimer.current) { clearTimeout(retryTimer.current); retryTimer.current = null; }
    try {
      const mark = readPending(visitId);
      const s = mark ? await runPending(visitId, mark) : await timingApi.get(visitId);
      if (mark) clearPending(visitId, mark.at);
      apply(s);
      if (mark?.action === "end" && s.skipped === "implausible" && mounted.current) {
        setNote("Время окончания не подставлено: приём слишком длинный или начат в другой день.");
      }
      if (mounted.current) setUnsaved(false);
      // В очереди остались отметки (например, снятие паузы после паузы) — отправляем следующую.
      if (readPending(visitId)) again.current = true;
    } catch (e) {
      const err = e as TimingError;
      if (err?.kind === "network") {
        if (mounted.current) {
          setUnsaved(true);
          retryTimer.current = setTimeout(() => { void flush(); }, RETRY_MS);
        }
      } else {
        clearPending(visitId);
        if (mounted.current) { setUnsaved(false); setNote(err?.message || "Отметка отклонена"); }
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(null);
      if (again.current && mounted.current) { again.current = false; void flush(); }
    }
  }, [visitId, apply]);

  useEffect(() => {
    mounted.current = true;
    void flush();
    const onOnline = () => { void flush(); };
    window.addEventListener("online", onOnline);
    return () => {
      mounted.current = false;
      window.removeEventListener("online", onOnline);
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, [flush]);

  const offset = state?.serverOffsetMs ?? 0;
  // Нажатая, но ещё не сохранённая пауза (или её снятие) действует сразу — и после перезагрузки вкладки.
  const pendingMarks = readPendingAll(visitId);
  // Неотправленное начало или окончание: паузу в это время не ставим, чтобы порядок отметок был однозначным.
  const boundaryPending = pendingMarks.some((m) => m.action !== "pause" && m.action !== "resume");
  const timing = state?.timing ? withPendingPause(state.timing, pendingMarks, offset) : null;
  const status = timingStatus(state ? { timing, otherDoctor: state.otherDoctor } : null);

  const running = !!timing && !timing.ended_at;
  const paused = running && !!timing.paused_at;

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [running]);

  const today = moscowDate(new Date(Date.now() + offset).toISOString());
  const visitIsToday = visitDate === today;
  const own = !!state?.own;
  /** У этого пациента уже идёт приём в другом протоколе: врач явно выбирает, продолжить его или начать новый. */
  const choice = !timing && !state?.otherDoctor && visitIsToday ? state?.active ?? null : null;

  const canStart = !busy && ((status === "none" && visitIsToday && !!state && !choice) || (running && own && !paused));
  // Завершённый приём (в том числе закрытый автоматически) кнопкой не меняется — только «Исправить время».
  const canEnd = !busy && own && running;
  const canPause = !busy && own && running && !paused && !boundaryPending;
  // Исправляет время только врач, который вёл приём; администратор чужие замеры не меняет.
  const canCorrect = !!timing && own;
  const canPlan = !busy && (!timing || own);

  const send = (action: PendingAction) => {
    setNote(null);
    setBusy(action);
    markPending(visitId, { action, at: Date.now(), kind, planned });
    void flush();
  };

  const handleStart = async () => {
    if (!canStart) return;
    if (!timing) { send("manual_start"); return; }
    const since = formatMoscowTime(timing.started_at);
    if (!window.confirm(`Приём уже идёт с ${since}. Отсчитать начало заново с текущего момента?`)) return;
    setNote(null);
    setBusy("restart");
    try {
      apply(await timingApi.manualStart(visitId, kind, planned, true));
    } catch (e) {
      const err = e as TimingError;
      if (mounted.current) setNote(err?.kind === "network" ? "Нет связи: начало не изменено. Повторите." : err?.message || "Отметка отклонена");
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const handleEnd = () => {
    if (!canEnd) return;
    send("end");
  };

  const handlePause = () => {
    if (!canPause) return;
    send("pause");
  };

  /** Снятие паузы всегда доступно: оверлей не должен зависеть от связи и других отметок. */
  const handleResume = () => {
    if (!paused || !own) return;
    send("resume");
  };

  /** «Продолжить текущий приём»: этот протокол присоединяется к идущему приёму, таймер не прерывается. */
  const handleContinue = async () => {
    if (!choice || busy) return;
    setNote(null);
    setBusy("attach");
    try {
      const plan = mergedPlan(choice, protocolType);
      const s = await timingApi.attach(visitId, plan.kind, plan.planned);
      apply(s);
      if (s.skipped === "no_active" && mounted.current) setNote("Текущий приём уже завершён. Нажмите «Приём начат», чтобы начать новый.");
    } catch (e) {
      const err = e as TimingError;
      if (mounted.current) setNote(err?.kind === "network" ? "Нет связи: протокол не присоединён к приёму. Повторите." : err?.message || "Отметка отклонена");
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  /** «Начать новый приём»: предыдущий приём этого врача закрывается, для этого протокола начинается новый отсчёт. */
  const handleStartNew = () => {
    if (!choice || busy) return;
    send("manual_start");
  };

  const changePlan = async (nextKind: VisitKind, nextPlanned: PlannedMinutes) => {
    setKind(nextKind);
    setPlanned(nextPlanned);
    if (!timing) return;
    try {
      apply(await timingApi.setPlan(visitId, nextKind, nextPlanned));
    } catch (e) {
      if (!mounted.current) return;
      setKind(timing.visit_kind);
      setPlanned(timing.planned_minutes);
      setNote((e as TimingError)?.kind === "network" ? "Нет связи: тип визита не сохранён." : "Тип визита не сохранён.");
    }
  };

  const pending = unsaved ? readPending(visitId) : null;
  const statusText = status === "none" && state && !visitIsToday ? "Замер не вёлся" : STATUS_LABEL[status];
  const badgeVariant = status === "running" || status === "paused" ? "default" : status === "review" ? "destructive" : status === "ended" ? "secondary" : "outline";

  return (
    <div className="border-t bg-muted/40 print:hidden" data-testid="visit-timer-bar" aria-label="Длительность приёма">
      <div className="max-w-5xl mx-auto flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 text-sm">
        {/* Крупный отсчёт: всегда на виду в закреплённой верхней панели протокола */}
        <div className="flex items-center gap-3">
          <div className={`flex items-center gap-2 rounded-lg border px-3 py-1 ${paused ? "border-destructive bg-destructive/10 text-destructive" : running ? "border-primary bg-primary/10 text-primary" : "bg-background text-muted-foreground"}`}>
            {paused
              ? <Pause className="h-4 w-4" aria-hidden />
              : running
                ? <span className="h-2.5 w-2.5 rounded-full bg-primary animate-pulse" aria-hidden />
                : <Clock className="h-4 w-4" aria-hidden />}
            <span className="text-3xl font-bold leading-none tabular-nums" data-testid="visit-timer-elapsed"
              aria-label={running ? "Прошло с начала приёма" : "Длительность приёма"}>
              {timing ? formatDuration(elapsedMs(timing, Date.now(), offset)) : "--:--"}
            </span>
          </div>
          <Badge variant={badgeVariant} data-testid="visit-timer-status">{busy === "load" && !state ? "Загрузка…" : statusText}</Badge>
        </div>

        {timing && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>Начало: <strong>{formatMoscowTime(timing.started_at)}</strong>{" "}
              <span className="text-muted-foreground">({SOURCE_LABEL[timing.start_source]})</span></span>
            <span>Окончание: <strong>{formatMoscowTime(timing.ended_at)}</strong>
              {timing.end_source && <span className="text-muted-foreground"> ({SOURCE_LABEL[timing.end_source]})</span>}</span>
            <span className="text-xs text-muted-foreground">время московское</span>
            {(state?.protocols ?? 1) > 1 && (
              <span className="text-xs text-muted-foreground" data-testid="visit-timer-shared">
                один приём, протоколов: {state?.protocols}
              </span>
            )}
          </div>
        )}

        {choice && (
          <div className="basis-full flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2"
            role="group" aria-label="Выбор приёма для этого протокола">
            <span>У этого пациента идёт приём с <strong>{formatMoscowTime(choice.started_at)}</strong>. Этот протокол:</span>
            <Button type="button" size="sm" disabled={!!busy} onClick={() => void handleContinue()}>
              Продолжить текущий приём
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={handleStartNew}>
              Начать новый приём
            </Button>
          </div>
        )}

        <div className="flex items-center gap-2">
          <Label htmlFor="visit-timer-kind" className="sr-only">Тип визита</Label>
          <select id="visit-timer-kind" aria-label="Тип визита" className={selectCls} value={kind} disabled={!canPlan}
            onChange={(e) => { const k = e.target.value as VisitKind; void changePlan(k, defaultPlannedFor(k)); }}>
            {VISIT_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
          <select aria-label="Плановый интервал" className={selectCls} value={planned} disabled={!canPlan}
            onChange={(e) => void changePlan(kind, Number(e.target.value) as PlannedMinutes)}>
            <option value={30}>план 30 мин</option>
            <option value={60}>план 60 мин</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 ml-auto">
          <Button type="button" size="sm" disabled={!canStart} onClick={() => void handleStart()}>
            <Play className="h-4 w-4 mr-1" />Приём начат
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={!canPause} onClick={handlePause}>
            <Pause className="h-4 w-4 mr-1" />Пауза
          </Button>
          <Button type="button" size="sm" variant="secondary" disabled={!canEnd} onClick={handleEnd}
            className="border border-primary/40">
            <Square className="h-4 w-4 mr-1" />Приём закончен
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={!canCorrect} onClick={() => setCorrectOpen(true)}>
            <Pencil className="h-4 w-4 mr-1" />Исправить время
          </Button>
        </div>

        {(unsaved || note || (timing?.needs_review && timing.review_reason)) && (
          <div className="basis-full flex flex-wrap items-center gap-2 text-xs" role="status">
            {timing?.needs_review && timing.review_reason && (
              <span className="text-destructive">{timing.review_reason}. Замер не входит в точную статистику, пока время не исправлено («Исправить время»).</span>
            )}
            {unsaved && (
              <>
                <span className="text-destructive">
                  {pending ? "Таймер не сохранён, повторяю в фоне." : "Таймер не загружен, повторяю в фоне."}
                </span>
                <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => void flush()}>
                  <RefreshCw className="h-3 w-3 mr-1" />Повторить
                </Button>
              </>
            )}
            {note && <span className="text-muted-foreground">{note}</span>}
          </div>
        )}
      </div>

      {timing && paused && own && (
        <PauseOverlay pauseMs={currentPauseMs(timing, Date.now(), offset)} unsaved={unsaved} onResume={handleResume} />
      )}

      {timing && correctOpen && (
        <CorrectDialog
          timing={timing} kind={kind} planned={planned}
          onClose={() => setCorrectOpen(false)}
          onSave={async (p) => { apply(await timingApi.correct(visitId, p)); setNote(null); setCorrectOpen(false); }}
        />
      )}
    </div>
  );
}

/**
 * Крупный сигнал «приём на паузе» поверх всего экрана. Только отображение: протокол под ним
 * продолжает автосохраняться. Нажатие в любое место, Пробел или Enter снимают паузу.
 */
function PauseOverlay({ pauseMs, unsaved, onResume }: { pauseMs: number; unsaved: boolean; onResume: () => void }) {
  const resume = useRef(onResume);
  resume.current = onResume;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== " " && e.key !== "Spacebar" && e.key !== "Enter") return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) resume.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return createPortal(
    <div
      role="dialog" aria-modal="true" aria-label="Приём на паузе" data-testid="visit-pause-overlay"
      className="fixed inset-0 z-[2147483000] flex items-center justify-center bg-black/60 print:hidden"
      style={{ pointerEvents: "auto" }}
      onClick={() => resume.current()}
    >
      <button
        type="button" autoFocus data-testid="visit-pause-resume"
        className="flex aspect-square w-[min(80vmin,30rem)] flex-col items-center justify-center gap-3 rounded-full bg-red-600 p-8 text-center text-white shadow-2xl ring-8 ring-white/30 focus:outline-none focus-visible:ring-white"
      >
        <Pause className="h-12 w-12" aria-hidden />
        <span className="text-3xl font-extrabold leading-tight tracking-wide sm:text-4xl">ПРИЁМ НА ПАУЗЕ</span>
        <span className="text-5xl font-bold tabular-nums sm:text-6xl" data-testid="visit-pause-elapsed" aria-label="Длительность паузы">
          {formatDuration(pauseMs)}
        </span>
        <span className="text-sm font-medium opacity-90">Нажмите, чтобы продолжить приём (Пробел или Enter)</span>
        {unsaved && <span className="text-xs opacity-90">Нет связи: пауза сохранится автоматически</span>}
      </button>
    </div>,
    document.body,
  );
}

function CorrectDialog({ timing, kind, planned, onClose, onSave }: {
  timing: NonNullable<TimingState["timing"]>;
  kind: VisitKind;
  planned: PlannedMinutes;
  onClose: () => void;
  onSave: (p: { startedAt: string | null; endedAt: string | null; kind: VisitKind; planned: PlannedMinutes; reason: string }) => Promise<void>;
}) {
  const [start, setStart] = useState(toMoscowInput(timing.started_at));
  const [end, setEnd] = useState(toMoscowInput(timing.ended_at));
  const [k, setK] = useState<VisitKind>(kind);
  const [p, setP] = useState<PlannedMinutes>(planned);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startIso = fromMoscowInput(start);
  const endIso = end ? fromMoscowInput(end) : null;
  const reasonOk = reason.trim().length >= 3;
  const intervalOk = !!startIso && (!end || (!!endIso && Date.parse(endIso) > Date.parse(startIso)));

  const submit = async () => {
    if (!reasonOk || !intervalOk || saving) return;
    setSaving(true);
    setError(null);
    try {
      // Неизменённое поле не отправляется: отметка сохраняет прежнюю точность и источник.
      await onSave({
        startedAt: start === toMoscowInput(timing.started_at) ? null : startIso,
        endedAt: end === toMoscowInput(timing.ended_at) ? null : endIso,
        kind: k, planned: p, reason: reason.trim(),
      });
    } catch (e) {
      const err = e as TimingError;
      setError(err?.kind === "network" ? "Нет связи: исправление не сохранено. Повторите." : "Исправление отклонено: проверьте время начала и окончания.");
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Исправить время приёма</DialogTitle>
          <DialogDescription>
            Сейчас: {formatMoscowDateTime(timing.started_at)} — {formatMoscowDateTime(timing.ended_at)}. Время московское.
            Старые и новые значения сохраняются в журнале.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="vt-start">Начало</Label>
              <Input id="vt-start" type="datetime-local" step={1} value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="vt-end">Окончание</Label>
              <Input id="vt-end" type="datetime-local" step={1} value={end} onChange={(e) => setEnd(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="vt-kind">Тип визита</Label>
              <select id="vt-kind" className={`${selectCls} w-full`} value={k} onChange={(e) => setK(e.target.value as VisitKind)}>
                {VISIT_KINDS.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="vt-planned">Плановый интервал</Label>
              <select id="vt-planned" className={`${selectCls} w-full`} value={p} onChange={(e) => setP(Number(e.target.value) as PlannedMinutes)}>
                <option value={30}>30 мин</option>
                <option value={60}>60 мин</option>
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="vt-reason">Причина исправления (обязательно)</Label>
            <Textarea id="vt-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="Например: забыл отметить окончание" />
          </div>
          {!intervalOk && <p className="text-xs text-destructive">Окончание должно быть позже начала.</p>}
          {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Отмена</Button>
          <Button type="button" disabled={!reasonOk || !intervalOk || saving} onClick={() => void submit()}>
            Сохранить исправление
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
