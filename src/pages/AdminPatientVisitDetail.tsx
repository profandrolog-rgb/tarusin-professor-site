import { calcAgeText } from "@/lib/surgery/referral";
import { useEffect, useMemo, useRef, useState } from "react";
import { physioCopyDate, physioFromAssignments } from "@/lib/visits/physio";
import { Link, useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2, Printer, Trash2, RotateCcw, Eye, Plus, ChevronDown, Save, X, Copy, Stethoscope, Pencil, FileDown, FileUp, CalendarIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { cn } from "@/lib/utils";
import { formatNextVisitDate } from "@/lib/visits/nextVisit";
import { exportNodeToPdf } from "@/lib/exportPdf";
import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { LoadError } from "@/components/ui/load-error";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { PROTOCOL_TYPE_MAP, ProtocolType } from "@/lib/visits/protocolTypes";
import { DEFAULT_PROTOCOL_DATA } from "@/lib/visits/protocolSchemas";
import { ProtocolForm } from "@/components/visits/ProtocolForm";
import { syncAmbulatorySurgeryJournal } from "@/lib/visits/ambulatorySurgeryJournal";
import { IcdAutocomplete } from "@/components/visits/IcdAutocomplete";
import { useAutoSave } from "@/hooks/useAutoSave";
import { normalizeImportedProtocolData, NORMALIZATION_VERSION } from "@/lib/visits/normalizeProtocolData";
import { ProtocolPrintLayout } from "@/components/visits/ProtocolPrintLayout";
import { AssignmentsPanel, normalizeAssignments, AssignmentsData } from "@/components/visits/AssignmentsPanel";
import { rememberAssignments } from "@/lib/visits/assignmentLibrary";
import { AiReasoningField } from "@/components/visits/AiReasoningField";
import { WriteRxFromAssignments } from "@/components/visits/WriteRxFromAssignments";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { setActiveContext, clearActiveContextIfMatches, subscribePlanItems, popQueuedPlanItems, type ParsedPlanItem } from "@/lib/protocolBridge";
import { useProtocolFragmentReceiver } from "@/hooks/useProtocolFragmentReceiver";
import { mergePlanItemsIntoAssignments } from "@/lib/visits/applyPlanItemsToAssignments";
import PdfBatchUpload from "@/components/medical/PdfBatchUpload";
import { ProtocolImportDialog } from "@/components/visits/ProtocolImportDialog";
import { SchoolCertificateDialog } from "@/components/visits/SchoolCertificateDialog";
import type { SchoolCertificate } from "@/lib/visits/schoolCertificate";
import { PatientHistoryPanel } from "@/components/visits/PatientHistoryPanel";
import { SystemReadinessButton } from "@/components/admin/SystemReadinessButton";
import { NEXT_VISIT_DURATIONS, nextVisitMissing } from "@/lib/visits/nextVisit";
import { flattenProtocolData, fieldLabel, type ParsedProtocol } from "@/lib/visits/protocolImport";
import { handleFormatHotkey, isTemplateStub } from "@/lib/visits/richText";

import VisitRecognizedLabs from "@/components/medical/VisitRecognizedLabs";
import { fetchVisitLabs } from "@/lib/visits/visitLabsFetcher";
import { reportLoadError } from "@/lib/reportLoadError";
import { VisitTimerBar } from "@/components/visits/VisitTimerBar";
import { requestAutoStart } from "@/lib/visits/visitTiming";
import { autoStartField, isManualTextInput, notifyClinicalInput } from "@/lib/visits/visitAutoStart";

interface Visit {
  id: string;
  patient_id: string;
  visit_date: string;
  protocol_type: ProtocolType;
  protocol_data: Json;
  diagnosis: string | null;
  icd_code: string | null;
  next_visit_date: string | null;
  patient: { id: string; full_name: string; history_number: string | null; birth_date: string; sex: "M" | "F" | null } | null;
}

interface SiblingVisit {
  id: string;
  visit_date: string;
  protocol_type: ProtocolType;
  diagnosis: string | null;
}

const isProtocolRecord = (data: Json): data is { [key: string]: Json } => {
  return !!data && typeof data === "object" && !Array.isArray(data);
};

const serializeVisit = (v: Visit) => JSON.stringify({
  visit_date: v.visit_date,
  diagnosis: v.diagnosis,
  icd_code: v.icd_code,
  next_visit_date: v.next_visit_date,
  protocol_data: v.protocol_data,
});

export default function AdminPatientVisitDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, loading: authLoading, isAdmin, isSurgeon } = useAuth();
  const [visit, setVisit] = useState<Visit | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const saveQueuedRef = useRef(false);
  const [saveElapsed, setSaveElapsed] = useState(0);

  const [baseline, setBaseline] = useState<string>("");
  const [siblings, setSiblings] = useState<SiblingVisit[]>([]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [certificateOpen, setCertificateOpen] = useState(false);
  useEffect(() => {
    const open = () => setCertificateOpen(true);
    window.addEventListener("visit:open-certificate", open);
    return () => window.removeEventListener("visit:open-certificate", open);
  }, []);

  const [labsRefresh, setLabsRefresh] = useState(0);
  const [previewLabs, setPreviewLabs] = useState<{ labs: any[]; previous: any[] }>({ labs: [], previous: [] });
  const [previewLabsError, setPreviewLabsError] = useState<unknown>(null);
  const [previewLabsTick, setPreviewLabsTick] = useState(0);
  const [calendarMonth, setCalendarMonth] = useState<Date | undefined>(undefined);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [duplicateDate, setDuplicateDate] = useState<Date | undefined>(undefined);

  // Для окна «Предпросмотр»: та же таблица анализов и динамика, что на странице печати
  useEffect(() => {
    if (!previewOpen || !id) return;
    let cancelled = false;
    (async () => {
      try {
        const { labs, previous } = await fetchVisitLabs(id);
        if (cancelled) return;
        setPreviewLabs({ labs, previous });
        setPreviewLabsError(null);
      } catch (e) {
        if (!cancelled) setPreviewLabsError(e);
      }
    })();
    return () => { cancelled = true; };
  }, [previewOpen, id, previewLabsTick]);

  useEffect(() => {
    if (!authLoading && !user) navigate("/auth");
    if (!authLoading && user && !isAdmin && !isSurgeon) navigate("/");
  }, [authLoading, user, isAdmin, isSurgeon, navigate]);

  useProtocolFragmentReceiver({ patientId: visit?.patient_id, kind: "visit" });

  // Receive structured plan items from Cabinet ("Распределить по плану") and merge into assignments.
  useEffect(() => {
    if (!visit?.patient_id) return;
    const ingest = (items: ParsedPlanItem[]) => {
      if (!items?.length) return;
      setVisit((v) => {
        if (!v) return v;
        const base = isProtocolRecord(v.protocol_data) ? { ...(v.protocol_data as any) } : {};
        const cur = normalizeAssignments(base.assignments);
        base.assignments = mergePlanItemsIntoAssignments(cur, items);
        return { ...v, protocol_data: base as Json };
      });
      toast({ title: `Добавлено в назначения: ${items.length}` });
    };
    const unsub = subscribePlanItems((msg) => ingest(msg.items), { patientId: visit.patient_id });
    const queued = popQueuedPlanItems({ patientId: visit.patient_id });
    if (queued.length) ingest(queued.flatMap((q) => q.items));
    return unsub;
  }, [visit?.patient_id]);

  useEffect(() => {
    if (!visit?.patient?.full_name) return;
    setActiveContext({
      patientId: visit.patient.id,
      patientName: visit.patient.full_name,
      targetId: visit.id,
      kind: "visit",
      url: window.location.pathname + window.location.search,
    });
    return () => clearActiveContextIfMatches(visit.id);
  }, [visit?.id, visit?.patient?.id, visit?.patient?.full_name]);


  useEffect(() => {
    if (!id) return;
    setLoading(true);
    setBaseline("");
    supabase
      .from("patient_visits")
      .select("*, patient:patients(id, full_name, history_number, birth_date, sex)")
      .eq("id", id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) toast({ title: "Ошибка загрузки", description: error.message, variant: "destructive" });
        if (data) {
          const v = data as Visit;
          const original = v.protocol_data;
          const normalized = normalizeImportedProtocolData(v.protocol_type, original);
          v.protocol_data = normalized;
          setVisit(v);
          setBaseline(serializeVisit(v));
          const prevVersion = isProtocolRecord(original)
            ? (original._normalized_version as number | undefined) : undefined;
          const newVersion = isProtocolRecord(normalized)
            ? (normalized._normalized_version as number | undefined) : undefined;
          if (newVersion === NORMALIZATION_VERSION && prevVersion !== NORMALIZATION_VERSION) {
            supabase.from("patient_visits").update({ protocol_data: normalized }).eq("id", v.id)
              .then(({ error: upErr }) => { if (upErr) console.warn("[normalize] auto-persist failed:", upErr.message); });
          }
        }
        setLoading(false);
      });
  }, [id]);

  // Load siblings for "Открыть протокол" dropdown
  useEffect(() => {
    if (!visit?.patient_id) return;
    supabase.from("patient_visits")
      .select("id, visit_date, protocol_type, diagnosis")
      .eq("patient_id", visit.patient_id)
      .neq("id", visit.id)
      .order("visit_date", { ascending: false })
      .limit(50)
      .then(({ data, error }) => { if (error) reportLoadError("patient_visits", error); setSiblings((data || []) as SiblingVisit[]); });
  }, [visit?.patient_id, visit?.id]);

  const isDirty = useMemo(() => {
    if (!visit || !baseline) return false;
    return serializeVisit(visit) !== baseline;
  }, [visit, baseline]);
  const isDirtyRef = useRef(isDirty);
  useEffect(() => { isDirtyRef.current = isDirty; }, [isDirty]);

  const update = (patch: Partial<Visit>) => setVisit((v) => (v ? { ...v, ...patch } : v));
  /** true только на время обработки настоящего ввода текста врачом в форме протокола */
  const typedByHand = useRef(false);

  /** Заполнение открытой формы данными, распознанными из документа старого формата. */
  // Старый документ — это история наблюдения: поля сегодняшнего визита не трогаем,
  // всё распознанное дописываем отдельным абзацем в «Анамнез».
  const applyImportedProtocol = (parsed: ParsedProtocol) => {
    const fmt = (d?: string) => {
      if (!d) return "";
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
      return m ? `${m[3]}.${m[2]}.${m[1]}` : d;
    };
    const lines: string[] = [];
    const head = `Из документа${parsed.visit_date ? ` от ${fmt(parsed.visit_date)}` : ""}:`;
    if (parsed.diagnosis) lines.push(`Диагноз: ${parsed.diagnosis}${parsed.icd_code ? ` (${parsed.icd_code})` : ""}.`);
    // Группируем по разделам: «Соматический статус: общее состояние — …; живот — …»
    const groups = new Map<string, string[]>();
    for (const f of flattenProtocolData((parsed.protocol_data || {}) as Record<string, any>)) {
      if (/^(_|day_number|next_visit)/.test(f.path)) continue;
      if (isTemplateStub(f.value)) continue;
      if (/^sexual_formula\./.test(f.path) && f.value.trim() === "0") continue;
      const parts = f.path.split(".");
      const top = fieldLabel(parts[0]);
      if (parts.length === 1) { lines.push(`${top}: ${f.value}`); continue; }
      const sub = fieldLabel(parts[parts.length - 1]);
      const item = /^[А-ЯЁ][а-яё]/.test(sub) ? `${sub.charAt(0).toLowerCase()}${sub.slice(1)} — ${f.value}` : `${sub} ${f.value}`;
      if (!groups.has(top)) groups.set(top, []);
      groups.get(top)!.push(item);
    }
    for (const [top, items] of groups) lines.push(`${top}: ${items.join("; ")}.`);
    if (parsed.unmapped?.trim()) lines.push(parsed.unmapped.trim());
    if (!lines.length) {
      toast({ title: "В документе нет данных для анамнеза", variant: "destructive" });
      return;
    }
    const block = `${head}\n${lines.join("\n")}`;
    setVisit((v) => {
      if (!v) return v;
      const base: Record<string, any> = isProtocolRecord(v.protocol_data)
        ? { ...(v.protocol_data as any) } : {};
      const prev = typeof base.anamnesis === "string" ? base.anamnesis.trim() : "";
      base.anamnesis = prev ? `${prev}\n\n${block}` : block;
      return { ...v, protocol_data: base as Json };
    });
    toast({ title: "Старый документ добавлен в анамнез", description: "Поля сегодняшнего осмотра не изменены. Проверьте и сохраните." });
  };


  const handleSave = async () => {
    if (!visit) return;
    // Одно сохранение за раз: иначе медленный первый запрос может завершиться
    // позже второго и записать в базу более старую версию протокола.
    // Повторное нажатие во время сохранения ставит одно сохранение в очередь.
    if (savingRef.current) { saveQueuedRef.current = true; return; }
    savingRef.current = true;
    setSaving(true);
    setSaveElapsed(0);
    const startedAt = performance.now();
    const ticker = window.setInterval(
      () => setSaveElapsed(Math.round((performance.now() - startedAt) / 1000)),
      500,
    );
    // Амбулаторная операция: заносим её в журнал операций до записи протокола,
    // чтобы номер строки журнала сохранился вместе с протоколом и не было дублей.
    let protocolData = visit.protocol_data;
    let journalNote: { title: string; description: string } | null = null;
    if (visit.protocol_type === "ambulatory_surgery" && isProtocolRecord(visit.protocol_data)) {
      const pd = visit.protocol_data as Record<string, any>;
      const sync = await syncAmbulatorySurgeryJournal({
        patientName: visit.patient?.full_name, birthDate: visit.patient?.birth_date,
        visitDate: visit.visit_date, visitDiagnosis: visit.diagnosis, data: pd,
      });
      if (sync.status === "saved") {
        if (pd.amb?.journal_entry_id !== sync.id) {
          protocolData = { ...pd, amb: { ...(pd.amb || {}), journal_entry_id: sync.id } } as Json;
          setVisit((v) => {
            if (!v || !isProtocolRecord(v.protocol_data)) return v;
            const cur = v.protocol_data as Record<string, any>;
            return { ...v, protocol_data: { ...cur, amb: { ...(cur.amb || {}), journal_entry_id: sync.id } } as Json };
          });
        }
      } else if (sync.status === "incomplete") {
        journalNote = { title: "В журнал операций не занесено", description: "Укажите название операции и диагноз, затем сохраните ещё раз." };
      } else {
        journalNote = { title: "Журнал операций не обновлён", description: `${sync.message}. Протокол сохраняется отдельно; нажмите «Сохранить» ещё раз.` };
      }
    }
    const payload = {
      visit_date: visit.visit_date,
      diagnosis: visit.diagnosis,
      icd_code: visit.icd_code,
      next_visit_date: visit.next_visit_date,
      protocol_data: protocolData,
    };

    // Жёсткий предел на попытку: висящий запрос лучше оборвать и повторить,
    // чем держать врача в ожидании неопределённое время.
    const ATTEMPT_TIMEOUT_MS = 40000;
    const attempt = async () => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);
      try {
        return await supabase
          .from("patient_visits")
          .update(payload)
          .eq("id", visit.id)
          .select("id")
          .abortSignal(controller.signal);
      } finally {
        clearTimeout(timer);
      }
    };

    let rows: { id: string }[] | null = null;
    let error: { message: string; code?: string } | null = null;

    try {
      const first = await attempt();
      rows = first.data;
      error = first.error;

      // Обновляем токен только если проблема действительно в авторизации —
      // при сетевом сбое лишний refreshSession добавлял ещё несколько секунд.
      if (error) {
        const msg = `${error.message || ""} ${error.code || ""}`.toLowerCase();
        const authIssue = msg.includes("jwt") || msg.includes("token") || msg.includes("401") || msg.includes("permission");
        if (authIssue) await supabase.auth.refreshSession().catch(() => null);
        const retry = await attempt();
        rows = retry.data;
        error = retry.error;
      }
    } catch (caught) {
      error = { message: caught instanceof Error ? caught.message : "Сетевая ошибка" };
    } finally {
      clearInterval(ticker);
      savingRef.current = false;
      setSaving(false);
      setSaveElapsed(0);
    }

    const tookMs = Math.round(performance.now() - startedAt);
    if (tookMs > 4000) console.warn(`[visit-save] запись заняла ${tookMs} мс`);
    if (error) {
      const networkIssue = /failed to fetch|network|abort/i.test(error.message);
      toast({
        title: "Не удалось связаться с сервером",
        description: networkIssue
          ? "Черновик сохранён на устройстве. Проверьте интернет и нажмите «Сохранить» ещё раз."
          : error.message,
        variant: "destructive",
      });
    } else if (!rows || rows.length === 0) {
      // Запрос прошёл, но ни одна строка не обновилась — почти всегда потеря сессии/прав.
      toast({
        title: "Протокол не сохранён",
        description: "Сервер не подтвердил запись (возможно, истёк вход). Не закрывайте страницу: войдите заново в другой вкладке и нажмите «Сохранить» ещё раз — черновик сохранён локально.",
        variant: "destructive",
      });
    } else {
      clearDraft();
      setBaseline(serializeVisit({ ...visit, protocol_data: protocolData }));
      // Запоминаем все формулировки назначений в библиотеку (не блокирует сохранение).
      if (isProtocolRecord(visit.protocol_data)) {
        void rememberAssignments((visit.protocol_data as any).assignments);
      }
      toast({ title: "Сохранено", description: `${(tookMs / 1000).toFixed(1)} с` });
      if (journalNote) toast({ ...journalNote, variant: "destructive" });
    }
    // Правки, сделанные во время сохранения, сохраняем следующим запросом —
    // уже после завершения текущего, с актуальным состоянием формы.
    if (saveQueuedRef.current) {
      saveQueuedRef.current = false;
      if (!error) setTimeout(() => { if (isDirtyRef.current) void handleSaveRef.current(); }, 0);
    }
  };

  const handleSaveRef = useRef(handleSave);
  useEffect(() => { handleSaveRef.current = handleSave; });

  // Ctrl+S / Cmd+S
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) {
        e.preventDefault();
        if (isDirtyRef.current) handleSaveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // beforeunload guard
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const confirmIfDirty = (cb: () => void) => {
    if (isDirty && !window.confirm("Есть несохранённые изменения. Уйти без сохранения?")) return;
    cb();
  };

  const { loadDraft, clearDraft, hasDraft } = useAutoSave({
    key: id ? `visit_${id}` : "visit_new",
    data: visit ? {
      visit_date: visit.visit_date,
      diagnosis: visit.diagnosis,
      icd_code: visit.icd_code,
      next_visit_date: visit.next_visit_date,
      protocol_data: visit.protocol_data,
    } : {},
    enabled: !!visit,
  });

  const restoreDraft = () => {
    const draft = loadDraft();
    if (draft) {
      setVisit((v) => (v ? { ...v, ...draft } : v));
      toast({ title: "Черновик восстановлен" });
    }
  };

  const handleDelete = async () => {
    if (!visit) return;
    if (!confirm("Удалить этот визит безвозвратно?")) return;
    const { error } = await supabase.from("patient_visits").delete().eq("id", visit.id);
    if (error) toast({ title: "Не удалось удалить", description: error.message, variant: "destructive" });
    else navigate("/admin/visits");
  };

  const handleDuplicate = async (selectedDate?: Date) => {
    if (!visit) return;
    const proceed = () => true;
    const isPhysio = visit.protocol_type === "physio_session";
    const confirmation = isPhysio
      ? "Есть несохранённые изменения. Перенести их в копию на выбранную дату, не сохраняя исходный протокол?"
      : "Есть несохранённые изменения. Дублировать без сохранения?";
    if (isDirty && !window.confirm(confirmation)) return;
    const copyDate = isPhysio ? physioCopyDate(selectedDate) : format(new Date(), "yyyy-MM-dd");
    const { data, error } = await supabase
      .from("patient_visits")
      .insert({
        patient_id: visit.patient_id,
        visit_date: copyDate,
        protocol_type: visit.protocol_type,
        protocol_data: visit.protocol_data,
        diagnosis: visit.diagnosis,
        icd_code: visit.icd_code,
        next_visit_date: null,
        created_by: user?.id,
      })
      .select("id")
      .single();
    if (error || !data) {
      toast({ title: "Не удалось дублировать", description: error?.message, variant: "destructive" });
      return;
    }
    // Копия на сегодня — новый приём; лист физиолечения и копии на другую дату таймер не запускают.
    if (!isPhysio) requestAutoStart(data.id, visit.protocol_type);
    toast({ title: "Протокол продублирован", description: isPhysio ? `Дата копии: ${format(new Date(copyDate + "T00:00:00"), "dd.MM.yyyy")}` : "Измените динамические поля." });
    navigate(`/admin/visits/${data.id}`);
    void proceed;
  };

  /** Создать (или открыть существующий) протокол УЗДГ органов МПС
   *  для того же пациента — чтобы первичная консультация + УЗИ делались за один шаг. */
  const handleAddUziUrinary = async () => {
    if (!visit) return;
    if (isDirty && !window.confirm("Есть несохранённые изменения в текущем протоколе. Продолжить?")) return;

    // Если у пациента уже есть сегодняшний УЗДГ МПС — открываем его, а не плодим дубль.
    const today = format(new Date(), "yyyy-MM-dd");
    const existing = siblings.find((s) => s.protocol_type === "uzi_reproductive" && s.visit_date === today);
    if (existing) {
      toast({ title: "Открываю существующий УЗДГ МПС", description: "Протокол за сегодня уже создан." });
      navigate(`/admin/visits/${existing.id}`);
      return;
    }

    const { data, error } = await supabase
      .from("patient_visits")
      .insert({
        patient_id: visit.patient_id,
        visit_date: today,
        protocol_type: "uzi_reproductive",
        protocol_data: (DEFAULT_PROTOCOL_DATA["uzi_reproductive"] as any) || {},
        diagnosis: visit.diagnosis,
        icd_code: visit.icd_code,
        created_by: user?.id,
      })
      .select("id")
      .single();

    if (error || !data) {
      toast({ title: "Не удалось создать УЗДГ МПС", description: error?.message, variant: "destructive" });
      return;
    }
    toast({ title: "УЗДГ органов МПС создан", description: "Заполните параметры исследования." });
    requestAutoStart(data.id, "uzi_reproductive");
    navigate(`/admin/visits/${data.id}`);
  };



  /** Одной кнопкой: физиопроцедуры из назначений → новый протокол физиолечения. */
  const handleCreatePhysio = async (treatments: string[]) => {
    if (!visit) return;
    const physio = physioFromAssignments(treatments);
    if (!physio) {
      toast({ title: "В назначениях нет физиопроцедур", variant: "destructive" });
      return;
    }
    if (isDirty && !window.confirm("Есть несохранённые изменения в текущем протоколе. Продолжить?")) return;
    const { data, error } = await supabase
      .from("patient_visits")
      .insert({
        patient_id: visit.patient_id,
        visit_date: format(new Date(), "yyyy-MM-dd"),
        protocol_type: "physio_session" as any,
        protocol_data: { ...((DEFAULT_PROTOCOL_DATA as any)["physio_session"] || {}), ...physio } as any,
        diagnosis: visit.diagnosis,
        icd_code: visit.icd_code,
      })
      .select("id")
      .single();
    if (error || !data) {
      toast({ title: "Не удалось создать протокол физиолечения", description: error?.message, variant: "destructive" });
      return;
    }
    toast({ title: "Протокол физиолечения создан", description: `Перенесено процедур: ${physio.procedures?.length}` });
    navigate(`/admin/visits/${data.id}`);
  };

  if (authLoading || loading) return <div className="min-h-screen flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!visit) return <div className="p-8 text-center">Визит не найден</div>;

  const def = PROTOCOL_TYPE_MAP[visit.protocol_type];

  return (
    <TooltipProvider delayDuration={200}>
      <div className="min-h-screen bg-background">
        {/* STICKY ACTION BAR */}
        <div className="sticky top-0 z-50 bg-background border-b shadow-sm">
          <div className="max-w-5xl mx-auto flex flex-wrap items-center gap-2 px-4 py-1.5 min-h-12">
            {/* Left group */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => confirmIfDirty(() => navigate("/admin/visits"))}
                >
                  <ArrowLeft className="h-4 w-4 md:mr-1" />
                  <span className="hidden md:inline">К журналу</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>К журналу визитов</TooltipContent>
            </Tooltip>

            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm">
                      <span className="hidden md:inline">Открыть протокол</span>
                      <span className="md:hidden">Протокол</span>
                      <ChevronDown className="h-4 w-4 ml-1" />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>Другие протоколы пациента</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="start" className="max-h-[60vh] overflow-y-auto w-80">
                {siblings.length === 0 ? (
                  <DropdownMenuItem disabled>Нет других протоколов</DropdownMenuItem>
                ) : (
                  siblings.map((s) => {
                    const title = PROTOCOL_TYPE_MAP[s.protocol_type]?.title || s.protocol_type;
                    const dx = s.diagnosis ? ` — ${s.diagnosis.slice(0, 40)}${s.diagnosis.length > 40 ? "…" : ""}` : "";
                    return (
                      <DropdownMenuItem
                        key={s.id}
                        onSelect={() => confirmIfDirty(() => navigate(`/admin/visits/${s.id}`))}
                      >
                        <span className="text-xs">
                          <strong>{format(new Date(s.visit_date), "dd.MM.yyyy")}</strong> — {title}{dx}
                        </span>
                      </DropdownMenuItem>
                    );
                  })
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="sm" asChild>
                  <Link to={`/admin/visits/new?patient_id=${visit.patient_id}`} onClick={(e) => {
                    if (isDirty && !window.confirm("Есть несохранённые изменения. Уйти без сохранения?")) {
                      e.preventDefault();
                    }
                  }}>
                    <Plus className="h-4 w-4 md:mr-1" />
                    <span className="hidden md:inline">Новый протокол</span>
                  </Link>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Создать новый протокол для этого пациента</TooltipContent>
            </Tooltip>

            {visit.protocol_type === "physio_session" ? (
              <Popover open={duplicateOpen} onOpenChange={(open) => {
                if (open) setDuplicateDate(new Date());
                setDuplicateOpen(open);
              }}>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" aria-label="Дублировать протокол датой">
                    <Copy className="h-4 w-4 md:mr-1" />
                    <span className="hidden md:inline">Дублировать протокол датой</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-3" align="start" collisionPadding={12}>
                  <div className="space-y-2">
                    <Label>Дата копии</Label>
                    <div className="text-sm">{duplicateDate ? format(duplicateDate, "dd.MM.yyyy") : "Выберите дату"}</div>
                    <Calendar mode="single" selected={duplicateDate} onSelect={setDuplicateDate}
                      defaultMonth={duplicateDate} fixedWeeks initialFocus className="pointer-events-auto" />
                    <Button type="button" className="w-full gap-1" disabled={!duplicateDate}
                      onClick={() => handleDuplicate(duplicateDate)}>
                      <Copy className="h-4 w-4" /> Создать копию
                    </Button>
                  </div>
                </PopoverContent>
              </Popover>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="outline" size="sm" onClick={() => handleDuplicate()}>
                    <Copy className="h-4 w-4 md:mr-1" />
                    <span className="hidden md:inline">Дублировать</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Создать копию этого протокола (сегодняшняя дата)</TooltipContent>
              </Tooltip>
            )}

            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
                  <FileUp className="h-4 w-4 md:mr-1" />
                  <span className="hidden md:inline">Импорт из документа</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Распознать протокол старого формата (Word, PDF, скан, текст) и заполнить форму</TooltipContent>
            </Tooltip>

            <Button variant="outline" size="sm" onClick={() => setCertificateOpen(true)} aria-label="Справка о прохождении лечения">
              <FileDown className="h-4 w-4 md:mr-1" />Справка
            </Button>
            <SchoolCertificateDialog open={certificateOpen} onOpenChange={setCertificateOpen} visitId={visit.id}
              visitDate={visit.visit_date} patientName={visit.patient?.full_name} birthDate={visit.patient?.birth_date}
              diagnosis={visit.diagnosis}
              saved={isProtocolRecord(visit.protocol_data) ? (visit.protocol_data.school_certificate as SchoolCertificate | undefined) : undefined}
              onApply={(certificate) => {
                const base = isProtocolRecord(visit.protocol_data) ? { ...visit.protocol_data } : {};
                update({ protocol_data: { ...base, school_certificate: certificate as unknown as Json } });
              }} />

            <ProtocolImportDialog
              open={importOpen}
              onOpenChange={setImportOpen}
              patientId={visit.patient_id}
              patientName={visit.patient?.full_name}
              currentVisitId={visit.id}
              onApply={applyImportedProtocol}
              onSaved={(vid) => { if (vid !== visit.id) navigate(`/admin/visits/${vid}`); }}
            />



            {visit.protocol_type === "primary_short" && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleAddUziUrinary}
                    className="gap-1 border-primary/40 text-primary hover:bg-primary/5"
                  >
                    <Stethoscope className="h-4 w-4 md:mr-1" />
                    <span className="hidden md:inline">+ УЗДГ органов МПС</span>
                    <span className="md:hidden">+ УЗДГ</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Создать протокол УЗИ органов мочевыделительной системы для того же пациента</TooltipContent>
              </Tooltip>
            )}



            {/* Right group */}
            <div className="ml-auto flex items-center gap-2">
              {hasDraft() && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="outline" size="sm" onClick={restoreDraft}>
                      <RotateCcw className="h-4 w-4 md:mr-1" />
                      <span className="hidden md:inline">Черновик</span>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Восстановить автосохранённый черновик</TooltipContent>
                </Tooltip>
              )}

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="outline" size="sm" onClick={() => {
                    const missing = nextVisitMissing(visit.next_visit_date, visit.protocol_data);
                    if (missing.length) {
                      toast({ title: "Заполните перед просмотром", description: "Не указано: " + missing.join(", "), variant: "destructive" });
                      return;
                    }
                    setPreviewOpen(true);
                  }}>
                    <Eye className="h-4 w-4 md:mr-1" />
                    <span className="hidden md:inline">Предпросмотр</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Полный предпросмотр бланка</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="sm" onClick={handleDelete} className="text-destructive">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Удалить визит</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    onClick={handleSave}
                    disabled={saving || !isDirty}
                    className={isDirty ? "bg-green-600 hover:bg-green-700 text-white" : ""}
                  >
                    {saving ? <Loader2 className="h-4 w-4 md:mr-1 animate-spin" /> : <Save className="h-4 w-4 md:mr-1" />}
                    <span className="hidden md:inline">{saving ? `Сохраняю${saveElapsed ? ` ${saveElapsed} с` : "…"}` : "Сохранить"}</span>
                    {isDirty && <span className="ml-1 inline-block w-2 h-2 rounded-full bg-yellow-300" />}
                  </Button>

                </TooltipTrigger>
                <TooltipContent>
                  {isDirty ? "Есть несохранённые изменения (Ctrl+S)" : "Всё сохранено"}
                </TooltipContent>
              </Tooltip>
            </div>
          </div>

          {isDirty && (
            <div className="bg-yellow-50 border-t border-b border-yellow-300 text-yellow-900 text-xs px-4 py-1.5 text-center">
              ⚠ Есть несохранённые изменения — не забудьте сохранить (Ctrl+S)
            </div>
          )}

          {/* Длительность приёма: в закреплённой панели, всегда на виду; запросы не связаны с сохранением протокола */}
          <VisitTimerBar visitId={visit.id} protocolType={visit.protocol_type} visitDate={visit.visit_date} />
        </div>

        {/* Плавающая кнопка сохранения — всегда доступна в любом протоколе */}
        <Button
          size="lg"
          onClick={handleSave}
          disabled={saving}
          className={`fixed bottom-6 right-6 z-50 shadow-lg rounded-full ${isDirty ? "bg-green-600 hover:bg-green-700 text-white" : ""}`}
        >
          {saving ? <Loader2 className="h-5 w-5 mr-2 animate-spin" /> : <Save className="h-5 w-5 mr-2" />}
          {saving ? `Сохраняю${saveElapsed ? ` ${saveElapsed} с` : "…"}` : "Сохранить"}
          {isDirty && <span className="ml-2 inline-block w-2 h-2 rounded-full bg-yellow-300" />}

        </Button>

        <div className="max-w-5xl mx-auto space-y-6 p-4 md:p-8">
          <h1 className="text-2xl font-bold">{def?.title || visit.protocol_type}</h1>

          <SystemReadinessButton label="Проверить систему перед приёмом" />


          <Card>
            <CardHeader><CardTitle className="text-base">Пациент</CardTitle></CardHeader>
            <CardContent className="text-sm space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground">ФИО:</span> {visit.patient?.full_name}
                {visit.patient_id && (
                  <Link
                    to={`/admin/patients/${visit.patient_id}/edit`}
                    title="Редактировать карточку пациента"
                    className="inline-flex items-center justify-center w-6 h-6 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </Link>
                )}
              </div>
              <div><span className="text-muted-foreground">№ ИБ:</span> <span className="font-mono">{visit.patient?.history_number || "—"}</span></div>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground">Дата рождения:</span>
                {visit.patient?.birth_date ? format(new Date(visit.patient.birth_date), "dd.MM.yyyy") : "—"}
                {visit.patient?.birth_date && <span className="text-muted-foreground">(возраст: {calcAgeText(visit.patient.birth_date, visit.visit_date)})</span>}
                {visit.patient_id && (
                  <Link
                    to={`/admin/patients/${visit.patient_id}/edit`}
                    title="Исправить дату рождения в карточке"
                    className="inline-flex items-center justify-center w-6 h-6 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </Link>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Метаданные визита</CardTitle></CardHeader>
            <CardContent className="grid md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label>Дата визита</Label>
                <Input type="date" value={visit.visit_date} onChange={(e) => update({ visit_date: e.target.value })} />
              </div>
              {(() => {
                const pd: any = isProtocolRecord(visit.protocol_data) ? visit.protocol_data : {};
                const setPd = (p: Record<string, any>) => update({ protocol_data: { ...pd, ...p } });
                const range = !!pd.next_visit_range;
                const noNextVisit = pd.next_visit_none === true;
                return (
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 text-sm cursor-pointer">
                      <Checkbox checked={noNextVisit} onCheckedChange={(value) => update({
                        next_visit_date: null,
                        protocol_data: { ...pd, next_visit_none: value === true, next_visit_range: false, next_visit_date_to: null, next_visit_duration: null },
                      })} />
                      Нет повторного визита
                    </label>
                    {!noNextVisit && <>
                    <div className="flex items-center justify-between gap-2">
                      <Label>Контрольный осмотр *</Label>
                      <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          checked={range}
                          onChange={(e) => setPd({ next_visit_range: e.target.checked, ...(e.target.checked ? {} : { next_visit_date_to: null }) })}
                        />
                        Интервал дат
                      </label>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {(() => {
                        const toD = (s?: string | null) => (s ? new Date(s.slice(0, 10) + "T00:00:00") : undefined);
                        const toS = (d?: Date) => (d ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : null);
                        const from = toD(visit.next_visit_date);
                        const to = toD(pd.next_visit_date_to);
                        const activeMonth = calendarMonth || from || new Date();
                        return (
                          <>
                            <Popover>
                              <PopoverTrigger asChild>
                                <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5 px-3">
                                  <CalendarIcon className="h-4 w-4" />
                                  {from ? from.toLocaleDateString("ru-RU") + (range ? " — " + (to ? to.toLocaleDateString("ru-RU") : "…") : "") : "Выбрать дату"}
                                </Button>
                              </PopoverTrigger>
                              <PopoverContent className="w-auto p-0" align="start" side="bottom" collisionPadding={12}>
                                {range ? (
                                  <Calendar mode="range" selected={{ from, to }} numberOfMonths={2} fixedWeeks
                                    month={activeMonth} onMonthChange={setCalendarMonth}
                                    initialFocus className="p-3 pointer-events-auto"
                                    onSelect={(r: any) => update({ next_visit_date: toS(r?.from), protocol_data: { ...pd, next_visit_date_to: toS(r?.to) } })} />
                                ) : (
                                  <Calendar mode="single" selected={from} fixedWeeks
                                    month={activeMonth} onMonthChange={setCalendarMonth}
                                    initialFocus className="p-3 pointer-events-auto"
                                    onSelect={(d: any) => update({ next_visit_date: toS(d) })} />
                                )}
                              </PopoverContent>
                            </Popover>
                            {from && (
                              <Button type="button" variant="ghost" size="sm"
                                onClick={() => update({ next_visit_date: null, protocol_data: { ...pd, next_visit_date_to: null } })}>Сбросить</Button>
                            )}
                          </>
                        );
                      })()}
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Рекомендованное время приёма *</Label>
                      <select
                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                        value={pd.next_visit_duration || ""}
                        onChange={(e) => setPd({ next_visit_duration: e.target.value || null })}
                      >
                        <option value="">— выберите —</option>
                        {NEXT_VISIT_DURATIONS.map((d) => <option key={d} value={d}>{d}</option>)}
                      </select>
                    </div>
                    </>}
                  </div>
                );
              })()}
              <div className="space-y-1">
                <Label>Код МКБ-10</Label>
                <IcdAutocomplete
                  value={visit.icd_code || ""}
                  onChange={(code, name) => update({ icd_code: code, diagnosis: visit.diagnosis || name || null })}
                />
              </div>
              <div className="space-y-1 md:col-span-2">
                <Label>Диагноз</Label>
                <Textarea value={visit.diagnosis || ""} onChange={(e) => update({ diagnosis: e.target.value })} rows={3} />
              </div>
            </CardContent>
          </Card>

          <PatientHistoryPanel
            patientId={visit.patient_id}
            currentVisitId={visit.id}
            anamnesis={isProtocolRecord(visit.protocol_data) ? ((visit.protocol_data as any).anamnesis || "") : ""}
            onAnamnesis={(text) => {
              const base = isProtocolRecord(visit.protocol_data) ? { ...(visit.protocol_data as any) } : {};
              base.anamnesis = text;
              update({ protocol_data: base as Json });
            }}
            onImport={() => setImportOpen(true)}
            refreshToken={labsRefresh}
          />

          <Card>
            <CardHeader><CardTitle className="text-base">Содержание протокола</CardTitle></CardHeader>
            {/* Ручной ввод текста в жалобы/статус начинает приём после «Подготовки»; ИИ, шаблоны и импорт события ввода не дают */}
            <CardContent onKeyDown={handleFormatHotkey}
              onInputCapture={(e) => {
                typedByHand.current = isManualTextInput(e.nativeEvent);
                // сброс после всей обработки этого события ввода (микрозадача сработала бы раньше onChange поля)
                if (typedByHand.current) setTimeout(() => { typedByHand.current = false; }, 0);
              }}>
              <ProtocolForm
                type={visit.protocol_type}
                data={visit.protocol_data}
                onChange={(d) => {
                  if (typedByHand.current) {
                    const field = autoStartField(visit.protocol_data, d);
                    if (field) notifyClinicalInput(visit.id, field);
                  }
                  update({ protocol_data: d });
                }}
                birthDate={visit.patient?.birth_date}
                patientSex={visit.patient?.sex ?? null}
                patientId={visit.patient_id}
                patientName={visit.patient?.full_name}
                currentVisitId={visit.id}
                visitDate={visit.visit_date}
              />

            </CardContent>
          </Card>

          <div id="visit-labs-upload" className="scroll-mt-24">
          <PdfBatchUpload
            patientId={visit.patient_id}
            visitId={visit.id}
            onComplete={() => {
              const base = isProtocolRecord(visit.protocol_data) ? { ...(visit.protocol_data as any) } : {};
              // trigger refresh of recognized labs table via state bump
              setLabsRefresh((n) => n + 1);
              update({ protocol_data: base as Json });
            }}
          />
          </div>
          <VisitRecognizedLabs
            visitId={visit.id}
            refreshToken={labsRefresh}
            onRowsLoaded={(ids) => {
              if (!isProtocolRecord(visit.protocol_data)) return;
              const cur = ((visit.protocol_data as any).lab_result_ids || []) as string[];
              const same = cur.length === ids.length && cur.every((x, i) => x === ids[i]);
              if (same) return;
              const base = { ...(visit.protocol_data as any), lab_result_ids: ids };
              update({ protocol_data: base as Json });
            }}
          />


          <AssignmentsPanel
            value={isProtocolRecord(visit.protocol_data) ? normalizeAssignments((visit.protocol_data as any).assignments) : undefined}
            onChange={(next: AssignmentsData) => {
              const base = isProtocolRecord(visit.protocol_data) ? { ...(visit.protocol_data as any) } : {};
              base.assignments = next;
              update({ protocol_data: base as Json });
            }}
          />

          {(() => {
            const a = isProtocolRecord(visit.protocol_data)
              ? normalizeAssignments((visit.protocol_data as any).assignments)
              : null;
            if (!a || a.treatments.length === 0) return null;
            return (
              <div className="flex justify-end gap-2">
                {visit.protocol_type !== "physio_session" && physioFromAssignments(a.treatments) && (
                  <Button variant="outline" size="sm" onClick={() => handleCreatePhysio(a.treatments)}>
                    Создать протокол физиолечения
                  </Button>
                )}
                <WriteRxFromAssignments
                  treatments={a.treatments}
                  patientId={visit.patient_id}
                  patientName={visit.patient?.full_name}
                />
              </div>
            );
          })()}

          <AiReasoningField
            value={isProtocolRecord(visit.protocol_data) ? ((visit.protocol_data as any).ai_reasoning || "") : ""}
            onChange={(v) => {
              const base = isProtocolRecord(visit.protocol_data) ? { ...(visit.protocol_data as any) } : {};
              base.ai_reasoning = v;
              update({ protocol_data: base as Json });
            }}
          />
        </div>

        {/* Fullscreen preview dialog */}
        <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
          <DialogContent
            className="max-w-none w-screen h-screen p-0 gap-0 rounded-none border-0 sm:rounded-none overflow-hidden flex flex-col [&>button]:hidden"
          >
            <style>{`
              .preview-container {
                background: #e0e0e0;
                padding: 20px 0;
                overflow-y: auto;
                -webkit-overflow-scrolling: touch;
                min-height: 0;
              }
              .preview-wrapper {
                transform: scale(0.85);
                transform-origin: top center;
                width: 117.65%;
                margin-left: -8.82%;
              }
              @media (max-width: 1280px) {
                .preview-wrapper { transform: scale(0.75); width: 133.33%; margin-left: -16.66%; }
              }
              @media (max-width: 1024px) {
                .preview-wrapper { transform: scale(0.55); width: 181.82%; margin-left: -40.91%; }
              }
              .preview-container .print-page {
                margin: 0 auto 20px auto;
                box-shadow: 0 2px 8px rgba(0,0,0,0.3);
              }
              @media print {
                body > *:not(.modal-print-root) { display: none !important; }
                .modal-print-root { position: absolute; inset: 0; box-shadow: none !important; }
                .modal-print-root .preview-toolbar { display: none !important; }
                .modal-print-root .preview-container { overflow: visible !important; height: auto !important; padding: 0 !important; background: #fff !important; }
                .modal-print-root .preview-wrapper { transform: none !important; width: auto !important; margin: 0 !important; }
                .modal-print-root .preview-container .print-page { box-shadow: none !important; margin: 0 !important; }
              }
            `}</style>
            <div className="modal-print-root flex flex-col h-full min-h-0 bg-muted/30">
              <div className="preview-toolbar flex items-center justify-between border-b bg-background px-4 h-12 shrink-0">
                <div className="text-sm font-medium">Предпросмотр протокола</div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={(ev) => {
                      const printBtn = ev.currentTarget;
                      const src = document.getElementById("protocol-print-content");
                      if (!src) return;
                      // Печать через скрытый iframe на этой же странице: без всплывающего окна,
                      // которое браузеры блокируют (about:blank#blocked) или закрывают раньше печати.
                      document.getElementById("protocol-print-frame")?.remove();
                      const frame = document.createElement("iframe");
                      frame.id = "protocol-print-frame";
                      frame.setAttribute("aria-hidden", "true");
                      frame.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
                      document.body.appendChild(frame);
                      const w = frame.contentWindow;
                      const d = frame.contentDocument;
                      if (!w || !d) {
                        frame.remove();
                        toast({ title: "Не удалось открыть печать", description: "Используйте «PDF».", variant: "destructive" });
                        return;
                      }
                      const headCss = `
                        html,body{margin:0!important;padding:0!important;background:#fff}
                        @page { size: A4; margin: 15mm 15mm 18mm 15mm; }
                        @media print {
                          html,body{margin:0!important;padding:0!important;background:#fff!important}
                          .print-page{padding:0!important;margin:0!important;width:100%!important;max-width:100%!important;min-height:0!important;box-shadow:none!important;box-sizing:border-box!important}
                        }
                      `;
                      d.open();
                      d.write(`<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8"><title>Протокол — Тарусин Д.И.</title><base href="${window.location.origin}/"><style>${headCss}</style></head><body>${src.innerHTML}</body></html>`);
                      d.close();
                      (async () => {
                        try {
                          const imgs = Array.from(d.images || []);
                          await Promise.all(imgs.map((img) => {
                            if (img.complete && img.naturalWidth > 0) return Promise.resolve();
                            return new Promise<void>((resolve) => {
                              img.addEventListener("load", () => resolve(), { once: true });
                              img.addEventListener("error", () => resolve(), { once: true });
                              setTimeout(resolve, 5000);
                            });
                          }));
                          if ((d as any).fonts?.ready) {
                            try { await (d as any).fonts.ready; } catch {}
                          }
                          await new Promise((r) => setTimeout(r, 100));
                          w.focus();
                          w.print();
                        } catch (e: any) {
                          toast({ title: "Не удалось открыть печать", description: e?.message || "Используйте «PDF».", variant: "destructive" });
                        } finally {
                          // Возвращаем фокус из iframe на кнопку, иначе Esc не закрывает предпросмотр.
                          try { window.focus(); if (printBtn.isConnected) printBtn.focus({ preventScroll: true }); } catch { /* noop */ }
                          // Удаляем iframe позже: диалог печати в Chromium не блокирует выполнение.
                          setTimeout(() => frame.remove(), 60000);
                        }
                      })();
                    }}
                  >
                    <Printer className="h-4 w-4 mr-1" /> Печать
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const src = document.getElementById("protocol-print-content") as HTMLElement | null;
                      if (!src) return;
                      try {
                        const name = (visit as any)?.patient?.full_name?.replace(/\s+/g, "_") || "protocol";
                        const date = (visit as any)?.visit_date ? String((visit as any).visit_date).slice(0, 10) : "";
                        await exportNodeToPdf(src, `${name}_${date}.pdf`);
                      } catch (e: any) {
                        toast({ title: "Не удалось создать PDF", description: e?.message || String(e), variant: "destructive" });
                      }
                    }}
                  >
                    <FileDown className="h-4 w-4 mr-1" /> PDF
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setPreviewOpen(false)}>
                    <X className="h-4 w-4 mr-1" /> Закрыть
                  </Button>
                </div>
              </div>
              {previewLabsError && (
                <LoadError
                  className="mx-4 mb-2"
                  what="Анализы для предпросмотра"
                  error={previewLabsError}
                  onRetry={() => setPreviewLabsTick((t) => t + 1)}
                />
              )}
              <div className="preview-container flex-1 min-h-0">
                <div id="protocol-print-content" className="preview-wrapper">
                  <ProtocolPrintLayout visit={{ ...(visit as any), recognizedLabs: previewLabs.labs, previousLabs: previewLabs.previous } as any} />
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  );
}
