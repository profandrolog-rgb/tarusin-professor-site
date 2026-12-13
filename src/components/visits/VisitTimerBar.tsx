import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Play, Square, Clock, Pencil, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  VISIT_KINDS, STATUS_LABEL, SOURCE_LABEL, TimingError,
  clearPending, defaultTimingPlan, elapsedMs, formatDuration, formatMoscowDateTime, formatMoscowTime,
  fromMoscowInput, markPending, moscowDate, readPending, runPending, timingApi, timingStatus, toMoscowInput,
  type PendingAction, type PlannedMinutes, type TimingState, type VisitKind,
} from "@/lib/visits/visitTiming";

interface Props {
  visitId: string;
  protocolType: string;
  /** дата визита YYYY-MM-DD: для прошлых визитов замер не запускается */
  visitDate: string;
}

const RETRY_MS = 10_000;
const LATE_MS = 60_000;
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
  const [busy, setBusy] = useState<PendingAction | "load" | "restart" | null>("load");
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
      if (mark) {
        clearPending(visitId, mark.at);
        const late = Date.now() - mark.at;
        if (late > LATE_MS && mounted.current) {
          setNote(`Отметка сохранена с опозданием на ${Math.round(late / 60000)} мин — при необходимости исправьте время.`);
        }
      }
      apply(s);
      if (mounted.current) setUnsaved(false);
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

  const status = timingStatus(state);
  const timing = state?.timing ?? null;

  useEffect(() => {
    if (status !== "running") return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [status]);

  const offset = state?.serverOffsetMs ?? 0;
  const today = moscowDate(new Date(Date.now() + offset).toISOString());
  const visitIsToday = visitDate === today;
  const own = !!state?.own;
  const autoEnded = !!timing?.ended_at && (timing.end_source === "auto_next_visit" || timing.end_source === "auto_close");

  const canStart = !busy && ((status === "none" && visitIsToday && !!state) || (status === "running" && own));
  const canEnd = !busy && own && (status === "running" || (status === "ended" && autoEnded));
  const canCorrect = !!timing && (own || !!state?.isAdmin);
  const canPlan = !busy && (!timing || own);

  const send = (action: PendingAction) => {
    setNote(null);
    setBusy(action);
    markPending(visitId, { action, at: Date.now(), kind, planned });
    void flush();
  };

  const handleStart = async () => {
    if (!canStart) return;
    if (status === "none") { send("manual_start"); return; }
    const since = formatMoscowTime(timing?.started_at);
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
    if (status === "ended" && !window.confirm(
      `Приём уже завершён автоматически в ${formatMoscowTime(timing?.ended_at)}. Заменить время окончания текущим?`)) return;
    send("end");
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
  const badgeVariant = status === "running" ? "default" : status === "review" ? "destructive" : status === "ended" ? "secondary" : "outline";

  return (
    <div className="border-t bg-muted/40 print:hidden" data-testid="visit-timer-bar" aria-label="Длительность приёма">
      <div className="max-w-5xl mx-auto flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 text-sm">
        {/* Крупный отсчёт: всегда на виду в закреплённой верхней панели протокола */}
        <div className="flex items-center gap-3">
          <div className={`flex items-center gap-2 rounded-lg border px-3 py-1 ${status === "running" ? "border-primary bg-primary/10 text-primary" : "bg-background text-muted-foreground"}`}>
            {status === "running"
              ? <span className="h-2.5 w-2.5 rounded-full bg-primary animate-pulse" aria-hidden />
              : <Clock className="h-4 w-4" aria-hidden />}
            <span className="text-3xl font-bold leading-none tabular-nums" data-testid="visit-timer-elapsed"
              aria-label={status === "running" ? "Прошло с начала приёма" : "Длительность приёма"}>
              {timing && (status === "running" || status === "ended") ? formatDuration(elapsedMs(timing, Date.now(), offset)) : "--:--"}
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
          </div>
        )}

        <div className="flex items-center gap-2">
          <Label htmlFor="visit-timer-kind" className="sr-only">Тип визита</Label>
          <select id="visit-timer-kind" aria-label="Тип визита" className={selectCls} value={kind} disabled={!canPlan}
            onChange={(e) => void changePlan(e.target.value as VisitKind, planned)}>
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
          <Button type="button" size="sm" variant="secondary" disabled={!canEnd} onClick={handleEnd}
            className="border border-primary/40">
            <Square className="h-4 w-4 mr-1" />Приём закончен
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={!canCorrect} onClick={() => setCorrectOpen(true)}>
            <Pencil className="h-4 w-4 mr-1" />Исправить время
          </Button>
        </div>

        {(unsaved || note || (status === "review" && timing?.review_reason)) && (
          <div className="basis-full flex flex-wrap items-center gap-2 text-xs" role="status">
            {status === "review" && timing?.review_reason && (
              <span className="text-destructive">{timing.review_reason}. Нажмите «Исправить время».</span>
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
