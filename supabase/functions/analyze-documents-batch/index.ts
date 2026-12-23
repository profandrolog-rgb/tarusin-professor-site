// Batch document analyzer (chunked self-reinvocation).
// Input: { batchId: string, subbatchIndex?: number, phase?: "subbatch"|"final" }
//
// Pattern: each invocation processes exactly ONE subbatch (or the final
// synthesis) so a single edge-function lifetime never has to cover the
// whole pipeline. After finishing its slice, the function re-invokes
// itself for the next slice via fetch(...) inside EdgeRuntime.waitUntil.

import { createClient } from "npm:@supabase/supabase-js@2";
// автозамена снятых моделей на старшие
import "../_shared/modelSuccessor.ts";
import { requireRole } from "../_shared/requireRole.ts";
import { askSnap } from "../_shared/snapDecisions.ts";
import { attemptsForModel, isSubquadratic, maxTokensForModel, snapAllowed } from "./modelPlan.ts";
import { buildSnapCheck, summarizeSnapAnswers } from "./snapCheck.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const BUCKET = "chat-attachments";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL = "google/gemini-3-flash-preview";
const SIGNED_URL_TTL = 60 * 60; // 1 hour
const MAX_FILES = 50;

type FileRef = { path: string; name: string; ext: string };

function mimeFor(ext: string): { kind: "image" | "pdf" | "text"; mime: string } | null {
  const e = ext.toLowerCase();
  if (e === "pdf") return { kind: "pdf", mime: "application/pdf" };
  if (["png", "jpg", "jpeg", "webp", "gif", "heic"].includes(e)) {
    return { kind: "image", mime: e === "jpg" ? "image/jpeg" : `image/${e === "heic" ? "heic" : e}` };
  }
  if (["doc", "docx", "xls", "xlsx", "csv", "txt", "odt", "ods", "odp", "rtf"].includes(e)) {
    return { kind: "text", mime: "text/plain" };
  }
  return null;
}

const MAX_TEXT_CHARS = 200_000;

async function extractTextFromFile(ext: string, bytes: Uint8Array): Promise<string> {
  const e = ext.toLowerCase();
  if (e === "txt" || e === "csv") {
    return new TextDecoder("utf-8").decode(bytes);
  }
  if (e === "docx" || e === "doc") {
    const mammoth = await import("npm:mammoth@1.8.0");
    const res = await (mammoth.default ?? mammoth).extractRawText({
      buffer: bytes.slice().buffer as ArrayBuffer,
    });
    return res.value ?? "";
  }
  if (e === "xlsx" || e === "xls") {
    const XLSX = await import("npm:xlsx@0.18.5");
    const wb = (XLSX.default ?? XLSX).read(bytes, { type: "array" });
    const parts: string[] = [];
    for (const sheetName of wb.SheetNames) {
      const csv = (XLSX.default ?? XLSX).utils.sheet_to_csv(wb.Sheets[sheetName]);
      parts.push(`--- Лист: ${sheetName} ---\n${csv}`);
    }
    return parts.join("\n\n");
  }
  if (e === "rtf") {
    const raw = new TextDecoder("utf-8").decode(bytes);
    return raw
      .replace(/\\u(-?\d+) ?\??/g, (_m, n) => String.fromCharCode((parseInt(n, 10) + 65536) % 65536))
      .replace(/\\'([0-9a-fA-F]{2})/g, (_m, h) => new TextDecoder("windows-1251").decode(new Uint8Array([parseInt(h, 16)])))
      .replace(/\\[a-zA-Z]+-?\d* ?/g, " ")
      .replace(/[{}]/g, "")
      .replace(/[ \t]{2,}/g, " ");
  }
  if (e === "odt" || e === "ods" || e === "odp") {
    // OpenDocument = ZIP с content.xml; читаем текст из XML.
    const { unzipSync, strFromU8 } = await import("npm:fflate@0.8.2");
    const files = unzipSync(bytes);
    const xmlNames = Object.keys(files).filter((n) => n === "content.xml" || n === "styles.xml");
    const parts: string[] = [];
    for (const n of xmlNames) {
      const xml = strFromU8(files[n]);
      const textOnly = xml
        .replace(/<text:tab\/>/g, "\t")
        .replace(/<text:line-break\/>/g, "\n")
        .replace(/<\/(text:p|text:h|table:table-row)>/g, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
        .replace(/\n{3,}/g, "\n\n");
      if (textOnly.trim()) parts.push(textOnly);
    }
    return parts.join("\n\n");
  }
  return "";
}


function toBase64(bytes: Uint8Array): string {
  // chunked to avoid stack blow-up on large files
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function humanizeOpenRouterError(status: number, body: string): string {
  const lower = body.toLowerCase();
  if (status === 429 || lower.includes("rate limit")) return "Превышен лимит запросов к модели (429). Попробуйте через несколько минут.";
  if (status === 402 || lower.includes("insufficient") || lower.includes("credits")) return "Закончились кредиты у провайдера модели (402).";
  if (lower.includes("context_length") || lower.includes("maximum context")) return "Превышен контекст модели — слишком большой подпакет. Уменьшите subbatch_size.";
  if (lower.includes("unsupported") && (lower.includes("image") || lower.includes("file") || lower.includes("modality"))) return "Модель не поддерживает один из типов вложений.";
  return `Ошибка модели (${status}): ${body.slice(0, 400)}`;
}

function admin() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
}

async function logEvent(
  supabase: ReturnType<typeof admin>,
  batchId: string,
  entry: Record<string, unknown>,
) {
  try {
    console.log(`[batch ${batchId}]`, JSON.stringify(entry));
    await supabase.rpc("append_analysis_batch_log", { _batch_id: batchId, _entry: entry });
  } catch (e) {
    console.log(`[batch ${batchId}] log failed:`, (e as Error).message);
  }
}

function selfInvoke(body: Record<string, unknown>) {
  // Fire-and-forget call to ourselves with the service role so the next
  // subbatch (or final synthesis) runs in a fresh worker.
  const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/analyze-documents-batch`;
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
      "x-internal-chain": "1",
    },
    body: JSON.stringify(body),
  }).catch(() => undefined);
}


async function fetchSubbatchAnalysisAttempt(
  apiKey: string,
  supabase: ReturnType<typeof admin>,
  model: string,
  task: string,
  refs: FileRef[],
  subbatchIndex: number,
  totalSubbatches: number,
  deidentified: boolean,
): Promise<{ content: string; per_file_errors: { file: string; error: string }[] }> {
  // Savant хранит запросы: без отметки врача «обезличено» вызов запрещён.
  if (isSubquadratic(model) && !deidentified) throw new Error("Savant доступен только для обезличенных документов");
  const contentBlocks: any[] = [
    {
      type: "text",
      text:
        `Подпакет ${subbatchIndex + 1} из ${totalSubbatches}. Файлы (${refs.length}):\n` +
        refs.map((r, i) => `[${i + 1}] ${r.name}`).join("\n") +
        `\n\nЗадача:\n${task}\n\n` +
        `Для КАЖДОГО файла верни структурированный блок:\n` +
        `### [номер] имя_файла\n- Тип документа: ...\n- Ключевые показатели/факты: ...\n- Отклонения от нормы (если есть): ...\n- Дата (если читается): ...\n\n` +
        `Если конкретный файл не удалось прочитать или он пустой/повреждён — явно напиши "НЕ УДАЛОСЬ ПРОЧИТАТЬ" и причину, не выдумывай данные.`,
    },
  ];
  const per_file_errors: { file: string; error: string }[] = [];
  for (const r of refs) {
    const info = mimeFor(r.ext);
    if (!info) { per_file_errors.push({ file: r.name, error: "неподдерживаемый формат" }); continue; }
    // Download bytes from storage and inline as base64 data URL.
    const { data: blob, error: dErr } = await supabase.storage.from(BUCKET).download(r.path);
    if (dErr || !blob) {
      per_file_errors.push({ file: r.name, error: `не удалось скачать: ${dErr?.message || "unknown"}` });
      continue;
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (info.kind === "text") {
      try {
        const text = (await extractTextFromFile(r.ext, bytes)).trim();
        if (!text) { per_file_errors.push({ file: r.name, error: "пустой документ" }); continue; }
        contentBlocks.push({
          type: "text",
          text: `--- Содержимое файла: ${r.name} ---\n${text.slice(0, MAX_TEXT_CHARS)}`,
        });
      } catch (e) {
        per_file_errors.push({ file: r.name, error: `не удалось извлечь текст: ${(e as Error).message}` });
      }
      continue;
    }
    const dataUrl = `data:${info.mime};base64,${toBase64(bytes)}`;
    if (info.kind === "image") {
      contentBlocks.push({ type: "image_url", image_url: { url: dataUrl } });
    } else {
      contentBlocks.push({ type: "file", file: { filename: r.name, file_data: dataUrl } });
    }

  }

  const isVenice = model.startsWith("venice/");
  const realModel = isVenice ? model.slice("venice/".length) : model;
  const upstreamUrl = isVenice
    ? "https://api.venice.ai/api/v1/chat/completions"
    : OPENROUTER_URL;
  const effectiveKey = isVenice ? (Deno.env.get("VENICE_API_KEY") ?? "") : apiKey;
  if (isVenice && !effectiveKey) throw new Error("VENICE_API_KEY missing");

  const payload: Record<string, unknown> = {
    model: realModel,
    messages: [
      {
        role: "system",
        content:
          "Ты — клинический ассистент. Анализируешь медицинские документы (анализы, выписки, заключения). " +
          "Будь предметным, цифры приводи как есть, отмечай отклонения от референсных диапазонов. " +
          "Если в файле явно нет медицинской информации — напиши об этом одной строкой.",
      },
      { role: "user", content: contentBlocks },
    ],
    max_tokens: maxTokensForModel(model),
  };
  if (isVenice) payload.venice_parameters = { include_venice_system_prompt: false };

  const resp = await fetch(upstreamUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${effectiveKey}`,
      "Content-Type": "application/json",
      ...(isVenice ? {} : { "HTTP-Referer": "https://tarusin.pro", "X-Title": "Cabinet batch analyzer" }),
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const body = await resp.text().catch(() => "");
    throw new Error(humanizeOpenRouterError(resp.status, body));
  }
  const json = await resp.json();
  const content: string = json.choices?.[0]?.message?.content || "";
  // (per_file_errors was already declared above for download failures.)
  for (const r of refs) {
    const re = new RegExp(`###\\s*\\[\\d+\\][^\\n]*${r.name.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")}([\\s\\S]*?)(?=\\n###|$)`, "i");
    const m = content.match(re);
    if (m && /не удалось прочитать|невозможно прочитать|пуст\w*\s+файл/i.test(m[1])) {
      per_file_errors.push({ file: r.name, error: "Модель не смогла извлечь содержимое" });
    }
  }
  return { content, per_file_errors };
}

async function fetchSubbatchAnalysis(
  apiKey: string,
  supabase: ReturnType<typeof admin>,
  model: string,
  task: string,
  refs: FileRef[],
  subbatchIndex: number,
  totalSubbatches: number,
  deidentified: boolean,
): Promise<{ content: string; per_file_errors: { file: string; error: string }[]; used_model: string }> {
  let last = "unknown error";
  for (const attempt of attemptsForModel(model, deidentified)) {
    try {
      const result = await fetchSubbatchAnalysisAttempt(apiKey, supabase, attempt, task, refs, subbatchIndex, totalSubbatches, deidentified);
      return { ...result, used_model: attempt };
    } catch (e: any) {
      last = e?.message || String(e);
      console.error("[analyze-documents-batch] subbatch model failed", JSON.stringify({ requested: model, attempt, subbatchIndex, error: last.slice(0, 500) }));
    }
  }
  throw new Error(last);
}

async function processSubbatch(batchId: string, subbatchIndex: number, deidentified: boolean) {
  const supabase = admin();
  const apiKey = Deno.env.get("OPENROUTER_API_KEY");
  if (!apiKey) {
    await logEvent(supabase, batchId, { stage: "error", message: "OPENROUTER_API_KEY not configured" });
    await supabase.from("analysis_batches").update({ status: "error", error: "OPENROUTER_API_KEY not configured" }).eq("id", batchId);
    return;
  }

  const { data: batch } = await supabase.from("analysis_batches").select("*").eq("id", batchId).single();
  if (!batch) return;

  const files: string[] = Array.isArray(batch.file_paths) ? batch.file_paths : [];
  if (!files.length) {
    await logEvent(supabase, batchId, { stage: "error", message: "Список файлов пуст" });
    await supabase.from("analysis_batches").update({ status: "error", error: "Список файлов пуст" }).eq("id", batchId);
    return;
  }
  if (files.length > MAX_FILES) {
    await supabase.from("analysis_batches").update({ status: "error", error: `Слишком много файлов (макс ${MAX_FILES})` }).eq("id", batchId);
    return;
  }

  const subSize = Math.max(1, Math.min(15, batch.subbatch_size || 7));
  const model = batch.model || DEFAULT_MODEL;
  const task = (batch.task || "").trim();
  const subbatches: string[][] = [];
  for (let i = 0; i < files.length; i += subSize) subbatches.push(files.slice(i, i + subSize));

  // First subbatch — ensure status = processing.
  if (subbatchIndex === 0) {
    const initPartial: any[] = Array.isArray(batch.partial_results) ? batch.partial_results : [];
    await supabase.from("analysis_batches").update({
      status: "processing",
      processed_files: initPartial.length ? batch.processed_files : 0,
      partial_results: initPartial.length ? initPartial : [],
      error: null,
      total_files: files.length,
    }).eq("id", batchId);
  }

  await logEvent(supabase, batchId, {
    stage: "subbatch_start", subbatch_index: subbatchIndex, total_subbatches: subbatches.length,
    files_in_subbatch: subbatches[subbatchIndex]?.length ?? 0,
  });

  if (subbatchIndex >= subbatches.length) {
    await logEvent(supabase, batchId, { stage: "chain_to_final", reason: "subbatchIndex out of range" });
    // @ts-ignore EdgeRuntime in Supabase
    EdgeRuntime.waitUntil(selfInvoke({ batchId, phase: "final", deidentified }));
    return;
  }

  const existingPartial: any[] = Array.isArray(batch.partial_results) ? batch.partial_results : [];
  const alreadyDone = existingPartial.some((p: any) => p && p.subbatch_index === subbatchIndex && (p.content || p.error));
  if (alreadyDone) {
    await logEvent(supabase, batchId, { stage: "subbatch_skip_idempotent", subbatch_index: subbatchIndex });
  } else {
    const partial: any[] = existingPartial.filter((p: any) => p?.subbatch_index !== subbatchIndex);
    const group = subbatches[subbatchIndex];
    const refs: FileRef[] = group.map((path) => {
      const name = path.split("/").pop() || path;
      const ext = (name.split(".").pop() || "").toLowerCase();
      return { path, name, ext };
    });
    try {
      if (isSubquadratic(model) && !deidentified) {
        await logEvent(supabase, batchId, { stage: "savant_blocked", subbatch_index: subbatchIndex, reason: "нет отметки «обезличено»" });
      }
      await logEvent(supabase, batchId, {
        stage: "openrouter_call", subbatch_index: subbatchIndex, files: refs.length, model,
        ...(isSubquadratic(model) ? { attempts: attemptsForModel(model, deidentified) } : {}),
      });
      const { content, per_file_errors, used_model } = await fetchSubbatchAnalysis(apiKey, supabase, model, task, refs, subbatchIndex, subbatches.length, deidentified);
      await logEvent(supabase, batchId, {
        stage: "subbatch_done", subbatch_index: subbatchIndex,
        content_chars: content.length, per_file_errors: per_file_errors.length, used_model,
      });
      partial.push({ subbatch_index: subbatchIndex, files: refs.map(r => r.name), content, per_file_errors, used_model });
    } catch (e) {
      await logEvent(supabase, batchId, { stage: "subbatch_error", subbatch_index: subbatchIndex, message: (e as Error).message });
      partial.push({ subbatch_index: subbatchIndex, files: refs.map(r => r.name), error: (e as Error).message });
    }
    partial.sort((a, b) => (a.subbatch_index ?? 0) - (b.subbatch_index ?? 0));
    const processedIndices = new Set(partial.filter(p => p?.content || p?.error).map(p => p.subbatch_index));
    const processedFiles = Array.from(processedIndices).reduce((acc, idx) => acc + (subbatches[idx]?.length || 0), 0);
    await supabase.from("analysis_batches").update({
      partial_results: partial,
      processed_files: Math.min(files.length, processedFiles),
    }).eq("id", batchId);
  }

  const next = subbatchIndex + 1;
  const nextBody = next < subbatches.length
    ? { batchId, subbatchIndex: next, phase: "subbatch" as const, deidentified }
    : { batchId, phase: "final" as const, deidentified };
  await logEvent(supabase, batchId, { stage: "chain_next", next });
  // @ts-ignore EdgeRuntime in Supabase
  EdgeRuntime.waitUntil(selfInvoke(nextBody));
}

// Проверка Snap: только для обезличенных пакетов, не дольше 20 секунд,
// сбой никогда не мешает завершению. Результат — одна запись журнала.
async function runSnapCheck(
  supabase: ReturnType<typeof admin>,
  batchId: string,
  partial: any[],
  finalText: string,
) {
  try {
    const built = buildSnapCheck(partial, finalText);
    if (built.tooLarge) {
      await logEvent(supabase, batchId, {
        stage: "snap_check", ok: false, reason: "too_large",
        message: "слишком большой объём", estimated_tokens: built.estimatedTokens,
      });
      return;
    }
    const started = Date.now();
    const r = await askSnap({ state: built.state, questions: built.questions, timeoutMs: 20_000 });
    const ms = Date.now() - started;
    if (!r.ok) {
      await logEvent(supabase, batchId, { stage: "snap_check", ok: false, reason: "error", status: r.status, message: r.error.slice(0, 300), ms });
      return;
    }
    await logEvent(supabase, batchId, { stage: "snap_check", ok: true, ms, ...summarizeSnapAnswers(r.answers, partial) });
  } catch (e) {
    await logEvent(supabase, batchId, { stage: "snap_check", ok: false, reason: "error", message: (e as Error).message.slice(0, 300) });
  }
}

async function processFinal(batchId: string, deidentified: boolean) {
  const supabase = admin();
  const apiKey = Deno.env.get("OPENROUTER_API_KEY")!;
  const { data: batch } = await supabase.from("analysis_batches").select("*").eq("id", batchId).single();
  if (!batch) return;
  const partial: any[] = Array.isArray(batch.partial_results) ? batch.partial_results : [];
  const model = batch.model || DEFAULT_MODEL;
  const task = (batch.task || "").trim();
  await logEvent(supabase, batchId, { stage: "final_start", partial_count: partial.length });
  try {
    const combined = partial.map((p, i) => {
      if (p.error) return `## Подпакет ${i + 1} (${p.files?.length || 0} файлов): ОШИБКА\n${p.error}`;
      return `## Подпакет ${i + 1} (${p.files?.length || 0} файлов)\n${p.content}`;
    }).join("\n\n---\n\n");

    const finalPayload: Record<string, unknown> = {
      messages: [
        {
          role: "system",
          content:
            "Ты — клинический ассистент. На входе — структурированные разборы документов по подпакетам. " +
            "Собери ОДИН связный итоговый ответ для врача: " +
            "(1) сводная таблица ключевых показателей с динамикой по датам, " +
            "(2) явные отклонения и их клиническая значимость, " +
            "(3) противоречия между документами/заключениями (если есть), " +
            "(4) рекомендации по дообследованию (если показано). " +
            "Не выдумывай данные, опирайся только на присланные разборы.",
        },
        { role: "user", content: `Задача от врача:\n${task}\n\nРазборы по подпакетам:\n\n${combined}` },
      ],
    };
    let finalText = "";
    let usedFinalModel = model;
    let lastFinalError = "unknown error";
    if (isSubquadratic(model) && !deidentified) {
      await logEvent(supabase, batchId, { stage: "savant_blocked", phase: "final", reason: "нет отметки «обезличено»" });
    }
    for (const attempt of attemptsForModel(model, deidentified)) {
      if (isSubquadratic(attempt) && !deidentified) continue;
      const isVeniceFinal = attempt.startsWith("venice/");
      const realModelFinal = isVeniceFinal ? attempt.slice("venice/".length) : attempt;
      const finalUrl = isVeniceFinal ? "https://api.venice.ai/api/v1/chat/completions" : OPENROUTER_URL;
      const finalKey = isVeniceFinal ? (Deno.env.get("VENICE_API_KEY") ?? "") : apiKey;
      if (isVeniceFinal && !finalKey) { lastFinalError = "VENICE_API_KEY missing"; continue; }
      const payload = { ...finalPayload, model: realModelFinal, max_tokens: maxTokensForModel(attempt) } as Record<string, unknown>;
      if (isVeniceFinal) payload.venice_parameters = { include_venice_system_prompt: false };
      try {
        const finalResp = await fetch(finalUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${finalKey}`,
            "Content-Type": "application/json",
            ...(isVeniceFinal ? {} : { "HTTP-Referer": "https://tarusin.pro", "X-Title": "Cabinet batch analyzer (synthesis)" }),
          },
          body: JSON.stringify(payload),
        });
        if (!finalResp.ok) {
          const body = await finalResp.text().catch(() => "");
          throw new Error(humanizeOpenRouterError(finalResp.status, body));
        }
        const fj = await finalResp.json();
        finalText = fj.choices?.[0]?.message?.content || "";
        if (!finalText.trim()) throw new Error("Пустой ответ финального синтеза");
        usedFinalModel = attempt;
        break;
      } catch (e: any) {
        lastFinalError = e?.message || String(e);
        await logEvent(supabase, batchId, { stage: "final_model_fail", model: attempt, message: lastFinalError });
      }
    }
    if (!finalText.trim()) throw new Error(lastFinalError);
    if (snapAllowed(deidentified)) await runSnapCheck(supabase, batchId, partial, finalText);
    await supabase.from("analysis_batches").update({
      status: "done", final_result: finalText, partial_results: partial,
    }).eq("id", batchId);
    await logEvent(supabase, batchId, { stage: "final_done", chars: finalText.length, used_model: usedFinalModel });
  } catch (e) {
    await logEvent(supabase, batchId, { stage: "final_error", message: (e as Error).message });
    await supabase.from("analysis_batches").update({
      status: "error", error: `Финальный синтез: ${(e as Error).message}`, partial_results: partial,
    }).eq("id", batchId);
  }
}


Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  // Кабинет ИИ открыт только администратору — та же проверка на сервере
  // (служебный ключ backend тоже проходит).
  {
    const denied = await requireRole(req, ["admin"], corsHeaders);
    if (denied) return denied;
  }
  try {
    const body = await req.json().catch(() => ({}));
    const batchId: string | undefined = body.batchId;
    const phase: "subbatch" | "final" = body.phase || "subbatch";
    const subbatchIndex: number = typeof body.subbatchIndex === "number" ? body.subbatchIndex : 0;
    // Отметка врача «документы обезличены»: только явное true, передаётся по всей цепочке.
    const deidentified: boolean = body.deidentified === true;
    // Internal chain / cron recovery calls must present the service-role
    // key as Authorization — that proves they originated from us, not a
    // random client poking the batchId.
    const authHeader = req.headers.get("Authorization") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const isInternal = req.headers.get("x-internal-chain") === "1"
      && serviceKey.length > 0
      && authHeader === `Bearer ${serviceKey}`;

    if (typeof batchId !== "string") {
      return new Response(JSON.stringify({ error: "batchId required" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // External callers (client) must be the row owner.
    if (!isInternal) {
      const userClient = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        { global: { headers: { Authorization: authHeader } } },
      );
      const { data: { user } } = await userClient.auth.getUser();
      if (!user) return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      const { data: row } = await admin().from("analysis_batches").select("id, user_id").eq("id", batchId).maybeSingle();
      if (!row || row.user_id !== user.id) {
        return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }

    await logEvent(admin(), batchId, {
      stage: "invoke", origin: isInternal ? "internal" : "external",
      phase, subbatch_index: subbatchIndex,
      ...(deidentified ? { deidentified: true } : {}),
    });

    if (isInternal) {
      if (phase === "final") await processFinal(batchId, deidentified);
      else await processSubbatch(batchId, subbatchIndex, deidentified);
      return new Response(JSON.stringify({ ok: true, batchId, phase, subbatchIndex }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // @ts-ignore EdgeRuntime in Supabase
    EdgeRuntime.waitUntil(selfInvoke({ batchId, phase, subbatchIndex, deidentified }));
    return new Response(JSON.stringify({ ok: true, batchId, started: true, phase, subbatchIndex }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
