import { useEffect, useMemo, useState, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ArrowLeft, Loader2, Search, Sparkles, Calculator, X, Info, CheckCircle2, Circle, Save, FileText, History, Trash2, User } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { PatientSelect } from "@/components/prescriptions/PatientSelect";
import { pushRxBatch, type ParsedRxItem } from "@/lib/protocolBridge";
import { format, parseISO } from "date-fns";
import { ru } from "date-fns/locale";
import { reportLoadError } from "@/lib/reportLoadError";

const POTENCY_OPTIONS = ["6C", "12C", "30C", "200C", "1M", "10M", "50M", "CM", "LM1", "LM2", "LM3", "LM6"];
const DEFAULT_PRESCRIBE = { prescribe: false, potency: "30C", frequency: "1 раз в день", duration: "14 дней", quantity: 10 };

interface Patient { id: string; full_name: string; birth_date: string }
interface PrescribeRow { prescribe: boolean; potency: string; frequency: string; duration: string; quantity: number }
interface HistoryRow {
  id: string;
  title: string | null;
  complaint: string;
  patient_id: string | null;
  patient_name?: string | null;
  created_at: string;
  selected_remedies: any[];
}

interface Candidate {
  rubric_id: string;
  name: string;
  name_ru: string | null;
  chapter_id: string | null;
  similarity: number;
  matched_statements: string[];
  reason?: string;
  selected: boolean;
}
interface Remedy { id: string; name_latin: string; name_ru: string | null; abbrev: string | null }
interface Link { rubric_id: string; remedy_id: string; grade: number }

export default function AdminRepertoryByComplaint() {
  const { user, isAdmin, loading } = useAuth();
  const navigate = useNavigate();

  const [complaint, setComplaint] = useState("");
  const [statements, setStatements] = useState<string[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [selecting, setSelecting] = useState(false);

  const [remedies, setRemedies] = useState<Remedy[]>([]);
  const [links, setLinks] = useState<Link[]>([]);
  const [computed, setComputed] = useState(false);
  const [computing, setComputing] = useState(false);
  const [mmSections, setMmSections] = useState<Record<string, { heading: string; body: string; body_ru: string | null; source_url: string | null }[]>>({});

  // Auto-pipeline progress: extract → select → compute
  type Stage = "idle" | "extract" | "select" | "compute" | "done" | "error";
  const [stage, setStage] = useState<Stage>("idle");
  const [stageMessage, setStageMessage] = useState<string>("");
  const stageProgress: Record<Stage, number> = {
    idle: 0, extract: 25, select: 60, compute: 90, done: 100, error: 0,
  };
  const pipelineRunning = stage === "extract" || stage === "select" || stage === "compute";

  // Prescribe section
  const [patient, setPatient] = useState<Patient | null>(null);
  const [prescribeMap, setPrescribeMap] = useState<Record<string, PrescribeRow>>({});
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [repTitle, setRepTitle] = useState("");

  // History
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyFilterPatient, setHistoryFilterPatient] = useState<Patient | null>(null);



  useEffect(() => {
    if (!loading && (!user || !isAdmin)) navigate("/auth", { state: { from: "/admin/repertory/by-complaint" } });
  }, [user, isAdmin, loading, navigate]);

  const remedyById = useMemo(() => {
    const m = new Map<string, Remedy>();
    remedies.forEach((r) => m.set(r.id, r));
    return m;
  }, [remedies]);

  const selectedIds = useMemo(() => new Set(candidates.filter((c) => c.selected).map((c) => c.rubric_id)), [candidates]);

  const ranking = useMemo(() => {
    if (!computed || selectedIds.size === 0) return [];
    const stats = new Map<string, { sum: number; count: number; perRubric: Map<string, number> }>();
    links.forEach((l) => {
      if (!selectedIds.has(l.rubric_id)) return;
      const s = stats.get(l.remedy_id) || { sum: 0, count: 0, perRubric: new Map() };
      s.sum += l.grade;
      s.count += 1;
      s.perRubric.set(l.rubric_id, l.grade);
      stats.set(l.remedy_id, s);
    });
    return Array.from(stats.entries())
      .map(([rid, s]) => ({ remedy: remedyById.get(rid)!, ...s }))
      .filter((x) => x.remedy)
      .sort((a, b) => b.count - a.count || b.sum - a.sum)
      .slice(0, 10);
  }, [computed, selectedIds, links, remedyById]);

  // Initialise prescribe rows when ranking changes
  useEffect(() => {
    setPrescribeMap((prev) => {
      const next: Record<string, PrescribeRow> = {};
      ranking.forEach((r, i) => {
        next[r.remedy.id] = prev[r.remedy.id] ?? { ...DEFAULT_PRESCRIBE, prescribe: i === 0 };
      });
      return next;
    });
    setSavedId(null);
  }, [ranking]);

  const updatePrescribe = (rid: string, patch: Partial<PrescribeRow>) => {
    setPrescribeMap((p) => ({ ...p, [rid]: { ...(p[rid] ?? DEFAULT_PRESCRIBE), ...patch } }));
  };

  const selectedToPrescribe = useMemo(
    () => ranking.filter((r) => prescribeMap[r.remedy.id]?.prescribe),
    [ranking, prescribeMap],
  );

  const buildSelectedRemediesPayload = () =>
    ranking.map((r) => {
      const p = prescribeMap[r.remedy.id] ?? DEFAULT_PRESCRIBE;
      return {
        remedy_id: r.remedy.id,
        name_latin: r.remedy.name_latin,
        name_ru: r.remedy.name_ru,
        prescribe: !!p.prescribe,
        potency: p.potency,
        frequency: p.frequency,
        duration: p.duration,
        quantity: p.quantity,
        count: r.count,
        sum: r.sum,
      };
    });

  async function saveRepertorization(silent = false) {
    if (!user) return null;
    if (ranking.length === 0) {
      if (!silent) toast({ title: "Нечего сохранять", description: "Сначала запустите ранжирование", variant: "destructive" });
      return null;
    }
    setSaving(true);
    try {
      const payload = {
        user_id: user.id,
        patient_id: patient?.id ?? null,
        title: repTitle.trim() || null,
        complaint,
        statements,
        selected_rubrics: candidates
          .filter((c) => c.selected)
          .map((c) => ({ rubric_id: c.rubric_id, name: c.name, name_ru: c.name_ru, reason: c.reason ?? null })),
        ranking: ranking.map((r) => ({
          remedy_id: r.remedy.id,
          name_latin: r.remedy.name_latin,
          name_ru: r.remedy.name_ru,
          count: r.count,
          sum: r.sum,
        })),
        selected_remedies: buildSelectedRemediesPayload(),
      };
      let id = savedId;
      if (id) {
        const { error } = await supabase.from("complaint_repertorizations").update(payload).eq("id", id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from("complaint_repertorizations")
          .insert(payload)
          .select("id")
          .single();
        if (error) throw error;
        id = data.id;
        setSavedId(id);
      }
      if (!silent) toast({ title: "Подбор сохранён", description: patient ? `Привязан к ${patient.full_name}` : "Сохранён как черновик" });
      loadHistory();
      return id;
    } catch (e: any) {
      toast({ title: "Не удалось сохранить", description: e?.message || String(e), variant: "destructive" });
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function sendToPrescription() {
    if (selectedToPrescribe.length === 0) {
      toast({ title: "Выберите препараты", description: 'Поставьте галочку «Выписать» хотя бы у одного', variant: "destructive" });
      return;
    }
    // Auto-save first
    await saveRepertorization(true);
    const items: ParsedRxItem[] = selectedToPrescribe.map((r) => {
      const p = prescribeMap[r.remedy.id]!;
      const ruPart = r.remedy.name_ru ? ` (${r.remedy.name_ru})` : "";
      return {
        medication_ru_name: r.remedy.name_ru,
        medication_latin_name: `${r.remedy.name_latin} ${p.potency}${ruPart}`,
        dosage_form: "крупка",
        dose: p.potency,
        quantity: p.quantity,
        frequency: p.frequency,
        duration: p.duration,
      };
    });
    pushRxBatch(items, patient?.id);
    toast({ title: "Отправлено в рецепт", description: `${items.length} препарат(ов). Откройте «Рецепты».` });
    const url = patient?.id ? `/admin/prescriptions?patientId=${patient.id}` : `/admin/prescriptions`;
    window.open(url, "_blank", "noopener");
  }

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      let q = supabase
        .from("complaint_repertorizations")
        .select("id, title, complaint, patient_id, created_at, selected_remedies, patients(full_name)")
        .order("created_at", { ascending: false })
        .limit(20);
      if (historyFilterPatient) q = q.eq("patient_id", historyFilterPatient.id);
      const { data, error } = await q;
      if (error) throw error;
      setHistory(
        (data || []).map((r: any) => ({
          id: r.id,
          title: r.title,
          complaint: r.complaint,
          patient_id: r.patient_id,
          patient_name: r.patients?.full_name ?? null,
          created_at: r.created_at,
          selected_remedies: Array.isArray(r.selected_remedies) ? r.selected_remedies : [],
        })),
      );
    } catch (e: any) {
      console.error("[history]", e);
    } finally {
      setHistoryLoading(false);
    }
  }, [historyFilterPatient]);

  useEffect(() => { if (user && isAdmin) loadHistory(); }, [user, isAdmin, loadHistory]);

  async function loadFromHistory(row: HistoryRow) {
    const { data, error } = await supabase
      .from("complaint_repertorizations")
      .select("*")
      .eq("id", row.id)
      .single();
    if (error) { toast({ title: "Не удалось загрузить", description: error.message, variant: "destructive" }); return; }
    setComplaint(data.complaint || "");
    setStatements(Array.isArray(data.statements) ? (data.statements as any) : []);
    const rubrics = Array.isArray(data.selected_rubrics) ? (data.selected_rubrics as any[]) : [];
    setCandidates(rubrics.map((r) => ({
      rubric_id: r.rubric_id,
      name: r.name,
      name_ru: r.name_ru,
      chapter_id: null,
      similarity: 1,
      matched_statements: [],
      reason: r.reason ?? undefined,
      selected: true,
    })));
    setRepTitle(data.title || "");
    setSavedId(data.id);
    if (data.patient_id) {
      const { data: p, error: loadErr1 } = await supabase
        .from("patients")
        .select("id, full_name, birth_date")
        .eq("id", data.patient_id)
        .maybeSingle();
      if (loadErr1) reportLoadError("patients", loadErr1);
      if (p) setPatient(p as Patient);
    } else {
      setPatient(null);
    }
    // Recompute ranking from stored selected rubrics
    if (rubrics.length > 0) {
      await runCompute(rubrics.map((r) => r.rubric_id));
    }
    // Restore selected_remedies prescribe flags
    const sel = Array.isArray(data.selected_remedies) ? (data.selected_remedies as any[]) : [];
    const map: Record<string, PrescribeRow> = {};
    sel.forEach((s) => {
      map[s.remedy_id] = {
        prescribe: !!s.prescribe,
        potency: s.potency || "30C",
        frequency: s.frequency || "1 раз в день",
        duration: s.duration || "14 дней",
        quantity: s.quantity || 10,
      };
    });
    setPrescribeMap((prev) => ({ ...prev, ...map }));
    toast({ title: "Подбор загружен" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function deleteHistory(id: string) {
    if (!confirm("Удалить этот подбор?")) return;
    const { error } = await supabase.from("complaint_repertorizations").delete().eq("id", id);
    if (error) { toast({ title: "Не удалось удалить", description: error.message, variant: "destructive" }); return; }
    toast({ title: "Удалено" });
    loadHistory();
  }


  async function runExtract(): Promise<{ stmts: string[]; cands: Omit<Candidate, "selected">[] } | null> {
    if (!complaint.trim()) return null;
    setExtracting(true);
    setComputed(false);
    setStatements([]);
    setCandidates([]);
    try {
      const { data, error } = await supabase.functions.invoke("repertorize-from-complaint", {
        body: { mode: "extract", complaint },
      });
      if (error) throw error;
      const stmts: string[] = data.statements || [];
      const cands: Omit<Candidate, "selected">[] = data.candidates || [];
      setStatements(stmts);
      setCandidates(cands.map((c) => ({ ...c, selected: true })));
      return { stmts, cands };
    } catch (e: any) {
      toast({ title: "Ошибка извлечения", description: e?.message || String(e), variant: "destructive" });
      return null;
    } finally {
      setExtracting(false);
    }
  }

  async function runAiSelect(initialCandidates?: Omit<Candidate, "selected">[]): Promise<string[] | null> {
    const source = initialCandidates ?? candidates;
    if (source.length === 0) return null;
    setSelecting(true);
    try {
      const { data, error } = await supabase.functions.invoke("repertorize-from-complaint", {
        body: {
          mode: "select",
          complaint,
          candidates: source.map((c) => ({ rubric_id: c.rubric_id, name: c.name, name_ru: c.name_ru })),
        },
      });
      if (error) throw error;
      const picks: { rubric_id: string; reason: string }[] = data.selected || [];
      const picked = new Map(picks.map((p) => [p.rubric_id, p.reason]));
      setCandidates((prev) =>
        prev.map((c) => ({ ...c, selected: picked.has(c.rubric_id), reason: picked.get(c.rubric_id) || c.reason })),
      );
      return picks.map((p) => p.rubric_id);
    } catch (e: any) {
      toast({ title: "Ошибка выбора", description: e?.message || String(e), variant: "destructive" });
      return null;
    } finally {
      setSelecting(false);
    }
  }

  async function runCompute(ids?: string[]): Promise<boolean> {
    const useIds = ids && ids.length > 0 ? ids : Array.from(selectedIds);
    if (useIds.length === 0) return false;
    setComputing(true);
    try {
      const [linksRes, remediesRes] = await Promise.all([
        supabase.from("repertory_rubric_remedies").select("rubric_id,remedy_id,grade").in("rubric_id", useIds),
        supabase.from("repertory_remedies").select("id,name_latin,name_ru,abbrev"),
      ]);
      if (linksRes.error) throw linksRes.error;
      if (remediesRes.error) throw remediesRes.error;
      setLinks((linksRes.data as any) || []);
      setRemedies((remediesRes.data as any) || []);
      setComputed(true);
      return true;
    } catch (e: any) {
      toast({ title: "Ошибка подсчёта", description: e?.message || String(e), variant: "destructive" });
      return false;
    } finally {
      setComputing(false);
    }
  }

  // Single-click full pipeline: extract → AI select → compute ranking
  async function runFullPipeline() {
    if (!complaint.trim()) return;
    setStage("extract");
    setStageMessage("Разбираем жалобы и ищем рубрики по смыслу…");
    const ex = await runExtract();
    if (!ex) { setStage("error"); setStageMessage("Не удалось извлечь утверждения"); return; }
    if (ex.cands.length === 0) {
      setStage("error");
      setStageMessage("Поиск рубрик не дал результатов. Проверьте, что эмбеддинги рубрик загружены.");
      return;
    }
    setStage("select");
    setStageMessage(`Найдено ${ex.cands.length} кандидатов из ${ex.stmts.length} утверждений. ИИ выбирает клинически уместные…`);
    const picked = await runAiSelect(ex.cands);
    if (!picked || picked.length === 0) {
      setStage("error");
      setStageMessage("ИИ не выбрал ни одной рубрики");
      return;
    }
    setStage("compute");
    setStageMessage(`ИИ выбрал ${picked.length} рубрик. Считаем ранжирование средств…`);
    const ok = await runCompute(picked);
    if (!ok) { setStage("error"); setStageMessage("Ошибка подсчёта ранжирования"); return; }
    setStage("done");
    setStageMessage(`Готово: ${picked.length} рубрик, ${ex.stmts.length} утверждений`);
    toast({ title: "Подбор завершён", description: `${picked.length} рубрик · ${ex.stmts.length} утверждений` });
  }

  // Load Materia Medica Relationship sections for top-5 remedies (translate EN→RU on demand)
  useEffect(() => {
    if (!computed) { setMmSections({}); return; }
    const top5 = ranking.slice(0, 5).map((r) => r.remedy.id);
    if (top5.length === 0) { setMmSections({}); return; }
    let cancelled = false;
    (async () => {
      const fetchRows = async () => {
        const { data, error: loadErr2 } = await supabase
          .from("materia_medica_sections")
          .select("remedy_id, heading, body, body_ru, source_url")
          .in("remedy_id", top5)
          .eq("source", "boericke");
        if (loadErr2) reportLoadError("materia_medica_sections", loadErr2);
        const grouped: Record<string, { heading: string; body: string; body_ru: string | null; source_url: string | null }[]> = {};
        (data || []).forEach((row: any) => {
          (grouped[row.remedy_id] ||= []).push({ heading: row.heading, body: row.body, body_ru: row.body_ru, source_url: row.source_url });
        });
        return { data: data || [], grouped };
      };
      const first = await fetchRows();
      if (cancelled) return;
      setMmSections(first.grouped);
      const needsTranslation = first.data.some((r: any) => !r.body_ru);
      if (needsTranslation) {
        try {
          const { error: loadErr3 } = await supabase.functions.invoke("translate-mm-sections", { body: { remedy_ids: top5 } });
          if (loadErr3) reportLoadError("translate-mm-sections", loadErr3, { write: true });
          if (cancelled) return;
          const second = await fetchRows();
          if (!cancelled) setMmSections(second.grouped);
        } catch (e) {
          console.error("[mm-translate]", e);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [computed, ranking]);



  function removeStatement(s: string) {
    setStatements((prev) => prev.filter((x) => x !== s));
    setCandidates((prev) => prev.map((c) => ({ ...c, matched_statements: c.matched_statements.filter((x) => x !== s) })));
  }
  function toggleCandidate(id: string) {
    setCandidates((prev) => prev.map((c) => (c.rubric_id === id ? { ...c, selected: !c.selected } : c)));
    setComputed(false);
  }
  function removeCandidate(id: string) {
    setCandidates((prev) => prev.filter((c) => c.rubric_id !== id));
  }

  if (loading || !user) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;
  }

  return (
    <TooltipProvider>
      <div className="min-h-screen bg-background">
        <div className="container mx-auto px-4 py-8 max-w-[1400px]">
          <Link to="/admin/repertory" className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground mb-4 transition-colors">
            <ArrowLeft className="w-4 h-4" />Назад к реперторию
          </Link>

          <h1 className="text-3xl font-bold mb-1 flex items-center gap-2">
            <Sparkles className="w-7 h-7 text-primary" /> Поиск по жалобам
          </h1>
          <p className="text-muted-foreground mb-6">
            Свободный текст → разбор на симптомы → семантический поиск рубрик → AI-выбор клинически уместных → ранжирование средств.
          </p>

          <Card className="mb-4">
            <CardHeader className="pb-3"><CardTitle className="text-base">1. Жалобы пациента</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <Textarea
                value={complaint}
                onChange={(e) => setComplaint(e.target.value)}
                placeholder="Опишите жалобы пациента свободным текстом — локализация, характер, модальности (что улучшает/ухудшает), время суток, психические особенности…"
                rows={6}
                maxLength={8000}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={runFullPipeline} disabled={pipelineRunning || !complaint.trim()} className="gap-2">
                  {pipelineRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  Подобрать препараты
                </Button>
                <Button variant="outline" onClick={() => runExtract()} disabled={extracting || !complaint.trim()} className="gap-2">
                  {extracting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  Только найти кандидатов
                </Button>
                <span className="text-xs text-muted-foreground">{complaint.length} / 8000</span>
              </div>

              {stage !== "idle" && (
                <div className="space-y-2 pt-2">
                  <Progress value={stageProgress[stage]} className={stage === "error" ? "[&>div]:bg-destructive" : ""} />
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    {[
                      { key: "extract", label: "Поиск рубрик" },
                      { key: "select", label: "ИИ-отбор" },
                      { key: "compute", label: "Ранжирование" },
                    ].map((s) => {
                      const order = ["extract", "select", "compute", "done"];
                      const idx = order.indexOf(s.key);
                      const curIdx = order.indexOf(stage);
                      const isDone = stage === "done" || curIdx > idx;
                      const isCurrent = stage === s.key;
                      return (
                        <div key={s.key} className="flex items-center gap-1.5">
                          {isCurrent ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                          ) : isDone ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
                          ) : (
                            <Circle className="w-3.5 h-3.5 text-muted-foreground" />
                          )}
                          <span className={isCurrent ? "font-medium" : isDone ? "" : "text-muted-foreground"}>{s.label}</span>
                        </div>
                      );
                    })}
                  </div>
                  {stageMessage && (
                    <p className={`text-xs ${stage === "error" ? "text-destructive" : "text-muted-foreground"}`}>
                      {stageMessage}
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {statements.length > 0 && (
            <Card className="mb-4">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">2. Извлечённые утверждения ({statements.length})</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {statements.map((s) => (
                    <Badge key={s} variant="secondary" className="gap-1 cursor-pointer" onClick={() => removeStatement(s)}>
                      {s}<X className="w-3 h-3" />
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {candidates.length > 0 && (
            <Card className="mb-4">
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center justify-between flex-wrap gap-2">
                  <span>3. Рубрики-кандидаты ({candidates.length}, отмечено {selectedIds.size})</span>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => runAiSelect()} disabled={selecting} className="gap-2">
                      {selecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                      ИИ-подсказка выбора
                    </Button>
                    <Button size="sm" onClick={() => runCompute()} disabled={computing || selectedIds.size === 0} className="gap-2">
                      {computing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Calculator className="w-4 h-4" />}
                      Посчитать ранжирование
                    </Button>
                  </div>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ScrollArea className="max-h-[480px] pr-3">
                  <div className="space-y-1">
                    {candidates.map((c) => (
                      <div key={c.rubric_id} className="flex items-start gap-2 px-2 py-2 rounded hover:bg-muted/50 group">
                        <Checkbox checked={c.selected} onCheckedChange={() => toggleCandidate(c.rubric_id)} className="mt-1" />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium">{c.name_ru || c.name}</div>
                          {c.reason && <div className="text-xs text-muted-foreground mt-0.5 italic">↳ {c.reason}</div>}
                          <div className="flex flex-wrap gap-1 mt-1">
                            <Badge variant="outline" className="text-[10px] font-mono">sim {(c.similarity * 100).toFixed(0)}%</Badge>
                            {c.matched_statements.slice(0, 3).map((s, i) => (
                              <Badge key={i} variant="secondary" className="text-[10px] font-normal">{s}</Badge>
                            ))}
                            {c.matched_statements.length > 3 && (
                              <Badge variant="secondary" className="text-[10px]">+{c.matched_statements.length - 3}</Badge>
                            )}
                          </div>
                        </div>
                        <Button size="sm" variant="ghost" onClick={() => removeCandidate(c.rubric_id)} className="opacity-0 group-hover:opacity-100">
                          <X className="w-3 h-3" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          )}

          {computed && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">4. Топ-10 средств</CardTitle>
                <p className="text-xs text-muted-foreground">Сортировка: совпадения рубрик ↓, затем сумма грейдов ↓</p>
              </CardHeader>
              <CardContent>
                {ranking.length === 0 ? (
                  <div className="text-center text-muted-foreground py-8 text-sm">Для выбранных рубрик нет связанных средств в реперторие.</div>
                ) : (
                  <div className="space-y-1">
                    {ranking.map((row, i) => (
                      <div key={row.remedy.id} className="flex items-center gap-3 px-2 py-2 rounded-md hover:bg-muted/50">
                        <div className="text-xs text-muted-foreground w-6 text-right">{i + 1}.</div>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm truncate">{row.remedy.name_latin}</div>
                          {row.remedy.name_ru && <div className="text-xs text-muted-foreground truncate">{row.remedy.name_ru}</div>}
                        </div>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <div className="flex items-center gap-2 cursor-help">
                              <Badge variant="secondary" className="font-mono text-xs">{row.count}/{selectedIds.size}</Badge>
                              <Badge className="font-mono text-xs">Σ {row.sum}</Badge>
                            </div>
                          </TooltipTrigger>
                          <TooltipContent side="left" className="max-w-xs">
                            <div className="space-y-1">
                              {Array.from(row.perRubric.entries()).map(([rid, g]) => {
                                const c = candidates.find((x) => x.rubric_id === rid);
                                return (
                                  <div key={rid} className="flex items-center justify-between gap-3 text-xs">
                                    <span className="truncate">{c?.name_ru || c?.name || "—"}</span>
                                    <span className="font-mono font-semibold">grade {g}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-6 pt-4 border-t">
                  <div className="flex items-center gap-2 text-sm font-medium mb-3">
                    <Info className="w-4 h-4 text-muted-foreground" />Сочетания и сравнения (Materia Medica Бёрике) — топ-5
                  </div>
                  {(() => {
                    const top5 = ranking.slice(0, 5);
                    const anyData = top5.some((r) => (mmSections[r.remedy.id] || []).length > 0);
                    if (!anyData) {
                      return (
                        <div className="text-xs text-muted-foreground bg-muted/40 rounded p-3">
                          Для топ-5 средств не найдено разделов Materia Medica. Запустите импорт Бёрике на странице{" "}
                          <Link to="/admin/repertory" className="underline">репертория</Link>.
                        </div>
                      );
                    }
                    return (
                      <div className="space-y-3">
                        {top5.map((row) => {
                          const sections = mmSections[row.remedy.id] || [];
                          if (sections.length === 0) return null;
                          return (
                            <div key={row.remedy.id} className="rounded-md border bg-muted/30 p-3">
                              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                                <div className="font-medium text-sm">
                                  {row.remedy.name_latin}
                                  {row.remedy.name_ru && <span className="text-muted-foreground font-normal"> · {row.remedy.name_ru}</span>}
                                </div>
                                {sections[0]?.source_url && (
                                  <a href={sections[0].source_url} target="_blank" rel="noreferrer" className="text-[11px] text-muted-foreground hover:text-foreground underline">
                                    источник
                                  </a>
                                )}
                              </div>
                              {sections.map((s, i) => (
                                <div key={i} className="text-xs leading-relaxed">
                                  <span className="font-semibold text-foreground/80">{s.heading}. </span>
                                  <span className="text-foreground/90 whitespace-pre-wrap">
                                    {s.body_ru || s.body}
                                  </span>
                                  {!s.body_ru && (
                                    <span className="ml-1 text-[10px] text-muted-foreground italic">(перевод…)</span>
                                  )}
                                </div>
                              ))}

                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>

              </CardContent>
            </Card>
          )}

          {/* 5. Prescribe section */}
          {computed && ranking.length > 0 && (
            <Card className="mt-4">
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <FileText className="w-4 h-4 text-primary" /> 5. Назначение и сохранение
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  Отметьте препараты для выписки, задайте потенцию, кратность и длительность. Затем сохраните подбор и/или отправьте в именной рецепт.
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid md:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Пациент</Label>
                    <PatientSelect selectedPatient={patient} onSelect={setPatient} />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Название подбора (необязательно)</Label>
                    <Input value={repTitle} onChange={(e) => setRepTitle(e.target.value)} placeholder="напр. Зимний насморк, 30C" maxLength={200} />
                  </div>
                </div>

                <div className="border rounded-md overflow-hidden">
                  <div className="grid grid-cols-[28px_1fr_110px_180px_120px_70px] gap-2 px-3 py-2 bg-muted/40 text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
                    <div>✓</div>
                    <div>Препарат</div>
                    <div>Потенция</div>
                    <div>Кратность</div>
                    <div>Длительность</div>
                    <div className="text-right">Кол-во</div>
                  </div>
                  <div className="divide-y">
                    {ranking.map((row) => {
                      const p = prescribeMap[row.remedy.id] ?? DEFAULT_PRESCRIBE;
                      return (
                        <div key={row.remedy.id} className="grid grid-cols-[28px_1fr_110px_180px_120px_70px] gap-2 px-3 py-2 items-center hover:bg-muted/30">
                          <Checkbox checked={p.prescribe} onCheckedChange={(v) => updatePrescribe(row.remedy.id, { prescribe: !!v })} />
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">{row.remedy.name_latin}</div>
                            {row.remedy.name_ru && <div className="text-xs text-muted-foreground truncate">{row.remedy.name_ru}</div>}
                          </div>
                          <Select value={p.potency} onValueChange={(v) => updatePrescribe(row.remedy.id, { potency: v })}>
                            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {POTENCY_OPTIONS.map((opt) => (
                                <SelectItem key={opt} value={opt} className="text-xs">{opt}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Input value={p.frequency} onChange={(e) => updatePrescribe(row.remedy.id, { frequency: e.target.value })} className="h-8 text-xs" placeholder="1 раз в день" />
                          <Input value={p.duration} onChange={(e) => updatePrescribe(row.remedy.id, { duration: e.target.value })} className="h-8 text-xs" placeholder="14 дней" />
                          <Input
                            type="number"
                            min={1}
                            value={p.quantity}
                            onChange={(e) => updatePrescribe(row.remedy.id, { quantity: parseInt(e.target.value) || 1 })}
                            className="h-8 text-xs text-right"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button onClick={() => saveRepertorization(false)} disabled={saving} variant="outline" className="gap-2">
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    {savedId ? "Обновить подбор" : "Сохранить подбор"}
                  </Button>
                  <Button onClick={sendToPrescription} disabled={selectedToPrescribe.length === 0} className="gap-2">
                    <FileText className="w-4 h-4" />
                    Отправить в рецепт ({selectedToPrescribe.length})
                  </Button>
                  {savedId && <Badge variant="secondary" className="ml-auto">Сохранён</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">
                  «Отправить в рецепт» откроет страницу <Link to="/admin/prescriptions" className="underline">Рецепты</Link> в новой вкладке и автозаполнит форму 107-1/у выбранными препаратами в столбик.
                </p>
              </CardContent>
            </Card>
          )}

          {/* History */}
          <Card className="mt-4">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center justify-between gap-2 flex-wrap">
                <span className="flex items-center gap-2"><History className="w-4 h-4 text-muted-foreground" /> История подборов</span>
                <div className="flex items-center gap-2">
                  {historyFilterPatient ? (
                    <Badge variant="secondary" className="gap-1">
                      <User className="w-3 h-3" /> {historyFilterPatient.full_name}
                      <button onClick={() => setHistoryFilterPatient(null)} className="ml-1 hover:text-destructive"><X className="w-3 h-3" /></button>
                    </Badge>
                  ) : (
                    <div className="w-64">
                      <PatientSelect selectedPatient={null} onSelect={(p) => setHistoryFilterPatient(p)} />
                    </div>
                  )}
                  <Button size="sm" variant="ghost" onClick={loadHistory} disabled={historyLoading}>
                    {historyLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : "Обновить"}
                  </Button>
                </div>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {history.length === 0 ? (
                <div className="text-sm text-muted-foreground text-center py-6">Пока нет сохранённых подборов</div>
              ) : (
                <div className="divide-y">
                  {history.map((h) => {
                    const prescribed = (h.selected_remedies || []).filter((s: any) => s.prescribe);
                    return (
                      <div key={h.id} className="py-2 flex items-start gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-medium">
                              {h.title || h.complaint.slice(0, 80) + (h.complaint.length > 80 ? "…" : "")}
                            </span>
                            {h.patient_name && <Badge variant="outline" className="text-[10px]"><User className="w-3 h-3 mr-1" />{h.patient_name}</Badge>}
                            <span className="text-xs text-muted-foreground">{format(parseISO(h.created_at), "d MMM yyyy, HH:mm", { locale: ru })}</span>
                          </div>
                          {prescribed.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {prescribed.slice(0, 6).map((s: any, i: number) => (
                                <Badge key={i} variant="secondary" className="text-[10px] font-normal">
                                  {s.name_latin} {s.potency}
                                </Badge>
                              ))}
                              {prescribed.length > 6 && <Badge variant="outline" className="text-[10px]">+{prescribed.length - 6}</Badge>}
                            </div>
                          )}
                        </div>
                        <Button size="sm" variant="ghost" onClick={() => loadFromHistory(h)}>Открыть</Button>
                        <Button size="sm" variant="ghost" onClick={() => deleteHistory(h.id)} className="text-destructive hover:text-destructive">
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

    </TooltipProvider>
  );
}
