import { useCallback, useEffect, useMemo, useState } from "react";
import type { ComponentType } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import {
  ArrowLeft,
  Loader2,
  Activity,
  AlertTriangle,
  Info,
  ShieldAlert,
  Pill,
  Sparkles,
  RefreshCw,
  Copy,
} from "lucide-react";
import {
  runAggregation,
  SEVERITY_LABEL,
  type Severity,
  type PathwaySummary,
} from "@/lib/metabolic/aggregator";
import { Checkbox } from "@/components/ui/checkbox";
import { fetchPathwayTexts, pickText, REGISTER_LABEL, fetchPathwaySeverityTexts, pickSeverityText, type PathwayText, type PathwaySeverityText, type Register } from "@/lib/metabolic/texts";
import { CODE_NODE_MAP } from "@/lib/metabolic/codeNodeMap";
import { buildCatalogIndex, resolveCode, type CatalogRow } from "@/lib/metabolic/resolveLabCodes";
import { computeAllAggregates, AGGREGATE_NODE_IDS } from "@/lib/metabolic/aggregateNodes";
import { computeIndices, computeMatrixIndicesV28 } from "@/lib/metabolic/metaIndices";
import { IndicesGauges } from "@/components/metabolic/IndicesGauges";
import IndicesInterpretation from "@/components/metabolic/IndicesInterpretation";
import { QuoteContextMenu } from "@/components/common/QuoteContextMenu";
import { Printer, Pencil, Beaker } from "lucide-react";
import { PathwaySceneSVG, type SceneJson } from "@/components/metabolic/PathwaySceneSVG";
import { PathwayTemplateSVG, hasPathwaySvgTemplate } from "@/components/metabolic/PathwayTemplateSVG";
import { getTemplate } from "@/lib/metabolic/pathwayTemplates";
import { templateToScene } from "@/lib/metabolic/templateToScene";
import { PathwayEditor } from "@/components/metabolic/PathwayEditor";
import { PathwayTilesGrid } from "@/components/metabolic/PathwayTilesGrid";
import { ProblemChainSVG } from "@/components/metabolic/ProblemChainSVG";
import { SteroidHubSVG } from "@/components/metabolic/schemes/SteroidHubSVG";
import { VitDSchemeSVG } from "@/components/metabolic/schemes/VitDSchemeSVG";
import { EndoDisruptorsSchemeSVG } from "@/components/metabolic/schemes/EndoDisruptorsSchemeSVG";
import {
  PATHWAY_CARD_SCHEMES,
  type PathwaySchemeProps,
} from "@/components/metabolic/pathwayCardsV28";
import { SeverityLegend } from "@/components/metabolic/SeverityLegend";
import { RxBlock, type RxRec } from "@/components/metabolic/RxBlock";
import { rebuildMapRecommendations } from "@/lib/metabolic/treatmentMatch";
import { buildAutoScene } from "@/lib/metabolic/autoLayout";
import { DynamicsPanel } from "@/components/metabolic/DynamicsPanel";
import { GuardianManager } from "@/components/metabolic/GuardianManager";
import { AuditPanel } from "@/components/metabolic/AuditPanel";
import { DataContextPanel } from "@/components/metabolic/DataContextPanel";
import { CompletenessInspector, buildCompletenessRows } from "@/components/metabolic/CompletenessInspector";
import { UnaccountedLabsList } from "@/components/metabolic/UnaccountedLabsList";
import { computeMappingStats } from "@/lib/metabolic/mappingStats";
import { normalizeSeverity, severityRank } from "@/lib/metabolic/severityColors";
import { severityFromRange } from "@/lib/metabolic/referenceResolver";
import { reportLoadError } from "@/lib/reportLoadError";


type Patient = { id: string; full_name: string; birth_date: string | null; history_number: string | null; share_simple_only?: boolean; sex?: "M" | "F" | null };
type Pathway = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  nodes: Array<{ id: string; label: string; x?: number; y?: number; kind?: string }>;
  edges: Array<{ from: string; to: string; label?: string }>;
  svg_scene: SceneJson | null;
  group?: string | null;
  group_order?: number | null;
  consequences?: Array<{ to_slug?: string; to_label?: string; weight?: number }>;
  sex?: "M" | "F" | null;
  rules?: Array<{ highlight_nodes?: string[] }>;
};
type Finding = {
  id: string;
  pathway_id: string | null;
  node_id: string | null;
  severity: "info" | "warn" | "critical" | string;
  label: string;
  detail: string | null;
  source_ref: any;
  created_at: string;
};
type Recommendation = RxRec & {
  catalog?: {
    name: string;
    subcategory: string | null;
    category: string | null;
    default_dose: number | null;
    dose_unit: string | null;
    default_route_label: string | null;
    default_frequency: string | null;
  } | null;
};
type VisitRow = { id: string; visit_date: string; protocol_type: string; diagnosis: string | null };

const SEVERITY_META: Record<string, { label: string; icon: any; cls: string }> = {
  critical: { label: "Критично", icon: ShieldAlert, cls: "bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300 border-red-300" },
  warn: { label: "Внимание", icon: AlertTriangle, cls: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border-amber-300" },
  info: { label: "Инфо", icon: Info, cls: "bg-blue-100 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300 border-blue-300" },
};

const STATUS_BADGE: Record<Severity, string> = {
  no_data: "bg-muted text-muted-foreground border-border",
  norm: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-300",
  mild: "bg-blue-100 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300 border-blue-300",
  moderate: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border-amber-300",
  severe: "bg-red-100 text-red-800 dark:bg-red-950/40 dark:text-red-300 border-red-300",
};

const CUSTOM_SCHEMES: Record<string, ComponentType<PathwaySchemeProps>> = {
  ...PATHWAY_CARD_SCHEMES,
  steroidogenesis: SteroidHubSVG,
  vit_d_bone: VitDSchemeSVG,
  endocrine_disruptors: EndoDisruptorsSchemeSVG,
};

type SchemeStatus = "norm" | "mild" | "moderate" | "severe" | "nodata";
const toSchemeStatus = (value: string | null | undefined): SchemeStatus => {
  const normalized = normalizeSeverity(value);
  return normalized === "no_data" ? "nodata" : normalized;
};

const GROUP_LABELS: Record<string, string> = {
  hormonal_axes: "Гормональные оси",
  metabolic_v28: "Метаболические пути v2.8",
  energy_substrates: "Энергетический обмен",
  amino_defense: "Аминокислотный обмен и детоксикация",
  micronutrients_methylation: "Микронутриенты и метилирование",
  inflammation_immune: "Воспаление и иммунный ответ",
  endocrine_reproductive: "Эндокринная и репродуктивная система",
  other: "Прочие системы",
};

function doctorStyleText(value: unknown): string {
  return String(value || "")
    .replace(/\bу вас\b/gi, "")
    .replace(/\bваш(?:е|и|а|у|ем|ей|им|их)?\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export default function AdminPatientMetabolicMap() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, isAdmin, loading } = useAuth();

  const [busy, setBusy] = useState(true);
  const [aggregating, setAggregating] = useState(false);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [pathways, setPathways] = useState<Pathway[]>([]);
  const [mapId, setMapId] = useState<string | null>(null);
  const [mapNotes, setMapNotes] = useState<string | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [recs, setRecs] = useState<Recommendation[]>([]);
  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [selectedVisit, setSelectedVisit] = useState<string>("all");
  const [summary, setSummary] = useState<PathwaySummary[]>([]);
  const [lastAggregatedAt, setLastAggregatedAt] = useState<string | null>(null);
  const [texts, setTexts] = useState<PathwayText[]>([]);
  const [severityTexts, setSeverityTexts] = useState<PathwaySeverityText[]>([]);
  const [labRows, setLabRows] = useState<Array<{ id: string; test_name: string | null; test_code: string | null; value: number | null; unit: string | null; reference_min: number | null; reference_max: number | null; test_date: string | null }>>([]);
  const [catalogRows, setCatalogRows] = useState<CatalogRow[]>([]);
  const [register, setRegister] = useState<Register>("simple");
  const [selectedSlugs, setSelectedSlugs] = useState<Set<string>>(new Set());
  const [editorPathway, setEditorPathway] = useState<Pathway | null>(null);
  const [schemas, setSchemas] = useState<Map<string, SceneJson>>(new Map());
  const [aiBusy, setAiBusy] = useState(false);
  const [aiElapsed, setAiElapsed] = useState(0);
  const [deidentified, setDeidentified] = useState(true);
  const [ai, setAi] = useState<any | null>(null);
  const [rxBusy, setRxBusy] = useState(false);
  const [globalCopied, setGlobalCopied] = useState(false);

  // Таймер прогресса ИИ-запроса
  useEffect(() => {
    if (!aiBusy) { setAiElapsed(0); return; }
    const t0 = Date.now();
    const id = setInterval(() => setAiElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [aiBusy]);

  useEffect(() => {
    if (!loading && (!user || !isAdmin)) navigate("/auth");
  }, [user, isAdmin, loading, navigate]);

  useEffect(() => { fetchPathwayTexts().then(setTexts); }, []);
  useEffect(() => { fetchPathwaySeverityTexts().then(setSeverityTexts); }, []);
  useEffect(() => {
    (async () => {
      const { data, error: loadErr1 } = await (supabase as any)
        .from("lab_tests_catalog")
        .select("short_name, name, synonyms")
        .eq("is_active", true);
      if (loadErr1) reportLoadError("lab_tests_catalog", loadErr1);
      setCatalogRows((data as CatalogRow[]) || []);
    })();
  }, []);

  useEffect(() => {
    // Auto-select affected pathways for print
    const affected = summary.filter((s) => s.status === "mild" || s.status === "moderate" || s.status === "severe").map((s) => s.slug);
    if (affected.length) setSelectedSlugs(new Set(affected));
  }, [summary]);

  const reload = useCallback(async () => {
    if (!id) return;
    setBusy(true);
    const [{ data: p, error: allErr1_1 }, { data: pw, error: allErr1_2 }, { data: m, error: allErr1_3 }, { data: vs, error: allErr1_4 }] = await Promise.all([
      supabase.from("patients").select("id, full_name, birth_date, history_number, share_simple_only, sex").eq("id", id).maybeSingle(),
      (supabase as any).from("pathways").select("id, slug, name, description, nodes, edges, svg_scene, group, group_order, consequences, sex, rules").eq("is_active", true).order("group_order").order("name"),
      (supabase as any)
        .from("metabolic_maps")
        .select("id, notes, source_visit_id, last_aggregated_at, aggregate_summary, meta")
        .eq("patient_id", id)
        .maybeSingle(),
      supabase
        .from("patient_visits")
        .select("id, visit_date, protocol_type, diagnosis")
        .eq("patient_id", id)
        .order("visit_date", { ascending: false }),
    ]);
    { const allErr1 = allErr1_1 || allErr1_2 || allErr1_3 || allErr1_4; if (allErr1) reportLoadError("patients", allErr1); }
    setPatient(p as any);
    // Фильтр путей по полу пациента: pathways.sex = пол ИЛИ sex IS NULL.
    // Пол не указан → показываем только общие пути; половые прячем.
    const patientSex = ((p as any)?.sex === "M" || (p as any)?.sex === "F") ? (p as any).sex : null;
    const allPw = ((pw as any[]) || []) as Pathway[];
    const visiblePw = patientSex
      ? allPw.filter((x) => !x.sex || x.sex === patientSex)
      : allPw.filter((x) => !x.sex);
    setPathways(visiblePw);
    setMapId(m?.id || null);
    setMapNotes(m?.notes || null);
    setVisits((vs as any) || []);
    setSelectedVisit((m as any)?.source_visit_id || "all");
    setLastAggregatedAt((m as any)?.last_aggregated_at || null);
    const savedSummary = ((m as any)?.aggregate_summary?.pathways as PathwaySummary[]) || [];
    setSummary(savedSummary);
    setAi(((m as any)?.meta?.ai) || null);

    // Персональные рабочие копии схем этого пациента (map_schemas).
    // Шаблоны в pathway_schemas остаются нетронутыми и общими для всех.
    if (m?.id) {
      const { data: sch, error: loadErr2 } = await (supabase as any)
        .from("map_schemas")
        .select("pathway_code, scene")
        .eq("map_id", m.id);
      if (loadErr2) reportLoadError("map_schemas", loadErr2);
      const map = new Map<string, SceneJson>();
      for (const row of (sch || []) as Array<{ pathway_code: string; scene: SceneJson }>) {
        if (row?.pathway_code && row?.scene) map.set(row.pathway_code, row.scene);
      }
      setSchemas(map);
    } else {
      setSchemas(new Map());
    }

    if (m?.id) {
      const [{ data: f, error: allErr2_1 }, { data: r, error: allErr2_2 }] = await Promise.all([
        (supabase as any)
          .from("map_findings")
          .select("id, pathway_id, node_id, severity, label, detail, source_ref, created_at")
          .eq("map_id", m.id)
          .order("created_at", { ascending: false }),
        (supabase as any)
          .from("map_recommendations")
          .select(
            "id, catalog_id, pathway_id, target_node_id, application_point, rationale, priority, evidence_level, age_warning, contra_warning, include_in_print, is_manual, finding_ids, catalog:treatment_catalog(name, subcategory, category, default_dose, dose_unit, default_route_label, default_frequency)",
          )
          .eq("map_id", m.id)
          .order("priority", { ascending: false })
          .order("evidence_level", { ascending: false }),
      ]);
      { const allErr2 = allErr2_1 || allErr2_2; if (allErr2) reportLoadError("map_findings", allErr2); }
      setFindings((f as any) || []);
      setRecs((r as any) || []);
    } else {
      setFindings([]);
      setRecs([]);
    }

    // Лабораторные значения пациента — для подписи узлов SVG значениями (норма + отклонения).
    const { data: lr, error: loadErr3 } = await (supabase as any)
      .from("lab_results")
      .select("id, test_name, test_code, value, unit, reference_min, reference_max, test_date")
      .eq("patient_id", id)
      .order("test_date", { ascending: false, nullsFirst: false });
    if (loadErr3) reportLoadError("lab_results", loadErr3);
    setLabRows(((lr as any[]) || []).map((r) => ({ id: r.id, test_name: r.test_name, test_code: r.test_code, value: r.value, unit: r.unit, reference_min: r.reference_min, reference_max: r.reference_max, test_date: r.test_date })));
    setBusy(false);
  }, [id]);

  useEffect(() => { reload(); }, [reload]);

  const handleAggregate = async () => {
    if (!id) return;
    setAggregating(true);
    try {
      const result = await runAggregation({
        patientId: id,
        visitId: selectedVisit === "all" ? null : selectedVisit,
      });
      toast({
        title: "Пересчёт выполнен",
        description: `Отклонений: ${result.findings.length}. Путей проанализировано: ${result.summary.length}.`,
      });
      await reload();
    } catch (e: any) {
      toast({ title: "Ошибка агрегации", description: e?.message || String(e), variant: "destructive" });
    } finally {
      setAggregating(false);
    }
  };

  const handleAiBuild = async () => {
    if (!id) return;
    if (!mapId) {
      toast({ title: "Сначала пересчитайте отклонения", description: "ИИ работает поверх детерминированного слоя.", variant: "destructive" });
      return;
    }
    setAiBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("metabolic-map-build", {
        body: {
          patient_id: id,
          visit_id: selectedVisit === "all" ? null : selectedVisit,
          deidentified,
        },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);

      // Функция считает в фоне (длинный AI-вызов рвёт HTTP через прокси).
      // Опрашиваем статус в metabolic_maps.meta.ai_status до 5 минут.
      const runId = (data as any)?.run_id as string | undefined;
      toast({ title: "ИИ-интерпретация запущена", description: "Расчёт идёт в фоне, обычно 1–3 минуты." });

      const deadline = Date.now() + 5 * 60 * 1000;
      let status: any = null;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 4000));
        const { data: row, error: loadErr4 } = await (supabase as any)
          .from("metabolic_maps").select("meta").eq("id", mapId).maybeSingle();
        if (loadErr4) reportLoadError("metabolic_maps", loadErr4);
        const st = (row as any)?.meta?.ai_status;
        if (st && (!runId || st.run_id === runId) && st.state !== "running") { status = st; break; }
      }
      if (!status) throw new Error("Расчёт не завершился за 5 минут — попробуйте ещё раз.");
      if (status.state === "error") throw new Error(status.error || "Ошибка расчёта");

      toast({
        title: "ИИ-интерпретация готова",
        description: `Путей: ${status.pathways ?? 0} · подсветок: ${status.findings_inserted ?? 0}`,
      });
      await reload();
    } catch (e: any) {
      toast({ title: "Ошибка ИИ-интерпретации", description: e?.message || String(e), variant: "destructive" });
    } finally {
      setAiBusy(false);
    }
  };


  const handleRebuildRx = async () => {
    if (!id || !mapId) {
      toast({ title: "Сначала пересчитайте отклонения", description: "Точки приложения строятся поверх findings.", variant: "destructive" });
      return;
    }
    setRxBusy(true);
    try {
      const res = await rebuildMapRecommendations({ mapId, patientId: id });
      toast({
        title: "Точки приложения подобраны",
        description: `Строк из каталога: ${res.inserted}. Узлов без средства: ${res.affectedNodesWithoutMatch.length}.`,
      });
      await reload();
    } catch (e: any) {
      toast({ title: "Ошибка подбора", description: e?.message || String(e), variant: "destructive" });
    } finally {
      setRxBusy(false);
    }
  };

  const togglePrint = async (recId: string, v: boolean) => {
    setRecs((prev) => prev.map((r) => (r.id === recId ? { ...r, include_in_print: v } : r)));
    const { error } = await (supabase as any)
      .from("map_recommendations")
      .update({ include_in_print: v })
      .eq("id", recId);
    if (error) {
      toast({ title: "Не удалось сохранить", description: error.message, variant: "destructive" });
      await reload();
    }
  };

  // Открытие редактора персональной схемы: гарантируем наличие metabolic_maps
  // для этого пациента, чтобы map_schemas имел куда ссылаться.
  const openEditor = async (pw: Pathway) => {
    if (!id) return;
    if (!mapId) {
      const { data, error } = await (supabase as any)
        .from("metabolic_maps")
        .insert({ patient_id: id })
        .select("id")
        .single();
      if (error) {
        toast({ title: "Не удалось создать карту", description: error.message, variant: "destructive" });
        return;
      }
      setMapId(data.id);
    }
    setEditorPathway(pw);
  };

  const recsByPathway = useMemo(() => {
    const m = new Map<string, Recommendation[]>();
    for (const r of recs) {
      const k = r.pathway_id || "_";
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return m;
  }, [recs]);

  const findingsByPathway = useMemo(() => {
    const map = new Map<string, Finding[]>();
    for (const f of findings) {
      const key = f.pathway_id || "_unbound";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(f);
    }
    return map;
  }, [findings]);

  const summaryByPathway = useMemo(() => {
    const m = new Map<string, PathwaySummary>();
    for (const s of summary) m.set(s.pathway_id, s);
    return m;
  }, [summary]);

  // Индекс каталога и резолв кода на каждый ряд lab_results (используем как в агрегаторе,
  // если test_code = NULL). Только слой отображения — БД не меняем.
  const labCodesById = useMemo(() => {
    const catalog = buildCatalogIndex(catalogRows);
    const m = new Map<string, string>();
    for (const l of labRows) {
      const code = (l.test_code && String(l.test_code).trim())
        ? String(l.test_code).toUpperCase().trim()
        : resolveCode(l.test_name, catalog, l.unit);
      if (code) m.set(l.id, code);
    }
    return m;
  }, [labRows, catalogRows]);

  const mappingStats = useMemo(
    () => computeMappingStats(labRows, labCodesById),
    [labRows, labCodesById],
  );

  // «Визит» означает срез на дату визита: сохраняем все анализы, которые уже
  // были доступны к этой дате, и не подмешиваем более поздние результаты.
  const visibleLabRows = useMemo(() => {
    if (selectedVisit === "all") return labRows;
    const visitDate = visits.find((v) => v.id === selectedVisit)?.visit_date;
    if (!visitDate) return labRows;
    return labRows.filter((row) => !row.test_date || row.test_date <= visitDate);
  }, [labRows, selectedVisit, visits]);

  // Значения показателей для узлов SVG: код → (значение, ед.) + направление из findings.
  // Ключ верхнего уровня — slug пути, чтобы один код (например FERR) ложился на разные узлы
  // в разных путях согласно CODE_NODE_MAP.
  const nodeValuesByPathway = useMemo(() => {
    const out = new Map<string, Map<string, { text: string; sev?: Severity; contextOutOfRange?: boolean }>>();
    // 1) Нормальные и все измеренные значения из lab_results
    for (const [slug, codeMap] of Object.entries(CODE_NODE_MAP)) {
      const perNode = new Map<string, { text: string; sev?: Severity; contextOutOfRange?: boolean }>();
      const ruleNodeIds = new Set(
        (pathways.find((p) => p.slug === slug)?.rules || []).flatMap((rule) => rule.highlight_nodes || []),
      );
      for (const l of visibleLabRows) {
        const code = labCodesById.get(l.id);
        if (!code) continue;
        const nodeId = codeMap[code];
        if (!nodeId) continue;
        if (perNode.has(nodeId)) continue; // уже есть — берём самое свежее (labRows отсортирован по дате DESC)
        const v = l.value == null ? "" : String(l.value);
        const u = l.unit ? ` ${l.unit}` : "";
        const level = severityFromRange(
          Number(l.value),
          l.reference_min == null ? null : Number(l.reference_min),
          l.reference_max == null ? null : Number(l.reference_max),
        );
        const clinicalRuleApplies = ruleNodeIds.has(nodeId);
        perNode.set(nodeId, {
          text: `${v}${u}`.trim(),
          sev: clinicalRuleApplies && level !== "nodata" ? level : undefined,
          contextOutOfRange: !clinicalRuleApplies && level !== "norm" && level !== "nodata",
        });
      }
      if (perNode.size) out.set(slug, perNode);
    }
    // 1b) Агрегированные узлы (сумма из нескольких строк lab_results) — перекрывают одиночный резолв,
    // если данный узел присутствует в пути.
    const aggregates = computeAllAggregates(visibleLabRows as any);
    if (aggregates.size) {
      for (const pw of pathways) {
        const nodeIds = new Set<string>((pw.nodes || []).map((n: any) => n?.id).filter(Boolean));
        let perNode = out.get(pw.slug);
        for (const [aggNodeId, entry] of aggregates.entries()) {
          if (!nodeIds.has(aggNodeId)) continue;
          if (!perNode) { perNode = new Map(); out.set(pw.slug, perNode); }
          perNode.set(aggNodeId, { text: entry.text });
        }
      }
    }
    // 2) Отклонения из map_findings: перекрываем текстом со стрелкой ↑/↓ и severity
    for (const f of findings) {
      if (!f.node_id) continue;
      const ref = (f.source_ref || {}) as any;
      const ruleCode = String(ref.rule_code || "").toLowerCase();
      const val = ref.value;
      const pw = pathways.find((p) => p.id === f.pathway_id);
      if (!pw) continue;
      // Направление: rule_code содержит _high / _low; иначе — сравнение по detail не делаем.
      const arrow = ruleCode.endsWith("_high") ? "↑ " : ruleCode.endsWith("_low") ? "↓ " : "";
      // Единицы: пытаемся вытащить из label вида "code_high: 51 Ед/л"
      const labelStr = String(f.label || "");
      const mUnit = labelStr.match(/:\s*[\d.,-]+\s*(.+)$/);
      const unit = mUnit ? ` ${mUnit[1].trim()}` : "";
      const text = val == null || val === "" ? labelStr : `${arrow}${val}${unit}`.trim();
      const sev: Severity = normalizeSeverity(f.severity);
      let perNode = out.get(pw.slug);
      if (!perNode) { perNode = new Map(); out.set(pw.slug, perNode); }
      perNode.set(f.node_id, { text, sev });
    }
    return out;
  }, [visibleLabRows, labCodesById, findings, pathways]);

  const effectiveStatusByPathway = useMemo(() => {
    const out = new Map<string, Severity>();
    for (const pw of pathways) {
      const saved = summaryByPathway.get(pw.id);
      const pathFindings = findingsByPathway.get(pw.id) || [];
      const nodes = nodeValuesByPathway.get(pw.slug);
      const clinicalNodes = new Set((pw.rules || []).flatMap((r: any) => r.highlight_nodes || []));
      const evidence: Severity[] = [
        ...Array.from(nodes?.entries() || [])
          .filter(([nodeId, entry]) => clinicalNodes.has(nodeId) && entry.sev && entry.sev !== "no_data")
          .map(([, entry]) => entry.sev as Severity),
        ...pathFindings.map((f) => normalizeSeverity(f.severity)),
      ];
      const measured = evidence.reduce<Severity>((worst, sev) => severityRank(sev) > severityRank(worst) ? sev : worst, "no_data");
      const base: Severity = Number(saved?.matched_markers || 0) > 0
        ? (saved?.status || "norm") as Severity
        : "no_data";
      out.set(pw.id, severityRank(measured) > severityRank(base) ? measured : base);
    }
    return out;
  }, [pathways, summaryByPathway, findingsByPathway, nodeValuesByPathway]);

  // Интегральные индексы: считаются из нескольких значений lab_results.
  const metaIndices = useMemo(() => {
    const legacy = computeIndices(visibleLabRows as any);
    const matrixV28 = computeMatrixIndicesV28(visibleLabRows as any);
    // A registered v2.8 index with missing inputs is `unknown`, not a reason
    // to hide a valid legacy calculation made from compatible aliases.
    const v28IdsWithValue = new Set(
      matrixV28.filter((item) => item.value != null).map((item) => item.id),
    );
    const legacyIds = new Set(legacy.map((item) => item.id));
    // v2.8 owns the registered formulas (omega_ratio, aa_epa, holman);
    // unrelated legacy indices remain visible and unchanged.
    return [
      ...legacy.filter((item) => !v28IdsWithValue.has(item.id)),
      ...matrixV28.filter((item) => item.value != null || !legacyIds.has(item.id)),
    ];
  }, [visibleLabRows]);

  const completenessRows = useMemo(() => {
    const codes = new Set<string>();
    for (const row of visibleLabRows) {
      const code = labCodesById.get(row.id);
      if (code) codes.add(code.toUpperCase());
    }
    return buildCompletenessRows(pathways, summary, codes);
  }, [pathways, summary, visibleLabRows, labCodesById]);

  const globalConclusion = useMemo(() => {
    const items = Array.isArray(ai?.pathways) ? ai.pathways : [];
    if (!items.length) return "";
    const pathwayBySlug = new Map(pathways.map((p) => [p.slug, p]));
    const groups = new Map<string, { label: string; rows: string[] }>();
    const staleAi: string[] = [];
    for (const item of items) {
      const text = doctorStyleText(register === "simple" ? item?.text_plain : item?.text_pro || "");
      if (!text) continue;
      const pw = pathwayBySlug.get(String(item?.pathway_code || ""));
      const currentStatus = pw ? effectiveStatusByPathway.get(pw.id) : undefined;
      if (pw && currentStatus && currentStatus !== "no_data" && normalizeSeverity(item?.status) !== currentStatus) {
        staleAi.push(pw.name);
        continue;
      }
      const key = pw?.group || "other";
      const groupKey = pw?.group || "other";
      const label = GROUP_LABELS[groupKey] || groupKey.replace(/_/g, " ");
      if (!groups.has(key)) groups.set(key, { label, rows: [] });
      groups.get(key)!.rows.push(`${pw?.name || item.pathway_code}: ${text}`);
    }
    const body = [...groups.values()].map((group) => `${group.label}\n${group.rows.map((row) => `- ${row}`).join("\n")}`).join("\n\n");
    const missing = completenessRows
      .filter((row) => row.hasRules && row.missing.length > 0)
      .map((row) => `- ${row.name}: требуется проверить/досдать ${row.missing.join(", ")}`)
      .join("\n");
    const completenessNote = missing
      ? `\n\nНедостающие данные для оценки:\n${missing}`
      : "\n\nНедостающих показателей по настроенным правилам не выявлено.";
    const links = Array.isArray(ai?.cross_links) && ai.cross_links.length
      ? `\n\nСвязи между системами:\n${ai.cross_links.map((l: any) => `- ${l.from} → ${l.to}: ${l.why}`).join("\n")}`
      : "";
    const contextAlerts = [...nodeValuesByPathway.entries()].flatMap(([slug, nodes]) => {
      const pw = pathwayBySlug.get(slug);
      return [...nodes.entries()]
        .filter(([, entry]) => entry.contextOutOfRange)
        .map(([nodeId, entry]) => `- ${pw?.name || slug}: ${nodeId} — ${entry.text} (контекстный показатель; автоматически не повышает тяжесть пути)`);
    });
    const contextNote = contextAlerts.length
      ? `\n\nКонтекстные отклонения (не являются самостоятельным диагнозом):\n${contextAlerts.join("\n")}`
      : "";
    const staleNote = staleAi.length
      ? `\n\nТребуется обновить ИИ-выводы после изменения данных: ${staleAi.join(", ")}. Старый текст исключён из резюме, чтобы не противоречить текущим значениям.`
      : "";
    return `Клиническое резюме метаболической карты\n\n${body}${contextNote}${completenessNote}${links}${staleNote}\n\nПримечание: текст объединяет сохранённые выводы ИИ и сведения о полноте анализов. Он требует врачебной проверки перед включением в заключение.`;
  }, [ai, pathways, register, completenessRows, nodeValuesByPathway, effectiveStatusByPathway]);



  if (loading || busy) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;
  }
  if (!patient) {
    return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Пациент не найден</div>;
  }

  return (
    <div className="min-h-screen bg-background">
      <Helmet><title>{`Метаболическая карта — ${patient.full_name}`}</title><meta name="robots" content="noindex" /></Helmet>

      <div className="container mx-auto px-4 py-8 space-y-6 max-w-6xl">
        <Link to={`/admin/patients/${patient.id}`} className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4" />К пациенту
        </Link>

        <header className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-3xl font-bold mb-1 flex items-center gap-2">
              <Activity className="w-7 h-7 text-primary" />
              Метаболическая карта
            </h1>
            <p className="text-muted-foreground text-sm">
              {patient.full_name}{patient.history_number ? ` · № ИБ ${patient.history_number}` : ""}
            </p>
          </div>
          <Badge variant="secondary" className="gap-1"><Sparkles className="w-3 h-3" />Автоагрегатор</Badge>
        </header>

        <Card>
          <CardContent className="p-4 flex flex-wrap items-end gap-3">
            <div className="min-w-[240px] flex-1">
              <label className="text-xs text-muted-foreground mb-1 block">Источник данных (визит)</label>
              <Select value={selectedVisit} onValueChange={setSelectedVisit}>
                <SelectTrigger><SelectValue placeholder="Все данные" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Все данные пациента</SelectItem>
                  {visits.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.visit_date} · {v.protocol_type}{v.diagnosis ? ` · ${v.diagnosis}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button onClick={handleAggregate} disabled={aggregating} className="gap-2">
              {aggregating ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              Пересчитать отклонения
            </Button>
            <Button onClick={handleAiBuild} disabled={aiBusy || !mapId} variant="secondary" className="gap-2">
              {aiBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              ИИ-интерпретация{aiBusy ? ` · ${aiElapsed}с` : ""}
            </Button>
            <Button onClick={handleRebuildRx} disabled={rxBusy || !mapId} variant="secondary" className="gap-2">
              {rxBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Beaker className="w-4 h-4" />}
              Подобрать ℞ из каталога
            </Button>
            <label className="flex items-center gap-2 text-xs text-muted-foreground select-none cursor-pointer">
              <Checkbox
                checked={deidentified}
                onCheckedChange={(v) => setDeidentified(!!v)}
                aria-label="Отправлять деперсонализированно"
              />
              Отправлять деперсонализированно
            </label>
            <div className="inline-flex rounded-md border border-border overflow-hidden text-xs">
              {(["simple", "pro"] as Register[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRegister(r)}
                  className={`px-3 py-1.5 transition-colors ${register === r ? "bg-primary text-primary-foreground" : "bg-background hover:bg-accent"}`}
                >
                  {REGISTER_LABEL[r]}
                </button>
              ))}
            </div>
            <Button
              variant="outline"
              className="gap-2"
              disabled={selectedSlugs.size === 0}
              onClick={() => {
                const slugs = [...selectedSlugs].join(",");
                window.open(`/admin/patients/${patient.id}/metabolic-map/print?paths=${encodeURIComponent(slugs)}&register=${register}${selectedVisit !== "all" ? `&visit=${selectedVisit}` : ""}`, "_blank");
              }}
            >
              <Printer className="w-4 h-4" />Печать выбранных ({selectedSlugs.size})
            </Button>
            {lastAggregatedAt && (
              <div className="text-xs text-muted-foreground">
                Последний пересчёт: {new Date(lastAggregatedAt).toLocaleString("ru-RU")}
              </div>
            )}
          </CardContent>
        </Card>

        <DataContextPanel patientId={patient.id} visitId={selectedVisit === "all" ? null : selectedVisit} />



        {mapNotes && (
          <Card>
            <CardHeader><CardTitle className="text-base">Заметки</CardTitle></CardHeader>
            <CardContent>
              <QuoteContextMenu fullText={mapNotes}>
                <p className="whitespace-pre-wrap text-sm">{mapNotes}</p>
              </QuoteContextMenu>
            </CardContent>
          </Card>
        )}

        {ai && (
          <Card className="border-primary/40">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-primary" />
                ИИ-интерпретация
                {typeof ai.overall_confidence === "number" && (
                  <Badge variant="outline" className="ml-2">confidence {(ai.overall_confidence * 100).toFixed(0)}%</Badge>
                )}
                {ai.deidentified && <Badge variant="secondary">деперсонализированно</Badge>}
              </CardTitle>
              <p className="text-[11px] text-muted-foreground">
                Модель: {ai.model} · {ai.computed_at ? new Date(ai.computed_at).toLocaleString("ru-RU") : ""}
              </p>
            </CardHeader>
            {Array.isArray(ai.cross_links) && ai.cross_links.length > 0 && (
              <CardContent className="pt-0">
                <div className="text-xs font-medium mb-1">Связи между путями:</div>
                <QuoteContextMenu>
                  <ul className="text-xs space-y-1">
                    {ai.cross_links.map((l: any, i: number) => (
                      <li key={i}>
                        <Badge variant="outline" className="mr-1">{l.from}</Badge>→
                        <Badge variant="outline" className="mx-1">{l.to}</Badge>
                        <span className="text-muted-foreground">{l.why}</span>
                      </li>
                    ))}
                  </ul>
                </QuoteContextMenu>
              </CardContent>
            )}
          </Card>
        )}

        <section className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-xl font-semibold">Обзорная карта путей</h2>
            <SeverityLegend />
          </div>
          <Card>
            <CardContent className="p-3">
              <PathwayTilesGrid
                pathways={pathways.map((pw) => {
                  const status = effectiveStatusByPathway.get(pw.id) || "no_data";
                  const fList = findingsByPathway.get(pw.id) || [];
                  const evidence = fList.slice(0, 2).map((f) => f.label).join(" · ");
                  return {
                    id: pw.id,
                    slug: pw.slug,
                    name: pw.name,
                    status,
                    group: pw.group ?? null,
                    group_order: pw.group_order ?? null,
                    evidence,
                  };
                })}
                onSelect={(slug) => {
                  const el = document.getElementById(`pw-${slug}`);
                  el?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Цепочка проблем: что тянет за собой</CardTitle>
            </CardHeader>
            <CardContent className="p-3 pt-0">
              <ProblemChainSVG
                causes={pathways.map((pw) => ({
                  id: pw.id,
                  slug: pw.slug,
                  name: pw.name,
                  status: effectiveStatusByPathway.get(pw.id) || "no_data",
                  consequences: pw.consequences || [],
                }))}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Стероидогенез</CardTitle>
            </CardHeader>
            <CardContent className="p-3 pt-0">
              <SteroidHubSVG
                values={(() => {
                  const map = nodeValuesByPathway.get("steroidogenesis");
                  if (!map || !map.size) return undefined;
                  const out: Record<string, { value: number | string; status: "norm" | "mild" | "moderate" | "severe" | "nodata" }> = {};
                  for (const [nodeId, entry] of map.entries()) {
                    if (!entry?.text) continue;
                    out[nodeId] = { value: entry.text, status: toSchemeStatus(entry.sev) };
                  }
                  return Object.keys(out).length ? out : undefined;
                })()}
              />
            </CardContent>
          </Card>
        </section>

        {metaIndices.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-xl font-semibold">Интегральные индексы</h2>
            <p className="text-xs text-muted-foreground -mt-2">
              Расчётные показатели из спектра. Зелёная зона — цель, жёлтая — пограничная, красная — вне нормы. Стрелка — значение пациента.
            </p>
            <IndicesGauges indices={metaIndices} patientSex={patient?.sex ?? null} />
            <IndicesInterpretation patientId={id!} indices={metaIndices} patientSex={patient?.sex ?? null} />

          </section>
        )}

        <section className="space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-xl font-semibold">Метаболические пути</h2>
            <div className="text-right text-xs text-muted-foreground">
              <div>Привязано к пути {mappingStats.mappedToPath} из {mappingStats.total}</div>
              <div>В каталоге: {mappingStats.catalogResolved} · без кода: {mappingStats.noCatalogCode} · без пути: {mappingStats.noPath}</div>
            </div>
          </div>
          <UnaccountedLabsList labRows={visibleLabRows} labCodesById={labCodesById} />

          {pathways.length === 0 ? (
            <Card><CardContent className="p-6 text-sm text-muted-foreground">Справочник путей ещё пуст.</CardContent></Card>
          ) : (
            <div className="grid gap-4">
              {pathways.map((pw) => {
                const pwFindings = findingsByPathway.get(pw.id) || [];
                const savedSummary = summaryByPathway.get(pw.id);
                const affectedNodes = new Set<string>([
                  ...pwFindings.map((f) => f.node_id).filter(Boolean) as string[],
                  ...((savedSummary?.affected_nodes) || []),
                ]);
                const pwNodeValues = nodeValuesByPathway.get(pw.slug);
                const status: Severity = effectiveStatusByPathway.get(pw.id) || "no_data";
                const hasClinicalEvidence = status !== "no_data" && ((savedSummary?.matched_markers || 0) > 0 || pwFindings.length > 0);
                const severityText = hasClinicalEvidence ? pickSeverityText(severityTexts, pw.id, status, register) : null;
                const legacyText = hasClinicalEvidence ? pickText(texts, pw.id, register) : null;
                const displayMarkerCount = pwNodeValues?.size ?? 0;
                const statusCaption = status === "no_data" && displayMarkerCount > 0
                  ? (pw.rules?.length ? "данные есть · отклонений нет" : "данные есть · правила не настроены")
                  : SEVERITY_LABEL[status];
                const aiForPath = ai?.pathways?.find?.((p: any) => p.pathway_code === pw.slug) || null;
                const isSelected = selectedSlugs.has(pw.slug);
                const isAffected = status === "mild" || status === "moderate" || status === "severe";
                return (
                  <Card key={pw.id} id={`pw-${pw.slug}`} className={`overflow-hidden ${isAffected ? "border-primary/40" : ""}`}>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2">
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={(v) => {
                              setSelectedSlugs((prev) => {
                                const next = new Set(prev);
                                if (v) next.add(pw.slug); else next.delete(pw.slug);
                                return next;
                              });
                            }}
                            aria-label={`Выбрать «${pw.name}» для печати`}
                          />
                          {pw.name}
                        </span>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className={STATUS_BADGE[status]}>
                            {statusCaption}
                          </Badge>
                          <Button size="sm" variant="ghost" className="h-7 px-2 gap-1 text-xs" onClick={() => openEditor(pw)}>
                            <Pencil className="w-3.5 h-3.5" />Схема
                          </Button>
                        </div>
                      </CardTitle>
                      {pw.description && <p className="text-xs text-muted-foreground">{pw.description}</p>}
                      {savedSummary && (
                        <p className="text-[11px] text-muted-foreground">
                          Маркеров для клинической оценки: {savedSummary.matched_markers}
                          {displayMarkerCount > 0 && ` · узлов с данными: ${displayMarkerCount}`}
                          {pwFindings.length > 0 && ` · отклонений: ${pwFindings.length}`}
                        </p>
                      )}
                      {savedSummary && savedSummary.needs_phase_codes && savedSummary.needs_phase_codes.length > 0 && (
                        <p className="text-[11px] text-blue-700 dark:text-blue-300">
                          🔵 Нужна фаза цикла: {savedSummary.needs_phase_codes.join(", ")} — укажите фазу в контексте визита, показатели пропущены.
                        </p>
                      )}
                    </CardHeader>
                    <CardContent className="pt-0 space-y-3">
                      {(() => {
                        const pwRecs = recsByPathway.get(pw.id) || [];
                        const rxNodes = new Set<string>(pwRecs.map((r) => r.target_node_id || "").filter(Boolean));
                        const rxLabelByNode = new Map<string, string>();
                        for (const r of pwRecs) {
                          if (!r.target_node_id) continue;
                          const prev = rxLabelByNode.get(r.target_node_id);
                          const name = r.catalog?.name || "";
                          rxLabelByNode.set(r.target_node_id, prev ? `${prev} · ${name}` : name);
                        }
                        // Приоритет источников:
                        //  1) статичный SVG-шаблон пути (src/assets/pathways/<slug>.svg)
                        //     — с подсветкой по data-sev и overlay-слоем правок врача поверх;
                        //  2) сохранённая сцена в pathway_schemas/map_schemas;
                        //  3) шаблон templateToScene;
                        //  4) авто-раскладка nodes/edges.
                        const highlightsMap = new Map<string, Severity>(Array.from(affectedNodes).map((n) => [n, status]));
                        // Даже если агрегатор ещё не запускался после обновления правил,
                        // измеренное значение с референсом обязано сразу подсветить узел.
                        for (const [nodeId, entry] of (pwNodeValues || new Map())) {
                          if (!entry.sev || entry.sev === "norm" || entry.sev === "no_data") continue;
                          const current = highlightsMap.get(nodeId);
                          if (!current || severityRank(entry.sev) > severityRank(current)) {
                            highlightsMap.set(nodeId, entry.sev);
                          }
                        }
                        // Кастомные схемы: 22 карты v2.8 плюс три ранее существовавшие.
                        // Клиническая агрегация не меняется — компоненты получают только
                        // уже вычисленные значения и статусы узлов.
                        const CustomScheme = CUSTOM_SCHEMES[pw.slug];
                        if (CustomScheme) {
                          const vals: Record<string, { value: number | string; status: "norm" | "mild" | "moderate" | "severe" | "nodata" }> = {};
                          if (pwNodeValues) {
                            for (const [nodeId, entry] of pwNodeValues.entries()) {
                              if (!entry?.text) continue;
                              vals[nodeId] = { value: entry.text, status: toSchemeStatus(entry.sev) };
                            }
                          }
                          return <CustomScheme values={Object.keys(vals).length ? vals : undefined} />;
                        }
                        if (hasPathwaySvgTemplate(pw.slug)) {
                          return (
                            <PathwayTemplateSVG
                              slug={pw.slug}
                              highlights={highlightsMap}
                              rxNodes={rxNodes}
                              rxLabelByNode={rxLabelByNode}
                              nodeValues={pwNodeValues}
                              overlayScene={schemas.get(pw.slug) || null}
                              maxHeight={520}
                            />
                          );
                        }
                        const tpl = getTemplate(pw.slug);
                        const sceneToRender =
                          schemas.get(pw.slug) ||
                          (tpl ? templateToScene(tpl) : null) ||
                          (pw.svg_scene && Array.isArray(pw.svg_scene.elements) && pw.svg_scene.elements.length > 0
                            ? pw.svg_scene
                            : buildAutoScene(pw.nodes || [], pw.edges || []));
                        return (
                          <PathwaySceneSVG
                            scene={sceneToRender}
                            highlights={highlightsMap}
                            rxNodes={rxNodes}
                            rxLabelByNode={rxLabelByNode}
                            maxHeight={280}
                          />
                        );
                      })()}
                      {pwFindings.length > 0 && (
                        <ul className="space-y-1 text-sm">
                          {pwFindings.map((f) => {
                            const meta = SEVERITY_META[f.severity] || SEVERITY_META.info;
                            const Icon = meta.icon;
                            return (
                              <li key={f.id} className={`flex items-start gap-2 rounded border px-2 py-1 ${meta.cls}`}>
                                <Icon className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <div>
                                  <div className="font-medium">{f.label}</div>
                                  {f.detail && <div className="opacity-80">{f.detail}</div>}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      {savedSummary && savedSummary.matched_markers === 0 && displayMarkerCount > 0 && (
                        <div className="text-sm italic text-muted-foreground px-2 py-1">
                          {pw.rules?.length
                            ? "Значения показателей отображаются на схеме; клинических отклонений по настроенным правилам не выявлено."
                            : "Значения показателей отображаются на схеме, но клинические правила оценки для этого пути ещё не настроены."}
                        </div>
                      )}
                      {savedSummary && savedSummary.matched_markers === 0 && displayMarkerCount === 0 && (
                        <div className="text-sm italic text-muted-foreground px-2 py-1">
                          Нет лабораторных данных для оценки этого пути.
                        </div>
                      )}
                      {severityText ? (
                        <div className="text-sm space-y-1.5 pt-2 border-t">
                          <p><span className="font-medium">{REGISTER_LABEL[register]}:</span> {severityText}</p>
                        </div>
                      ) : status === "norm" ? (
                        <div className="text-sm italic text-muted-foreground pt-2 border-t">Отклонений не выявлено.</div>
                      ) : legacyText && (legacyText.summary || legacyText.what_broken || legacyText.actions) ? (
                        <div className="text-sm space-y-1.5 pt-2 border-t">
                          {legacyText.summary && <p><span className="font-medium">Кратко:</span> {legacyText.summary}</p>}
                          {legacyText.what_broken && <p><span className="font-medium">Что нарушено:</span> {legacyText.what_broken}</p>}
                          {legacyText.evidence && <p><span className="font-medium">По каким показателям:</span> {legacyText.evidence}</p>}
                          {legacyText.risks && <p><span className="font-medium">Чем грозит:</span> {legacyText.risks}</p>}
                          {legacyText.connections && <p><span className="font-medium">Связи:</span> {legacyText.connections}</p>}
                          {legacyText.actions && <p><span className="font-medium">Что делать:</span> {legacyText.actions}</p>}
                        </div>
                      ) : null}
                      {!aiForPath && ai && (
                        <div className="text-sm text-muted-foreground border-t border-dashed pt-2 flex items-center justify-between gap-2">
                          <span>ИИ-интерпретация по этому пути не сформирована.</span>
                          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs gap-1" onClick={handleAiBuild} disabled={aiBusy}>
                            <Sparkles className="w-3 h-3" />Регенерировать
                          </Button>
                        </div>
                      )}
                      {aiForPath && (
                        <div className="text-sm space-y-1.5 pt-2 border-t border-primary/30">
                          <div className="flex items-center gap-2">
                            <Sparkles className="w-3.5 h-3.5 text-primary" />
                            <span className="font-medium">ИИ · {aiForPath.status}</span>
                            {normalizeSeverity(aiForPath.status) !== status && status !== "no_data" && (
                              <Badge variant="outline" className="text-[10px] px-1 py-0 text-amber-700 border-amber-300">устарел — обновить</Badge>
                            )}
                            {typeof aiForPath.confidence === "number" && (
                              <Badge variant="outline" className="text-[10px] px-1 py-0">
                                {(aiForPath.confidence * 100).toFixed(0)}%
                              </Badge>
                            )}
                          </div>
                          <p><span className="font-medium">{REGISTER_LABEL[register]}:</span>{" "}
                            {register === "simple" ? aiForPath.text_plain : aiForPath.text_pro}
                          </p>
                          {Array.isArray(aiForPath.markers) && aiForPath.markers.length > 0 && (
                            <div>
                              <div className="font-medium">Маркеры:</div>
                              <ul className="ml-3 list-disc">
                                {aiForPath.markers.slice(0, 8).map((m: any, i: number) => (
                                  <li key={i}>
                                    {m.code || m.name}: {String(m.value)}{m.unit ? ` ${m.unit}` : ""}
                                    {m.flag && m.flag !== "normal" && <Badge variant="outline" className="ml-1 text-[10px] px-1 py-0">{m.flag}</Badge>}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {Array.isArray(aiForPath.recommendations) && aiForPath.recommendations.length > 0 && (
                            <div>
                              <div className="font-medium">Рекомендации ИИ:</div>
                              <ul className="ml-3 list-disc">
                                {aiForPath.recommendations.map((r: any, i: number) => (
                                  <li key={i}>
                                    <Badge variant="secondary" className="text-[10px] px-1 py-0 mr-1">{r.kind}</Badge>
                                    {r.text}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {Array.isArray(aiForPath.links) && aiForPath.links.length > 0 && (
                            <div className="text-muted-foreground">
                              Связи: {aiForPath.links.join(", ")}
                            </div>
                          )}
                        </div>
                      )}
                      <RxBlock
                        recs={recsByPathway.get(pw.id) || []}
                        affectedNodes={[...affectedNodes]}
                        onTogglePrint={togglePrint}
                        compact
                        showEmpty={isAffected}
                      />
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        {ai && (
          <Card className="border-primary/40" id="global-conclusion">
            <CardHeader className="pb-2">
              <CardTitle className="text-lg flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-primary" />
                Итоговое клиническое резюме
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Все сохранённые выводы ИИ объединены по системам. Схемы в этот текст не входят — его можно проверить, скопировать и перенести в заключение.
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              {globalConclusion ? (
                <>
                  <Textarea readOnly value={globalConclusion} className="min-h-[360px] text-base leading-7" aria-label="Итоговое клиническое резюме" />
                  <div className="flex justify-end">
                    <Button
                      variant="outline"
                      className="gap-2"
                      onClick={async () => {
                        await navigator.clipboard.writeText(globalConclusion);
                        setGlobalCopied(true);
                        window.setTimeout(() => setGlobalCopied(false), 1800);
                      }}
                    >
                      <Copy className="w-4 h-4" />{globalCopied ? "Скопировано" : "Копировать текст"}
                    </Button>
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Сначала сформируйте ИИ-интерпретацию карты.</p>
              )}
            </CardContent>
          </Card>
        )}

        {findingsByPathway.get("_unbound")?.length ? (
          <Card>
            <CardHeader><CardTitle className="text-base">Отклонения вне путей</CardTitle></CardHeader>
            <CardContent>
              <ul className="space-y-1 text-sm">
                {findingsByPathway.get("_unbound")!.map((f) => {
                  const meta = SEVERITY_META[f.severity] || SEVERITY_META.info;
                  const Icon = meta.icon;
                  return (
                    <li key={f.id} className={`flex items-start gap-2 rounded border px-2 py-1 ${meta.cls}`}>
                      <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                      <div><div className="font-medium">{f.label}</div>{f.detail && <div className="text-xs opacity-80">{f.detail}</div>}</div>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        ) : null}

        <div className="grid gap-4 md:grid-cols-2">
          <DynamicsPanel
            patientId={patient.id}
            currentSummary={summary.map((s) => ({ pathway_id: s.pathway_id, slug: s.slug, status: s.status }))}
            currentPathways={pathways.map((p) => ({ id: p.id, slug: p.slug, name: p.name }))}
            visitId={selectedVisit === "all" ? null : selectedVisit}
          />
          <GuardianManager
            patientId={patient.id}
            shareSimpleOnly={patient.share_simple_only ?? true}
            onShareChange={(v) => setPatient((prev) => (prev ? { ...prev, share_simple_only: v } : prev))}
          />
        </div>

        <CompletenessInspector
          patientId={patient.id}
          pathways={pathways.map((p) => ({ id: p.id, slug: p.slug, name: p.name, rules: (p as any).rules }))}
          summary={summary}
          visitDate={selectedVisit && selectedVisit !== "all" ? (visits.find((v) => v.id === selectedVisit)?.visit_date || null) : null}
          externalPatientCodes={new Set(visibleLabRows.map((row) => labCodesById.get(row.id)).filter(Boolean) as string[])}
        />

        <AuditPanel
          mapId={mapId}
          pathways={pathways.map((p) => ({ id: p.id, slug: p.slug, name: p.name }))}
          summary={summary}
          findings={findings as any}
          ai={ai}
        />



        <section className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-xl font-semibold flex items-center gap-2"><Pill className="w-5 h-5" />
              ℞ Точки приложения терапии (из каталога)
            </h2>
            <div className="text-xs text-muted-foreground">
              Отмечены на печать: {recs.filter((r) => r.include_in_print).length} из {recs.length}
            </div>
          </div>
          {recs.length === 0 ? (
            <Card><CardContent className="p-6 text-sm text-muted-foreground">
              Нажмите «Подобрать из каталога», чтобы связать сработавшие показатели со средствами каталога лечения.
              Ничего вне каталога предложено не будет.
            </CardContent></Card>
          ) : (
            <Card>
              <CardContent className="p-4">
                <RxBlock recs={recs} onTogglePrint={togglePrint} />
              </CardContent>
            </Card>
          )}
        </section>

        <div className="pt-6 text-xs text-muted-foreground border-t">
          Автоагрегатор сравнивает измеренные значения с референсами по полу и возрасту (из lab_results)
          и детерминированно выставляет статус: норма / лёгкое / умеренное / тяжёлое. Значения не выдумываются:
          если по пути нет данных — статус «нет данных».
        </div>
      </div>

      {editorPathway && (() => {
        // Для путей со статичным SVG-шаблоном редактор открывается как ЧИСТЫЙ
        // оверлей поверх шаблона — врач добавляет свои пометки, не меняя базу.
        // Для остальных — прежнее поведение: templateScene = сцена шаблона.
        const svgTpl = hasPathwaySvgTemplate(editorPathway.slug);
        const tpl = svgTpl ? null : getTemplate(editorPathway.slug);
        const templateScene: SceneJson | null = svgTpl
          ? { elements: [], appState: { viewBackgroundColor: "transparent" }, files: {} }
          : (tpl ? templateToScene(tpl) : null) ||
            (editorPathway.svg_scene && Array.isArray(editorPathway.svg_scene.elements) && editorPathway.svg_scene.elements.length > 0
              ? editorPathway.svg_scene
              : buildAutoScene(editorPathway.nodes || [], editorPathway.edges || []));
        const patientScene = schemas.get(editorPathway.slug) || null;
        return (
          <PathwayEditor
            open={!!editorPathway}
            onOpenChange={(v) => { if (!v) setEditorPathway(null); }}
            mapId={mapId}
            pathwayCode={editorPathway.slug}
            pathwayName={editorPathway.name}
            patientScene={patientScene}
            templateScene={templateScene}
            backgroundNode={svgTpl ? (
              <PathwayTemplateSVG
                slug={editorPathway.slug}
                maxHeight={9999}
              />
            ) : undefined}
            onSaved={(scene) => {
              // Обновляем локальный кэш персональной копии пациента.
              setSchemas((prev) => {
                const next = new Map(prev);
                if (scene) next.set(editorPathway.slug, scene);
                else next.delete(editorPathway.slug);
                return next;
              });
            }}
          />
        );
      })()}
    </div>
  );
}

function PathwaySVG({ pathway, highlight, rxNodes }: { pathway: Pathway; highlight: Set<string>; rxNodes?: Set<string> }) {
  const nodes = pathway.nodes || [];
  if (nodes.length === 0) {
    return <div className="text-xs text-muted-foreground italic px-2 py-4">Схема пути пока не задана</div>;
  }
  const W = 600, H = 180, PAD = 40;
  const positioned = nodes.map((n, i) => {
    const x = typeof n.x === "number" ? n.x : PAD + ((W - PAD * 2) * i) / Math.max(1, nodes.length - 1);
    const y = typeof n.y === "number" ? n.y : H / 2;
    return { ...n, x, y };
  });
  const byId = new Map(positioned.map((n) => [n.id, n]));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto rounded bg-muted/30">
      {(pathway.edges || []).map((e, i) => {
        const a = byId.get(e.from), b = byId.get(e.to);
        if (!a || !b) return null;
        return (
          <g key={i}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="hsl(var(--muted-foreground))" strokeWidth={1.5} markerEnd="url(#arrow)" />
            {e.label && (
              <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 4} textAnchor="middle" fontSize="10" fill="hsl(var(--muted-foreground))">{e.label}</text>
            )}
          </g>
        );
      })}
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="hsl(var(--muted-foreground))" />
        </marker>
      </defs>
      {positioned.map((n) => {
        const hot = highlight.has(n.id);
        const rx = rxNodes?.has(n.id);
        return (
          <g key={n.id}>
            <circle
              cx={n.x} cy={n.y} r={14}
              fill={hot ? "hsl(0 84% 60% / 0.15)" : "hsl(var(--background))"}
              stroke={hot ? "hsl(0 84% 60%)" : "hsl(var(--border))"}
              strokeWidth={hot ? 2.5 : 1.5}
            />
            <text x={n.x} y={n.y + 30} textAnchor="middle" fontSize="11" fill="hsl(var(--foreground))">{n.label}</text>
            {rx && (
              <g transform={`translate(${n.x + 12}, ${n.y - 12})`}>
                <circle r={9} fill="#10b981" stroke="#065f46" strokeWidth={1.2} />
                <text textAnchor="middle" dominantBaseline="central" fontSize="11" fontWeight={700} fill="#fff">℞</text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}
