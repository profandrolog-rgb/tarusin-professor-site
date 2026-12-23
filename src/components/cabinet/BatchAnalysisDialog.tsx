import { useState, useRef, useEffect, useCallback } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Loader2, Upload, X, FileText, FileArchive, Image as ImageIcon, AlertCircle, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { reportLoadError } from "@/lib/reportLoadError";
import { Checkbox } from "@/components/ui/checkbox";
import { batchLaunch, lastSnapCheck, type BatchModelChoice } from "@/lib/cabinet/batchSavant";
import { compareLabels, compareYesNo } from "@/lib/checkers/verdict";

const BUCKET = "chat-attachments";
const MAX_FILES = 50;
const MAX_TOTAL_MB = 300;
const MAX_FILE_MB = 30;

type ChainLogEntry = { ts?: string; stage?: string; subbatch_index?: number; [k: string]: unknown };

type Pending = { file: File; localId: string; progress: number; uploadedPath?: string; error?: string };

type BatchRow = {
  id: string;
  status: "pending" | "processing" | "done" | "error";
  total_files: number;
  processed_files: number;
  partial_results: { subbatch_index: number; files: string[]; content?: string; error?: string; per_file_errors?: { file: string; error: string }[] }[];
  final_result: string | null;
  error: string | null;
  chain_log?: ChainLogEntry[] | null;
  updated_at?: string;
  user_id?: string;
  file_paths?: string[] | null;
  task?: string | null;
};


interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  userId: string;
  conversationId: string | null;
  onResult: (payload: { final: string; partial: BatchRow["partial_results"]; task: string }) => void;
}

const friendlyError = (e: string | null | undefined): string => {
  if (!e) return "";
  if (/context_length/i.test(e)) return "Контекст модели переполнен — уменьшите размер подпакета или количество файлов в нём.";
  if (/429|rate limit/i.test(e)) return "Превышен лимит запросов к модели (429). Подождите немного.";
  if (/402|credits|insufficient/i.test(e)) return "Закончились кредиты у провайдера модели (402).";
  if (/unsupported.*(image|file|modality)/i.test(e)) return "Модель не поддерживает один из типов вложений.";
  return e;
};

export function BatchAnalysisDialog({ open, onOpenChange, userId, conversationId, onResult }: Props) {
  const [pending, setPending] = useState<Pending[]>([]);
  const [task, setTask] = useState("Извлеки и сведи все показатели лабораторных анализов, отметь отклонения от референсных диапазонов, укажи динамику по датам.");
  const [subbatchSize, setSubbatchSize] = useState(7);
  const [uploading, setUploading] = useState(false);
  const [activeBatch, setActiveBatch] = useState<BatchRow | null>(null);
  const [phase, setPhase] = useState<"select" | "uploading" | "analyzing" | "done" | "error">("select");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const resultDeliveredRef = useRef(false);
  // Отметка врача и выбор модели действуют на один пакет и сбрасываются для следующего.
  const [deidentified, setDeidentified] = useState(false);
  const [modelChoice, setModelChoice] = useState<BatchModelChoice>("default");

  const reset = () => {
    setDeidentified(false);
    setModelChoice("default");
    setPending([]);
    setActiveBatch(null);
    setPhase("select");
    resultDeliveredRef.current = false;
  };

  useEffect(() => {
    if (!open) { reset(); }
  }, [open]);

  // Realtime subscription for the active batch row
  useEffect(() => {
    if (!activeBatch?.id) return;
    const channel = supabase
      .channel(`batch-${activeBatch.id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "analysis_batches", filter: `id=eq.${activeBatch.id}` },
        (payload) => {
          const row = payload.new as BatchRow;
          // Defense-in-depth: RLS уже ограничивает выдачу по user_id, но дополнительно
          // отбрасываем чужие апдейты на клиенте, если они почему-то прошли.
          if (activeBatch.user_id && row.user_id && row.user_id !== activeBatch.user_id) return;
          setActiveBatch(row);
          if (row.status === "done") setPhase("done");
          else if (row.status === "error") setPhase("error");
        })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [activeBatch?.id]);

  // Страховка: если realtime-событие не дошло (обрыв канала, закрытое окно),
  // дочитываем состояние пакета опросом раз в 5 секунд, пока идёт обработка.
  useEffect(() => {
    if (!activeBatch?.id) return;
    if (phase !== "uploading" && phase !== "analyzing") return;
    const id = activeBatch.id;
    const timer = setInterval(async () => {
      const { data, error: loadErr1 } = await supabase.from("analysis_batches").select("*").eq("id", id).maybeSingle();
      if (loadErr1) reportLoadError("analysis_batches", loadErr1);
      if (!data) return;
      const row = data as unknown as BatchRow;
      setActiveBatch(row);
      if (row.status === "done") setPhase("done");
      else if (row.status === "error") setPhase("error");
    }, 5000);
    return () => clearInterval(timer);
  }, [activeBatch?.id, phase]);

  // При открытии окна подхватываем незавершённый пакет — результат не теряется,
  // даже если окно закрывали во время анализа.
  useEffect(() => {
    if (!open || !userId) return;
    let cancelled = false;
    (async () => {
      const { data, error: loadErr2 } = await supabase
        .from("analysis_batches")
        .select("*")
        .eq("user_id", userId)
        .in("status", ["pending", "processing"])
        .gte("created_at", new Date(Date.now() - 30 * 60 * 1000).toISOString())
        .order("created_at", { ascending: false })
        .limit(1);
      if (loadErr2) reportLoadError("analysis_batches", loadErr2);
      const row = data?.[0] as unknown as BatchRow | undefined;
      if (cancelled || !row) return;
      setActiveBatch(row);
      if (row.task) setTask(row.task);
      setPhase("analyzing");
    })();
    return () => { cancelled = true; };
  }, [open, userId]);

  // Событие об окончании может прийти без длинных полей (сводка, разборы, журнал):
  // дочитываем их один раз после завершения — иначе сводка не попадёт в чат,
  // а блок «Проверка Snap и Jev» не появится.
  useEffect(() => {
    if (phase !== "done" || !activeBatch?.id) return;
    const id = activeBatch.id;
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("analysis_batches").select("chain_log, final_result, partial_results").eq("id", id).maybeSingle();
      const row = data as unknown as Pick<BatchRow, "chain_log" | "final_result" | "partial_results"> | null;
      if (cancelled || !row) return;
      setActiveBatch((prev) => (prev && prev.id === id ? {
        ...prev,
        chain_log: Array.isArray(row.chain_log) ? row.chain_log : prev.chain_log,
        final_result: row.final_result ?? prev.final_result,
        partial_results: Array.isArray(row.partial_results) ? row.partial_results : prev.partial_results,
      } : prev));
    })();
    return () => { cancelled = true; };
  }, [phase, activeBatch?.id]);

  // Deliver final result once
  useEffect(() => {
    if (phase === "done" && activeBatch?.final_result && !resultDeliveredRef.current) {
      resultDeliveredRef.current = true;
      onResult({
        final: activeBatch.final_result,
        partial: activeBatch.partial_results || [],
        task: activeBatch.task || task,
      });
    }
  }, [phase, activeBatch, onResult, task]);

  const addFiles = (files: FileList | null) => {
    if (!files) return;
    const incoming: Pending[] = [];
    let totalMb = pending.reduce((s, p) => s + p.file.size / (1024 * 1024), 0);
    for (const f of Array.from(files)) {
      if (pending.length + incoming.length >= MAX_FILES) { toast.error(`Максимум ${MAX_FILES} файлов`); break; }
      const mb = f.size / (1024 * 1024);
      if (mb > MAX_FILE_MB) { toast.error(`${f.name}: больше ${MAX_FILE_MB} МБ`); continue; }
      if (totalMb + mb > MAX_TOTAL_MB) { toast.error(`Превышен суммарный лимит ${MAX_TOTAL_MB} МБ`); break; }
      totalMb += mb;
      const isZip = /\.zip$/i.test(f.name);
      const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
      const isImg = f.type.startsWith("image/");
      const isDoc = /\.(doc|docx|xls|xlsx|csv|txt|odt|ods|odp|rtf)$/i.test(f.name);
      if (!isZip && !isPdf && !isImg && !isDoc) { toast.error(`${f.name}: поддерживаются PDF, Word, Excel, OpenOffice (odt/ods/odp), RTF, CSV, текст, изображения и ZIP`); continue; }

      incoming.push({ file: f, localId: `${Date.now()}-${Math.random()}`, progress: 0 });
    }
    setPending(prev => [...prev, ...incoming]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removePending = (id: string) => setPending(prev => prev.filter(p => p.localId !== id));

  const startBatch = useCallback(async () => {
    if (!pending.length) { toast.error("Не выбраны файлы"); return; }
    if (!task.trim()) { toast.error("Опишите задачу для анализа"); return; }
    setUploading(true);
    setPhase("uploading");
    const launch = batchLaunch(modelChoice, deidentified);

    // 1. Insert analysis_batches row to get batchId for storage path
    // Сетевые обрывы (AbortError / Failed to fetch) — повторяем до 3 попыток.
    let batchRow: { id: string } | null = null;
    let bErr: { message?: string } | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const res = await supabase
        .from("analysis_batches")
        .insert({
          user_id: userId,
          conversation_id: conversationId,
          task: task.trim(),
          subbatch_size: subbatchSize,
          file_paths: [],
          total_files: 0,
          ...launch.insert,
        })
        .select("*")
        .single();
      batchRow = (res.data as unknown as { id: string } | null) ?? null;
      bErr = res.error ?? null;
      if (batchRow && !bErr) break;
      const net = /abort|failed to fetch|network/i.test(bErr?.message || "");
      if (!net || attempt === 3) break;
      await new Promise(r => setTimeout(r, attempt * 1000));
    }
    if (bErr || !batchRow) {
      const net = /abort|failed to fetch|network/i.test(bErr?.message || "");
      toast.error(net
        ? "Соединение прервалось при создании пакета. Проверьте интернет и попробуйте снова."
        : "Не удалось создать пакет: " + (bErr?.message || ""));
      setUploading(false); setPhase("select"); return;
    }
    const batchId = batchRow.id;
    setActiveBatch(batchRow as unknown as BatchRow);

    // 2. Upload each file
    const uploadedPaths: string[] = [];
    const zipPaths: string[] = [];
    for (const p of pending) {
      const safe = p.file.name.replace(/[^\w.\-]+/g, "_");
      const path = `${userId}/${batchId}/${safe}`;
      const { error } = await supabase.storage.from(BUCKET).upload(path, p.file, { upsert: true, contentType: p.file.type || "application/octet-stream" });
      if (error) {
        setPending(prev => prev.map(x => x.localId === p.localId ? { ...x, error: error.message } : x));
        continue;
      }
      setPending(prev => prev.map(x => x.localId === p.localId ? { ...x, progress: 100, uploadedPath: path } : x));
      if (/\.zip$/i.test(p.file.name)) zipPaths.push(path);
      else uploadedPaths.push(path);
    }

    // 3. Unzip archives, if any
    for (const zp of zipPaths) {
      try {
        const { data: sess } = await supabase.auth.getSession();
        const resp = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/unzip-chat-archive`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
          body: JSON.stringify({ zipPath: zp }),
        });
        if (!resp.ok) {
          const err = await resp.text();
          toast.error(`Архив ${zp.split("/").pop()}: ${err.slice(0, 200)}`);
          continue;
        }
        const json = await resp.json();
        uploadedPaths.push(...(json.paths || []));
        if (Array.isArray(json.skipped) && json.skipped.length) {
          toast.warning(`Пропущено в архиве: ${json.skipped.slice(0, 5).map((s: any) => s.name).join(", ")}${json.skipped.length > 5 ? "…" : ""}`);
        }
      } catch (e: any) {
        toast.error(`Распаковка архива: ${e.message}`);
      }
    }

    if (!uploadedPaths.length) {
      toast.error("Не загружено ни одного файла");
      const { error: loadErr3 } = await supabase.from("analysis_batches").update({ status: "error", error: "Нет загруженных файлов" }).eq("id", batchId);
      if (loadErr3) reportLoadError("analysis_batches", loadErr3, { write: true });
      setUploading(false); setPhase("error"); return;
    }

    // 4. Update batch with final file list and total
    const { error: loadErr4 } = await supabase.from("analysis_batches").update({
      file_paths: uploadedPaths,
      total_files: uploadedPaths.length,
    }).eq("id", batchId);
    if (loadErr4) reportLoadError("analysis_batches", loadErr4, { write: true });

    // 5. Trigger analyzer
    setPhase("analyzing");
    setUploading(false);
    const { data: sess } = await supabase.auth.getSession();
    fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/analyze-documents-batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
      body: JSON.stringify({ batchId, ...launch.body }),
    }).catch((e) => toast.error("Не удалось запустить анализ: " + e.message));
  }, [pending, task, subbatchSize, userId, conversationId, modelChoice, deidentified]);

  const snap = lastSnapCheck(activeBatch?.chain_log);

  const progressPct = activeBatch
    ? activeBatch.status === "done" ? 100
    : activeBatch.total_files ? Math.round((activeBatch.processed_files / activeBatch.total_files) * 100) : 5
    : 0;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!uploading) onOpenChange(v); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto overflow-x-hidden">
        <DialogHeader>
          <DialogTitle>Пакетный анализ документов</DialogTitle>
          <DialogDescription>
            Загрузите PDF / Word / Excel / CSV / текст / изображения / ZIP с медицинскими документами (макс. {MAX_FILES} файлов, до {MAX_TOTAL_MB} МБ суммарно).
            {modelChoice === "savant" && deidentified
              ? "Файлы анализирует SubQ Savant 1.5 (при отказе — запасные модели)"
              : "Файлы анализирует модель по умолчанию (при отказе — запасные модели)"} подпакетами по {subbatchSize} штук с финальной сводкой.
          </DialogDescription>
        </DialogHeader>

        {phase === "select" && (
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium">Задача для модели</label>
              <Textarea value={task} onChange={(e) => setTask(e.target.value)} className="min-h-[80px] mt-1" />
            </div>
            <div className="flex items-center gap-3">
              <label className="text-sm">Размер подпакета:</label>
              <Input type="number" min={1} max={15} value={subbatchSize}
                onChange={(e) => setSubbatchSize(Math.max(1, Math.min(15, Number(e.target.value) || 7)))}
                className="w-20" />
              <span className="text-xs text-muted-foreground">файлов за один запрос к модели</span>
            </div>
            <div className="rounded-md border border-border p-3 space-y-3">
              <div>
                <label className="flex items-start gap-2 text-sm cursor-pointer">
                  <Checkbox
                    className="mt-0.5"
                    checked={deidentified}
                    onCheckedChange={(v) => {
                      const on = v === true;
                      setDeidentified(on);
                      if (!on) setModelChoice("default");
                    }}
                  />
                  <span>Документы обезличены: нет ФИО, дат рождения, адресов, номеров карт — ни в тексте, ни в именах файлов</span>
                </label>
                <p className="text-xs text-muted-foreground mt-1 ml-6">
                  Savant и Snap могут хранить запросы до 60 дней; обе проверки и Savant доступны только для обезличенных документов
                </p>
              </div>
              <div className="flex items-center gap-3">
                <label className="text-sm" htmlFor="batch-model">Модель:</label>
                <select
                  id="batch-model"
                  className="h-9 px-3 rounded-md border border-input bg-background text-sm"
                  value={modelChoice}
                  onChange={(e) => setModelChoice(e.target.value === "savant" && deidentified ? "savant" : "default")}
                >
                  <option value="default">Как сейчас</option>
                  <option value="savant" disabled={!deidentified}>SubQ Savant 1.5</option>
                </select>
              </div>
            </div>
            <div
              className="border-2 border-dashed border-border rounded-lg p-6 text-center cursor-pointer hover:bg-accent/50 transition-colors"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); }}
              onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
            >
              <Upload className="w-8 h-8 mx-auto text-muted-foreground" />
              <p className="text-sm mt-2">Нажмите или перетащите файлы. PDF, Word, Excel, OpenOffice (odt/ods/odp), RTF, CSV, текст, изображения, ZIP.</p>

              <input ref={fileInputRef} type="file" multiple className="hidden"
                accept="application/pdf,image/*,.zip,application/zip,.doc,.docx,.xls,.xlsx,.csv,.txt,.odt,.ods,.odp,.rtf"
                onChange={(e) => addFiles(e.target.files)} />
            </div>
            {pending.length > 0 && (
              <div className="space-y-1 max-h-64 overflow-y-auto">
                {pending.map(p => (
                  <div key={p.localId} className="flex items-center gap-2 bg-muted/50 rounded px-2 py-1 text-sm">
                    {/\.zip$/i.test(p.file.name) ? <FileArchive className="w-4 h-4" />
                      : p.file.type.startsWith("image/") ? <ImageIcon className="w-4 h-4" />
                      : <FileText className="w-4 h-4" />}
                    <span className="flex-1 truncate">{p.file.name}</span>
                    <span className="text-xs text-muted-foreground">{(p.file.size / (1024 * 1024)).toFixed(1)} МБ</span>
                    <button onClick={() => removePending(p.localId)} className="hover:text-destructive"><X className="w-4 h-4" /></button>
                  </div>
                ))}
                <p className="text-xs text-muted-foreground">{pending.length} / {MAX_FILES} файлов</p>
              </div>
            )}
          </div>
        )}

        {(phase === "uploading" || phase === "analyzing" || phase === "done" || phase === "error") && (
          <div className="space-y-4">
            {(() => {
              const uploadedCount = pending.filter(p => p.uploadedPath).length;
              const uploadPct = pending.length ? Math.round((uploadedCount / pending.length) * 100) : 0;
              const displayPct = phase === "uploading" ? uploadPct : progressPct;
              return (
                <div>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="font-medium">
                      {phase === "uploading" && `Загрузка файлов: ${uploadedCount} из ${pending.length}`}
                      {phase === "analyzing" && `Анализ: ${activeBatch?.processed_files || 0} из ${activeBatch?.total_files || pending.length} файлов`}
                      {phase === "done" && "Готово"}
                      {phase === "error" && "Ошибка"}
                    </span>
                    <span className="text-muted-foreground">{displayPct}%</span>
                  </div>
                  <Progress value={displayPct} />
                </div>
              );
            })()}
            {(() => {
              const uploadedNames = (activeBatch?.file_paths || []).map(p => p.split("/").pop() || p);
              const rows = uploadedNames.length
                ? uploadedNames.map(name => ({ name, ok: true }))
                : pending.map(p => ({ name: p.file.name, ok: !!p.uploadedPath }));
              if (!rows.length) return null;
              return (
                <div className="border border-border rounded">
                  <div className="px-3 py-2 text-sm font-medium border-b border-border">
                    Загружено файлов: {rows.filter(r => r.ok).length} из {rows.length}
                  </div>
                  <div className="max-h-40 overflow-y-auto px-3 py-2 space-y-1">
                    {rows.map((r, i) => (
                      <div key={i} className="flex items-center gap-2 text-sm">
                        {r.ok
                          ? <CheckCircle2 className="w-3.5 h-3.5 text-green-600 shrink-0" />
                          : <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground shrink-0" />}
                        <span className="truncate">{r.name}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
            {phase === "error" && activeBatch?.error && (
              <div className="flex items-start gap-2 bg-destructive/10 text-destructive rounded p-3 text-sm">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <div>{friendlyError(activeBatch.error)}</div>
              </div>
            )}
            {activeBatch?.partial_results && activeBatch.partial_results.length > 0 && (
              <div className="text-xs text-muted-foreground space-y-1 max-h-40 overflow-y-auto">
                {activeBatch.partial_results.map((p, i) => (
                  <div key={i} className="flex items-center gap-2">
                    {p.error ? <AlertCircle className="w-3 h-3 text-destructive" /> : <CheckCircle2 className="w-3 h-3 text-green-600" />}
                    <span>Подпакет {i + 1} ({p.files.length} файлов): {p.error ? friendlyError(p.error) : "готово"}</span>
                  </div>
                ))}
              </div>
            )}
            {phase === "done" && snap && (() => {
              const s = snap.snap ?? {};
              const j = snap.jev ?? {};
              const subCount = Math.max(s.subbatches?.length ?? 0, j.subbatches?.length ?? 0);
              const Row = ({ title, cmp }: { title: string; cmp: { text: string; split: boolean } }) => (
                <div>
                  {title}: {cmp.text}
                  {cmp.split && <span className="ml-1 text-amber-700 dark:text-amber-400 font-medium">— мнения разошлись</span>}
                </div>
              );
              return (
                <div className="border border-border rounded px-3 py-2 text-sm space-y-1" data-testid="snap-check-block">
                  <div className="font-medium">Проверка Snap и Jev</div>
                  <div className="text-xs text-muted-foreground">Сверяет сводку с разборами, а не с исходными документами</div>
                  {s.reason === "too_large" && <div className="text-muted-foreground">Snap: слишком большой объём</div>}
                  {j.reason === "too_large" && <div className="text-muted-foreground">Jev: слишком большой объём</div>}
                  {snap.ok ? (
                    <>
                      {Array.from({ length: subCount }, (_, i) => {
                        const a = s.subbatches?.[i];
                        const b = j.subbatches?.[i];
                        const n = (a?.subbatch_index ?? b?.subbatch_index ?? i) + 1;
                        return (
                          <div key={i}>
                            <Row title={`Подпакет ${n}, срочность`} cmp={compareLabels(a?.urgency_label, b?.urgency_label)} />
                            <Row title={`Подпакет ${n}, нечитаемые файлы`} cmp={compareYesNo(a?.unreadable, b?.unreadable)} />
                          </div>
                        );
                      })}
                      <Row title="В сводке есть значения, даты, диагнозы или препараты, которых нет в разборах" cmp={compareYesNo(s.summary_unsupported, j.summary_unsupported)} />
                      <Row title="В сводке пропущены существенные отклонения из разборов" cmp={compareYesNo(s.summary_missed, j.summary_missed)} />
                    </>
                  ) : (
                    !(s.reason === "too_large" && j.reason === "too_large") && <div className="text-muted-foreground">Проверка недоступна</div>
                  )}
                </div>
              );
            })()}
            {activeBatch?.chain_log && activeBatch.chain_log.length > 0 && (
              <details className="text-xs border border-border rounded">
                <summary className="cursor-pointer px-3 py-2 font-medium select-none">
                  Журнал цепочки ({activeBatch.chain_log.length})
                </summary>
                <div className="max-h-56 overflow-y-auto px-3 py-2 space-y-1 font-mono">
                  {[...activeBatch.chain_log].slice(-200).map((e, i) => {
                    const stage = String(e.stage ?? "");
                    const danger = /error/i.test(stage);
                    const recovery = stage === "recovery_trigger";
                    return (
                      <div key={i} className={`flex gap-2 ${danger ? "text-destructive" : recovery ? "text-orange-600" : ""}`}>
                        <span className="text-muted-foreground shrink-0">
                          {e.ts ? new Date(e.ts).toLocaleTimeString("ru-RU", { hour12: false }) : "--:--:--"}
                        </span>
                        <span className="font-medium shrink-0">{stage}</span>
                        <span className="min-w-0 break-all">
                          {Object.entries(e)
                            .filter(([k]) => k !== "ts" && k !== "stage")
                            .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
                            .join(" ")}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </details>
            )}
          </div>
        )}


        <DialogFooter>
          {phase === "select" && (
            <Button onClick={startBatch} disabled={!pending.length || !task.trim()}>
              <Upload className="w-4 h-4 mr-1" /> Запустить анализ ({pending.length})
            </Button>
          )}
          {phase !== "select" && !uploading && (
            <Button variant="outline" onClick={reset}>Новый пакет</Button>
          )}
          {(phase === "uploading" || phase === "analyzing") && (
            <Button disabled><Loader2 className="w-4 h-4 mr-1 animate-spin" /> Обработка…</Button>
          )}
          {(phase === "done" || phase === "error") && (
            <Button onClick={() => onOpenChange(false)}>Закрыть</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
