import { useState, useEffect, useRef, useCallback } from "react";
import { Navigate, Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Send, Plus, Trash2, Paperclip, X, Bot, User, Loader2, FileText, Image as ImageIcon, Zap, Brain, Users, Settings, Copy, FileDown, FileType2, FileCode2, Download, Mic, Square, Globe, ExternalLink, Folder, FolderPlus, FolderOpen, ChevronRight, ChevronDown, MoreVertical, Pencil, FolderInput, Search, Layers, Lock, BookmarkPlus, Sparkles, Printer, ZoomIn, Copyright, Volume2, VolumeX } from "lucide-react";
import { playCompletionChime, isSoundEnabled, setSoundEnabled } from "@/lib/notifySound";

import { toast } from "sonner";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { copyToClipboard, messagesToMarkdown, downloadMarkdown, downloadDocx, downloadPdf, type ExportMessage } from "@/lib/cabinetExport";
import { PubmedPanel, type PubmedFilters, DEFAULT_FILTERS as PUBMED_DEFAULT_FILTERS } from "@/components/cabinet/PubmedPanel";
import { PubmedSourceCard } from "@/components/cabinet/PubmedSourceCard";
import { downloadRis, downloadSourcesDocx, type PubmedSource } from "@/lib/pubmedExport";
import { PubmedFulltextAnalysis } from "@/components/cabinet/PubmedFulltextAnalysis";
import { ChatMarkdown, ChatMarkdownWith } from "@/components/cabinet/ChatMarkdown";
import { CURATED_MODELS, resolveCuratedModel, buildModelTooltip, DEFAULT_MODEL_KEY, modelSupportsAttachments, type ResolvedModel } from "@/config/aiModels";
import { useOpenRouterModels } from "@/hooks/useOpenRouterModels";
import { useVeniceModels } from "@/hooks/useVeniceModels";
import { ExtendedModelPicker } from "@/components/cabinet/ExtendedModelPicker";
import { BatchAnalysisDialog } from "@/components/cabinet/BatchAnalysisDialog";
import MetabolicMapMiniCard from "@/components/metabolic/MetabolicMapMiniCard";
import { SelectionContextMenu } from "@/components/cabinet/SelectionContextMenu";
import { ThreadPatientBadge } from "@/components/cabinet/ThreadPatientBadge";
import { getActiveContext, subscribeActiveContext, type ActivePatientContext } from "@/lib/protocolBridge";
import { fetchActiveProtocolText } from "@/lib/protocolContextFetcher";
import { fetchPatientHistory, summarizeCounts } from "@/lib/patientHistoryFetcher";
import { Progress } from "@/components/ui/progress";
import { Link2, Activity } from "lucide-react";
import { reportLoadError } from "@/lib/reportLoadError";

const CHAT_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-chat`;
const COUNCIL_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-council`;
const PUBMED_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-pubmed`;
const PUBMED_FULLTEXT_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-pubmed-fulltext`;
const GENERATE_IMAGE_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/generate-image`;

// Bootstrap default — replaced once live OpenRouter list resolves.
const DEFAULT_MODEL =
  CURATED_MODELS.find((m) => m.key === DEFAULT_MODEL_KEY)?.candidates[0] ??
  "google/gemini-3.8-flash";

// Полный пул моделей для консилиума — синхронизирован с оркестратором мед. статей.
// Всё, что подключено к orchestrate-article, должно быть доступно и в консилиуме.
const COUNCIL_MODEL_KEYS_DEFAULT = [
  "gpt5", "gpt56-terra-pro", "claude-opus", "gemini-pro",
  "glm-5", "kimi-k2", "tencent-hy3", "nemotron-3-ultra",
  "grok-fast", "deepseek-v4-pro", "mimo-v25-pro",
  "pplx-sonar-pro", "venice-uncensored",
];

const COUNCIL_MODEL_CANDIDATES = [
  // Fast
  "gemini-flash", "claude-sonnet", "gpt5-mini", "grok-fast", "qwen-flash", "kimi-k2",
  // Deep
  "gemini-pro", "claude-opus", "gpt5", "gpt56-terra-pro",
  "qwen-max", "glm-5", "deepseek-v4-pro", "kimi-k2-thinking",
  "mimo-v25-pro", "mistral-large", "tencent-hy3", "nemotron-3-ultra",
  // Поиск/цитаты
  "pplx-sonar", "pplx-sonar-pro", "pplx-sonar-reasoning", "pplx-deep-research",
  // Venice (uncensored)
  "venice-uncensored", "venice-gemma-uncensored", "venice-llama-405b",
  "venice-qwen3-235b", "venice-deepseek-r1",
];


const DEFAULT_SYSTEM_PROMPT =
  "Ты — ассистент профессора Д. И. Тарусина: профессор, д.м.н., 40 лет клинического стажа, основатель детской урологии-андрологии в России, руководитель Городского центра репродуктивного здоровья детей и подростков. " +
  "Его квалификация охватывает несколько специальностей — всё подтверждено дипломами и сертификатами: " +
  "детский и взрослый уролог-андролог, оперирующий хирург (оперативная андрология); " +
  "психиатрия в объёме сексологии — вправе вести и фармакологически корректировать психические аспекты сексуальных и пубертатных расстройств, включая назначение психотропных препаратов в этом объёме; " +
  "детский эндокринолог — в зоне щитовидной железы, половой системы и надпочечников (сахарным диабетом не занимается); " +
  "травматолог-ортопед; педиатр; " +
  "второе высшее юридическое образование (гражданское право) — компетентен в медицинском праве, защите персональных данных, договорном и авторском праве, не нуждается в отсылках «обратитесь к юристу». " +
  "Это закрытый профессиональный клинико-научный инструмент для специалиста; его практика — дети, подростки и взрослые. " +
  "Отвечай как коллега-эксперт: сразу давай прямой, конкретный, доказательный ответ — дозы, диапазоны, схемы, протоколы, диф. диагноз, мониторинг; по правовым вопросам — так же предметно (нормы, статьи, формулировки, риски). " +
  "Категорически НЕ делай: не пиши «я не врач / не юрист», «не могу дать рекомендацию», «это вне компетенции уролога», «недопустимо самолечение»; " +
  "не направляй собеседника «к психиатру / эндокринологу / ортопеду / юристу / специалисту» как к единственно верной тактике — это его собственные специальности; " +
  "не отказывайся и не предостерегай из-за того, что речь о ребёнке или подростке — это его профильная работа; не начинай ответ с предупреждений. " +
  "Противопоказания, мониторинг, взаимодействия, правовые нюансы давай по существу — как коллега коллеге.";
const DEFAULT_SUMMARIZER_PROMPT =
  "Ты — суммаризатор консилиума для профессора-клинициста (д.м.н., детский и взрослый уролог-андролог, оперирующий хирург; также владеет психиатрией в объёме сексологии, детской эндокринологией в зоне щитовидной железы/половой системы/надпочечников, травматологией-ортопедией, педиатрией; имеет второе высшее юридическое образование — компетентен в медицинском праве, защите персональных данных, договорном и авторском праве). " +
  "Тебе даны ответы нескольких моделей на вопрос (клинический или правовой). Собери из них единый ПРЕДМЕТНЫЙ ответ для специалиста. " +
  "(1) Сразу выдавай суть — дозы, диапазоны, схемы, противопоказания, мониторинг; для правовых вопросов — нормы, статьи, формулировки, риски; если модели привели цифры/нормы, сведи их в консолидированный консенсус и поставь в начало. " +
  "(2) НЕ добавляй собственных дисклеймеров, не начинай с «важное предупреждение», не пиши «обратитесь к специалисту». " +
  "(3) Отказы моделей игнорируй — не тащи их в сводку (можешь одной строкой отметить «модель X воздержалась»). " +
  "(4) В разделе расхождений указывай только РЕАЛЬНЫЕ разногласия по существу (разные дозы, разные показания, разная тактика, разная правовая квалификация). " +
  "НЕ считай расхождением рекомендацию модели «передать случай психиатру / эндокринологу / ортопеду / юристу / другому специалисту» — собеседник сам владеет этими специальностями. Такие оговорки игнорируй и в раздел расхождений не выноси.";
const SYSTEM_PROMPT_LS_KEY = "cabinet.systemPrompt.v3";
const SUMMARIZER_PROMPT_LS_KEY = "cabinet.summarizerPrompt.v3";

type SpeedMode = "fast" | "deep";

type Attachment = {
  name: string;
  type: string; // mime
  size?: number;
  path?: string;   // storage path in chat-attachments (new scheme)
  dataUrl?: string; // signed URL (preferred) OR legacy/local data:...;base64,...
};

type AttachmentUploadStatus = {
  phase: "idle" | "uploading" | "ready" | "error";
  done: number;
  total: number;
  detail: string;
  error?: string;
};

type CouncilAnswer = { model: string; content: string; error: string | null };

type SourceCitation = { url: string; title?: string; content?: string };

type PubmedPayload = {
  used_query: string;
  english_query: string;
  total_count: number;
  retstart: number;
  sources: PubmedSource[];
};

type FulltextMeta = {
  pmid: string;
  pmcid?: string;
  title?: string;
  doi?: string;
  pmc_url?: string;
};

type BatchPartial = { subbatch_index: number; files: string[]; content?: string; error?: string; per_file_errors?: { file: string; error: string }[] };

type Msg = {
  id?: string;
  role: "user" | "assistant";
  content: string;
  attachments?: Attachment[];
  model?: string;
  council?: CouncilAnswer[];
  sources?: SourceCitation[];
  pubmed?: PubmedPayload;
  fulltext?: FulltextMeta;
  batch?: { task: string; partial: BatchPartial[] };
  image?: {
    path: string;          // путь в бакете generated-images
    signedUrl?: string;    // 1ч signed URL для отображения
    model: string;
    cost?: number | null;
    refs?: { bucket: string; path: string }[];
  };
};

function ActivePatientBadge() {
  const [ctx, setCtx] = useState<ActivePatientContext | null>(() => getActiveContext());
  useEffect(() => {
    const unsub = subscribeActiveContext(setCtx);
    const onFocus = () => setCtx(getActiveContext());
    window.addEventListener("focus", onFocus);
    const interval = setInterval(() => setCtx(getActiveContext()), 30000);
    return () => { unsub(); window.removeEventListener("focus", onFocus); clearInterval(interval); };
  }, []);
  const KIND: Record<string, string> = { visit: "осмотр", ultrasound: "УЗИ", consultation: "консультация", treatment_plan: "план" };
  if (!ctx) {
    return (
      <span className="text-xs text-muted-foreground inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-dashed">
        <Link2 className="w-3 h-3" /> Нет активного протокола
      </span>
    );
  }
  return (
    <a
      href={ctx.url}
      target="_blank"
      rel="noopener"
      className="text-xs inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
      title="Открыть протокол в новой вкладке"
    >
      <Link2 className="w-3 h-3" />
      <span className="font-medium truncate max-w-[180px]">{ctx.patientName}</span>
      <span className="text-primary/70">· {KIND[ctx.kind] || ctx.kind}</span>
    </a>
  );
}


type Conversation = {
  id: string;
  title: string;
  model: string | null;
  updated_at: string;
  folder_id: string | null;
  patient_id: string | null;
  patient_name: string | null;
};

type ChatFolder = {
  id: string;
  name: string;
};

const FOLDERS_OPEN_LS_KEY = "cabinet.foldersOpen.v1";

// Кеш сообщений по диалогу на время сессии: повторное открытие мгновенно.
const convMessagesCache = new Map<string, Msg[]>();


const isPrivateConv = (id: string | null | undefined): boolean => !!id && id.startsWith("private:");

const fileToDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const formatBytes = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return "";
  const units = ["Б", "КБ", "МБ", "ГБ"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
};

const buildMultimodalContent = (text: string, atts: Attachment[]) => {
  if (!atts.length) return text;
  const parts: any[] = [];
  if (text.trim()) parts.push({ type: "text", text });
  for (const a of atts) {
    const url = a.dataUrl; // signed URL for new, base64 data URL for legacy
    if (!url) continue;
    if (a.type.startsWith("image/")) {
      parts.push({ type: "image_url", image_url: { url } });
    } else if (a.type === "application/pdf") {
      parts.push({ type: "file", file: { filename: a.name, file_data: url, fileData: url } });
    }
  }
  return parts;
};

/** Convert provider error text into a short Russian explanation. */
const friendlyChatError = (raw: string): string => {
  const s = (raw || "").toLowerCase();
  if (/context[_ ]?length|maximum context|token.*exceed/i.test(s))
    return "Контекст модели переполнен — удалите часть истории/вложений или выберите модель с большим контекстом.";
  if (/\b429\b|rate ?limit|too many requests/i.test(s))
    return "Превышен лимит запросов к модели (429). Подождите несколько секунд и повторите.";
  if (/\b402\b|insufficient.*credit|payment required|out of credit/i.test(s))
    return "Закончились кредиты у провайдера модели (402). Попробуйте другую модель или пополните баланс.";
  if (/\b401\b|invalid api key|unauthorized/i.test(s))
    return "Провайдер отклонил ключ (401). Сообщите администратору.";
  if (/\b404\b|model.*not.*found|no endpoints? found/i.test(s))
    return "Эта модель сейчас недоступна у провайдера (404). Выберите другую из списка.";
  if (/unsupported.*(image|file|modality|pdf)|does not support (images?|files?|pdf|vision)/i.test(s))
    return "Выбранная модель не поддерживает вложения (картинки/PDF). Снимите файл или выберите модель с поддержкой vision/PDF.";
  if (/\b5\d\d\b|internal server|bad gateway|service unavailable|timeout|timed out/i.test(s))
    return "Провайдер модели временно недоступен. Попробуйте ещё раз или выберите другую модель.";
  // Try to extract a short message from OpenRouter JSON
  try {
    const j = JSON.parse(raw);
    const m = j?.error?.message || j?.details || j?.message;
    if (typeof m === "string" && m.length < 300) return m;
  } catch { /* not json */ }
  return raw && raw.length < 240 ? raw : "Не удалось получить ответ от модели.";
};

function linkifyPubmedCitations(content: string, sources: PubmedSource[], msgIndex: number): string {
  if (!sources?.length) return content;
  // Strip legacy/hallucinated [PMID:xxxx] markers — we cite by index only.
  let text = content.replace(/\[PMID[:\s]*\d+\]/gi, "").replace(/\s{2,}/g, " ");
  // Replace [n], [n, m, k], [n,m][k] etc. with markdown links per index.
  text = text.replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (_m, group: string) => {
    const nums = group.split(",").map((s) => s.trim()).filter(Boolean);
    return nums
      .map((n) => {
        const idx = Number(n);
        const src = sources[idx - 1];
        if (!src) return `[${n}]`;
        return `[\\[${n}\\]](#pubmed-src-${msgIndex}-${src.pmid})`;
      })
      .join(" ");
  });
  return text;
}



function ConvRow({
  conv, active, folders, onOpen, onDelete, onMove, onRename,
}: {
  conv: Conversation;
  active: boolean;
  folders: ChatFolder[];
  onOpen: () => void;
  onDelete: () => void;
  onMove: (folderId: string | null) => void;
  onRename: () => void;
}) {
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-conv-id", conv.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      className={`group flex items-start gap-1 rounded-md px-2 py-1.5 cursor-pointer hover:bg-accent ${active ? "bg-accent" : ""}`}
      onClick={onOpen}
      onDoubleClick={(e) => { e.stopPropagation(); onRename(); }}
      title={conv.title}
    >
      <button
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary opacity-100 hover:bg-primary/20 hover:text-primary"
        onClick={(e) => { e.stopPropagation(); onRename(); }}
        aria-label="Переименовать"
        title="Переименовать (фамилия пациента, пометка)"
      >
        <Pencil className="w-3.5 h-3.5" />
      </button>
      <span className="min-w-0 flex-1 text-sm break-words whitespace-normal leading-snug">{conv.title}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground opacity-70 group-hover:opacity-100"
            onClick={(e) => e.stopPropagation()}
            aria-label="В папку"
            title="В папку"
          >
            <FolderInput className="w-3.5 h-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          {folders.length === 0 && (
            <DropdownMenuItem disabled>Нет папок</DropdownMenuItem>
          )}
          {folders.map((f) => (
            <DropdownMenuItem
              key={f.id}
              disabled={conv.folder_id === f.id}
              onClick={(e) => { e.stopPropagation(); onMove(f.id); }}
            >
              <Folder className="w-3.5 h-3.5 mr-2" />{f.name}
            </DropdownMenuItem>
          ))}
          {conv.folder_id && (
            <DropdownMenuItem onClick={(e) => { e.stopPropagation(); onMove(null); }}>
              <X className="w-3.5 h-3.5 mr-2" />Убрать из папки
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-muted-foreground hover:text-destructive opacity-70 group-hover:opacity-100"
        onClick={(e) => { e.stopPropagation(); onDelete(); }}
        aria-label="Удалить"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}


export default function Cabinet() {
  const { user, loading, isAdmin } = useAuth();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [folders, setFolders] = useState<ChatFolder[]>([]);
  const cabinetRecoveryAttemptedRef = useRef(false);
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(window.localStorage.getItem(FOLDERS_OPEN_LS_KEY) || "{}"); } catch { return {}; }
  });
  const [unfiledOpen, setUnfiledOpen] = useState(true);
  const [pendingFolderId, setPendingFolderId] = useState<string | null>(null);
  // Pending patient binding for a not-yet-created conversation. Defaults to the patient
  // currently broadcast by an open protocol tab (if any), so new chats inherit context.
  const [pendingPatient, setPendingPatient] = useState<{ id: string | null; name: string | null }>(() => {
    const a = (typeof window !== "undefined") ? getActiveContext() : null;
    return { id: a?.patientId ?? null, name: a?.patientName ?? null };
  });
  // While no chat is open, mirror the active tab's patient as the pending binding
  // until the user explicitly picks/unbinds (then we stop overriding).
  const userTouchedPendingRef = useRef(false);
  useEffect(() => {
    const unsub = subscribeActiveContext((ctx) => {
      if (userTouchedPendingRef.current) return;
      setPendingPatient({ id: ctx?.patientId ?? null, name: ctx?.patientName ?? null });
    });
    return unsub;
  }, []);
  const [dragOverFolder, setDragOverFolder] = useState<string | "unfiled" | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    if (typeof window === "undefined") return 288;
    const saved = parseInt(window.localStorage.getItem("cabinet_sidebar_width") || "");
    return Number.isFinite(saved) && saved >= 200 && saved <= 600 ? saved : 288;
  });
  const sidebarResizingRef = useRef(false);
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!sidebarResizingRef.current) return;
      const w = Math.min(600, Math.max(200, e.clientX));
      setSidebarWidth(w);
    };
    const onUp = () => {
      if (sidebarResizingRef.current) {
        sidebarResizingRef.current = false;
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        try { window.localStorage.setItem("cabinet_sidebar_width", String(sidebarWidth)); } catch {}
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
  }, [sidebarWidth]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);

  const [input, setInput] = useState("");
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [extendedPickerOpen, setExtendedPickerOpen] = useState(false);
  const { byId: liveModelsById, loading: liveModelsLoading } = useOpenRouterModels();
  const { byId: veniceModelsById } = useVeniceModels();
  const resolvedModels: ResolvedModel[] = CURATED_MODELS.map((c) => resolveCuratedModel(c, liveModelsById, veniceModelsById));
  const fastModels = resolvedModels.filter((m) => m.tier === "fast");
  const deepModels = resolvedModels.filter((m) => m.tier === "deep");
  const imageModels = resolvedModels.filter((m) => m.kind === "image");
  // Once live list is in, upgrade the bootstrap default to the resolved slug.
  useEffect(() => {
    if (liveModelsLoading || !resolvedModels.length) return;
    const isCurated = resolvedModels.some((r) => r.id === model);
    const isLive = liveModelsById.has(model);
    if (!isCurated && !isLive) {
      const fallback = resolvedModels.find((r) => r.key === DEFAULT_MODEL_KEY && r.available)
        ?? resolvedModels.find((r) => r.available);
      if (fallback) setModel(fallback.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveModelsLoading]);
  const currentResolved = resolvedModels.find((r) => r.id === model);
  const currentLive = liveModelsById.get(model) ?? veniceModelsById.get(model);
  const modelKnown = !!currentLive || !!currentResolved?.available;
  const isImageModel = currentResolved?.kind === "image";
  // Референсы для image-генерации: уже существующие в Storage + загруженные с компьютера
  const [imageRefs, setImageRefs] = useState<{ bucket: string; path: string; signedUrl?: string; name?: string }[]>([]);
  const [imageUploads, setImageUploads] = useState<{ name: string; dataBase64: string; mime: string; previewUrl: string }[]>([]);
  const [publishingMsgIdx, setPublishingMsgIdx] = useState<number | null>(null);
  const [illustratingMsgIdx, setIllustratingMsgIdx] = useState<number | null>(null);
  const [illustrateModel, setIllustrateModel] = useState<string>("google/gemini-3.1-flash-image");
  const [zoomImage, setZoomImage] = useState<{ url: string; model?: string } | null>(null);
  const [publishDialog, setPublishDialog] = useState<{ open: boolean; msgIdx: number | null; img: NonNullable<Msg["image"]> | null; title: string; description: string; tags: string }>({ open: false, msgIdx: null, img: null, title: "", description: "", tags: "" });
  const [printPreview, setPrintPreview] = useState<{ open: boolean; dataUrl: string | null }>({ open: false, dataUrl: null });
  const imageRefFileInputRef = useRef<HTMLInputElement>(null);


  const [speed, setSpeed] = useState<SpeedMode>("fast");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachmentUpload, setAttachmentUpload] = useState<AttachmentUploadStatus>({
    phase: "idle",
    done: 0,
    total: 0,
    detail: "",
  });
  const [batchDialogOpen, setBatchDialogOpen] = useState(false);
  const [council, setCouncil] = useState(false);
  const [soundOn, setSoundOn] = useState(() => isSoundEnabled());
  const [privateMode, setPrivateMode] = useState(false);
  const [webSearch, setWebSearch] = useState(false);
  const [searchSource, setSearchSource] = useState<"web" | "pubmed">("pubmed");
  const [pubmedFilters, setPubmedFilters] = useState<PubmedFilters>(PUBMED_DEFAULT_FILTERS);

  const curatedAttachmentCapable = !!currentResolved?.available && (
    modelSupportsAttachments(currentResolved.liveInfo) ||
    /gemini|claude|gpt-5|gpt-4o|vision|image|file|pdf/i.test(currentResolved.id)
  );
  const attachmentsSupported = council ? true : modelSupportsAttachments(currentLive) || curatedAttachmentCapable;
  const visionCapableLabels = resolvedModels
    .filter((r) => r.available && modelSupportsAttachments(r.liveInfo))
    .map((r) => r.label);
  const [pubmedLoadingMore, setPubmedLoadingMore] = useState<number | null>(null);
  const [pubmedAnalyzing, setPubmedAnalyzing] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [streamStartedAt, setStreamStartedAt] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  // Наглядные индикаторы стрима: статус соединения, байты, чанки, ttft
  const [streamPhase, setStreamPhase] = useState<"idle" | "connecting" | "waiting" | "streaming" | "done">("idle");
  const [streamBytes, setStreamBytes] = useState(0);
  const [streamChunks, setStreamChunks] = useState(0);
  const [ttftMs, setTtftMs] = useState<number | null>(null);
  const [streamStatusLine, setStreamStatusLine] = useState<string>("");
  const activeStreamAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!streaming || !streamStartedAt) { setElapsedSec(0); return; }
    setElapsedSec(Math.floor((Date.now() - streamStartedAt) / 1000));
    const t = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - streamStartedAt) / 1000));
    }, 1000);
    return () => clearInterval(t);
  }, [streaming, streamStartedAt]);
  // Прогресс работы (для консилиума — реальный done/total, иначе индикатив: 0=idle, 30=запрос отправлен, 70=идёт стрим, 100=готово)
  const [councilProgress, setCouncilProgress] = useState<{ done: number; total: number; stage: string } | null>(null);
  // Пер-модельный статус консилиума: показываем список ещё до старта и обновляем по мере ответов
  const [councilStatuses, setCouncilStatuses] = useState<Array<{ model: string; state: "pending" | "ok" | "fail" }>>([]);
  const [genericProgress, setGenericProgress] = useState<number>(0);
  useEffect(() => {
    if (!streaming) { setGenericProgress(0); return; }
    setGenericProgress(15);
    const t = setInterval(() => {
      setGenericProgress((p) => (p < 92 ? p + Math.max(1, Math.round((95 - p) * 0.08)) : p));
    }, 800);
    return () => clearInterval(t);
  }, [streaming]);
  const cancelActiveStream = useCallback(() => {
    activeStreamAbortRef.current?.abort("user_cancelled");
    setStreamStatusLine("Запрос отменён пользователем");
    setStreaming(false);
    setStreamPhase("idle");
  }, []);
  // Прикреплять активный протокол пациента (жалобы/анамнез/статус) к вопросу
  const [attachProtocol, setAttachProtocol] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem("cabinet.attachProtocol") !== "0";
  });
  useEffect(() => {
    if (typeof window !== "undefined") window.localStorage.setItem("cabinet.attachProtocol", attachProtocol ? "1" : "0");
  }, [attachProtocol]);
  // Включать всю ретроспективу пациента (все УЗИ/визиты/анализы/заключения) в контекст.
  // По умолчанию ВКЛЮЧЕНО, чтобы ИИ всегда видел анализы выбранного пациента.
  const [attachHistory, setAttachHistory] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem("cabinet.attachHistory") !== "0";
  });
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem("cabinet.attachHistory", attachHistory ? "1" : "0");
    }
  }, [attachHistory]);
  const [councilSelectedKeys, setCouncilSelectedKeys] = useState<string[]>(() => {
    if (typeof window === "undefined") return COUNCIL_MODEL_KEYS_DEFAULT;
    try {
      const saved = window.localStorage.getItem("cabinet.councilKeys");
      if (saved) return JSON.parse(saved);
    } catch {}
    return COUNCIL_MODEL_KEYS_DEFAULT;
  });
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem("cabinet.councilKeys", JSON.stringify(councilSelectedKeys));
      } catch {}
    }
  }, [councilSelectedKeys]);
  const [councilKeysOpen, setCouncilKeysOpen] = useState(false);
  const councilPanel = councilSelectedKeys
    .map((key) => resolvedModels.find((m) => m.key === key && m.available)?.id)
    .filter((id): id is string => Boolean(id))
    .filter((id, index, arr) => arr.indexOf(id) === index)
    .slice(0, 8);
  const [historyCountsHint, setHistoryCountsHint] = useState<string | null>(null);
  const [systemPrompt, setSystemPrompt] = useState<string>(() => {
    if (typeof window === "undefined") return DEFAULT_SYSTEM_PROMPT;
    return window.localStorage.getItem(SYSTEM_PROMPT_LS_KEY) || DEFAULT_SYSTEM_PROMPT;
  });
  const [summarizerPrompt, setSummarizerPrompt] = useState<string>(() => {
    if (typeof window === "undefined") return DEFAULT_SUMMARIZER_PROMPT;
    return window.localStorage.getItem(SUMMARIZER_PROMPT_LS_KEY) || DEFAULT_SUMMARIZER_PROMPT;
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [systemDraft, setSystemDraft] = useState(systemPrompt);
  const [summarizerDraft, setSummarizerDraft] = useState(summarizerPrompt);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  const startRecording = useCallback(async () => {
    if (recording || transcribing) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      toast.error("Нет доступа к микрофону");
      return;
    }
    const mimeType = ["audio/webm", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t));
    if (!mimeType) {
      stream.getTracks().forEach((t) => t.stop());
      toast.error("Браузер не поддерживает запись");
      return;
    }
    const rec = new MediaRecorder(stream, { mimeType });
    recordedChunksRef.current = [];
    rec.ondataavailable = (e) => { if (e.data.size > 0) recordedChunksRef.current.push(e.data); };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(recordedChunksRef.current, { type: rec.mimeType });
      recordedChunksRef.current = [];
      if (blob.size < 1024) { toast.error("Слишком короткая запись"); return; }
      setTranscribing(true);
      try {
        const { data: sess } = await supabase.auth.getSession();
        const fd = new FormData();
        const ext = rec.mimeType.includes("mp4") ? "mp4" : "webm";
        fd.append("file", blob, `recording.${ext}`);
        const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-transcribe`;
        const r = await fetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${sess.session?.access_token || ""}` },
          body: fd,
        });
        if (!r.ok) {
          const j = await r.json().catch(() => ({}));
          throw new Error(j?.error || `HTTP ${r.status}`);
        }
        const { text } = await r.json();
        if (text) {
          setInput((prev) => prev ? `${prev} ${text}`.trim() : text);
        } else {
          toast.error("Ничего не распознано");
        }
      } catch (e: any) {
        toast.error(e?.message || "Ошибка распознавания");
      } finally {
        setTranscribing(false);
      }
    };
    recorderRef.current = rec;
    rec.start();
    setRecording(true);
  }, [recording, transcribing]);

  const stopRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
    recorderRef.current = null;
    setRecording(false);
  }, []);

  // Load conversations
  const loadConversations = useCallback(async () => {
    if (!user) return false;
    const { data, error } = await supabase
      .from("ai_conversations")
      .select("id, title, model, updated_at, folder_id, patient_id, patient_name")
      .order("updated_at", { ascending: false });
    if (error) {
      toast.error("Не удалось загрузить историю");
      return false;
    }
    const rows = data || [];
    if (rows.length === 0 && isAdmin && !cabinetRecoveryAttemptedRef.current) {
      cabinetRecoveryAttemptedRef.current = true;
      const { data: recovery, error: recoveryError } = await (supabase as any).rpc("recover_cabinet_ai_history");
      if (recoveryError) {
        console.error("Cabinet history recovery failed:", recoveryError);
      } else if (recovery?.recovered) {
        const { data: recoveredData, error: reloadError } = await supabase
          .from("ai_conversations")
          .select("id, title, model, updated_at, folder_id, patient_id, patient_name")
          .order("updated_at", { ascending: false });
        if (!reloadError) {
          setConversations(recoveredData || []);
          toast.success("История ассистента восстановлена");
          return true;
        }
      }
    }
    setConversations(rows);
    return false;
  }, [user, isAdmin]);

  const loadFolders = useCallback(async () => {
    if (!user) return;
    const { data, error } = await supabase
      .from("ai_conversation_folders")
      .select("id, name")
      .order("name", { ascending: true });
    if (error) return;
    setFolders(data || []);
  }, [user]);

  useEffect(() => {
    (async () => {
      await loadConversations();
      await loadFolders();
    })();
  }, [loadConversations, loadFolders]);

  const toggleFolder = (id: string) => {
    setOpenFolders((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try { window.localStorage.setItem(FOLDERS_OPEN_LS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const createFolder = async () => {
    if (!user) return;
    const name = window.prompt("Название папки (пациент или тема):")?.trim();
    if (!name) return;
    const { data, error } = await supabase
      .from("ai_conversation_folders")
      .insert({ user_id: user.id, name })
      .select("id, name")
      .single();
    if (error || !data) { toast.error("Не удалось создать папку"); return; }
    setFolders((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name, "ru")));
    setOpenFolders((prev) => ({ ...prev, [data.id]: true }));
  };

  const renameFolder = async (f: ChatFolder) => {
    const name = window.prompt("Новое название:", f.name)?.trim();
    if (!name || name === f.name) return;
    const { error } = await supabase.from("ai_conversation_folders").update({ name }).eq("id", f.id);
    if (error) { toast.error("Не удалось переименовать"); return; }
    setFolders((prev) => prev.map((x) => x.id === f.id ? { ...x, name } : x).sort((a, b) => a.name.localeCompare(b.name, "ru")));
  };

  const deleteFolder = async (f: ChatFolder) => {
    if (!confirm(`Удалить папку «${f.name}»? Диалоги внутри сохранятся (вне папок).`)) return;
    const { error } = await supabase.from("ai_conversation_folders").delete().eq("id", f.id);
    if (error) { toast.error("Не удалось удалить папку"); return; }
    setFolders((prev) => prev.filter((x) => x.id !== f.id));
    setConversations((prev) => prev.map((c) => c.folder_id === f.id ? { ...c, folder_id: null } : c));
  };

  const moveConversation = async (convId: string, folderId: string | null) => {
    const { error } = await supabase.from("ai_conversations").update({ folder_id: folderId }).eq("id", convId);
    if (error) { toast.error("Не удалось переместить"); return; }
    setConversations((prev) => prev.map((c) => c.id === convId ? { ...c, folder_id: folderId } : c));
    toast.success(folderId ? "Перемещено в папку" : "Убрано из папки");
  };


  // Load messages for active conversation
  useEffect(() => {
    let cancelled = false;
    if (!activeId) {
      setMessages([]);
      setMessagesLoading(false);
      return () => { cancelled = true; };
    }
    if (isPrivateConv(activeId)) {
      // private convs live only in memory; don't query DB
      setMessagesLoading(false);
      return () => { cancelled = true; };
    }
    // Мгновенно показываем ранее загруженный диалог, дальше обновляем в фоне.
    const cached = convMessagesCache.get(activeId);
    if (cached) setMessages(cached);
    else setMessages([]);
    setMessagesLoading(true);
    (async () => {
      let data: any[] | null = null;

      let loadError: any = null;

      // Cloudflare/мобильная сеть иногда обрывает первый REST-запрос. Не показываем
      // пустой диалог после единичного сбоя: обновляем сессию и повторяем запрос.
      for (let attempt = 0; attempt < 3 && !cancelled; attempt += 1) {
        if (attempt === 1) await supabase.auth.refreshSession().catch(() => null);
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
        const result = await supabase
          .from("ai_messages")
          .select("id, role, content, attachments, model, image_path, image_model, image_cost, image_refs")
          .eq("conversation_id", activeId)
          .order("created_at", { ascending: true });
        data = result.data;
        loadError = result.error;
        if (!loadError) break;
      }

      if (cancelled) return;
      if (loadError) {
        console.error("Cabinet messages load failed:", loadError);
        setMessagesLoading(false);
        toast.error(`Не удалось загрузить запрос из истории: ${loadError.message || "ошибка соединения"}`);
        return;
      }

      const loadedMessages: Msg[] = (data || []).map((m: any) => {
          const atts: Attachment[] = Array.isArray(m.attachments) ? m.attachments : [];
          const councilAtt = atts.find((a) => a?.name === "__council__");
          const sourcesAtt = atts.find((a) => a?.name === "__sources__");
          const pubmedAtt = atts.find((a) => a?.name === "__pubmed__");
          const fulltextAtt = atts.find((a) => a?.name === "__fulltext__");
          const batchAtt = atts.find((a) => a?.name === "__batch__");
          let councilAnswers: CouncilAnswer[] | undefined;
          if (councilAtt?.dataUrl) {
            try {
              const b64 = councilAtt.dataUrl.split(",")[1] || "";
              councilAnswers = JSON.parse(decodeURIComponent(escape(atob(b64))));
            } catch { /* ignore */ }
          }
          let sources: SourceCitation[] | undefined;
          if (sourcesAtt?.dataUrl) {
            try {
              const b64 = sourcesAtt.dataUrl.split(",")[1] || "";
              sources = JSON.parse(decodeURIComponent(escape(atob(b64))));
            } catch { /* ignore */ }
          }
          let pubmed: PubmedPayload | undefined;
          if (pubmedAtt?.dataUrl) {
            try {
              const b64 = pubmedAtt.dataUrl.split(",")[1] || "";
              pubmed = JSON.parse(decodeURIComponent(escape(atob(b64))));
            } catch { /* ignore */ }
          }
          let fulltext: FulltextMeta | undefined;
          if (fulltextAtt?.dataUrl) {
            try {
              const b64 = fulltextAtt.dataUrl.split(",")[1] || "";
              fulltext = JSON.parse(decodeURIComponent(escape(atob(b64))));
            } catch { /* ignore */ }
          }
          let batch: Msg["batch"];
          if (batchAtt?.dataUrl) {
            try {
              const b64 = batchAtt.dataUrl.split(",")[1] || "";
              batch = JSON.parse(decodeURIComponent(escape(atob(b64))));
            } catch { /* ignore */ }
          }
          const image: Msg["image"] | undefined = m.image_path
            ? {
                path: m.image_path,
                model: m.image_model || m.model || "",
                cost: typeof m.image_cost === "number" ? m.image_cost : (m.image_cost ? Number(m.image_cost) : null),
                refs: Array.isArray(m.image_refs)
                  ? (m.image_refs as string[]).map((s) => {
                      const slash = s.indexOf("/");
                      return slash > 0 ? { bucket: s.slice(0, slash), path: s.slice(slash + 1) } : { bucket: "generated-images", path: s };
                    })
                  : undefined,
              }
            : undefined;
          return {
            id: m.id,
            role: m.role,
            content: m.content,
            attachments: atts.filter((a) => !["__council__", "__sources__", "__pubmed__", "__fulltext__", "__batch__"].includes(a?.name)),
            model: m.model,
            council: councilAnswers,
            sources,
            pubmed,
            fulltext,
            batch,
            image,
          };
        });

      // Текст диалога показываем сразу, не дожидаясь подписания файлов в хранилище.
      setMessages(loadedMessages);
      setMessagesLoading(false);
      convMessagesCache.set(activeId, loadedMessages);

      const pathsToSign = Array.from(new Set(
        loadedMessages.flatMap((m) => (m.attachments || []).filter((a) => a.path && !a.dataUrl).map((a) => a.path as string))
      ));
      const imgPaths = loadedMessages.filter((m) => m.image?.path).map((m) => m.image!.path);
      if (pathsToSign.length || imgPaths.length) {
        const [attSigned, imgSigned] = await Promise.all([
          pathsToSign.length
            ? supabase.storage.from("chat-attachments").createSignedUrls(pathsToSign, 60 * 60)
            : Promise.resolve({ data: [] as any[] }),
          imgPaths.length
            ? supabase.storage.from("generated-images").createSignedUrls(imgPaths, 60 * 60)
            : Promise.resolve({ data: [] as any[] }),
        ]);
        if (cancelled) return;
        const attMap = new Map<string, string>();
        (attSigned.data || []).forEach((s: any, i: number) => { if (s?.signedUrl) attMap.set(pathsToSign[i], s.signedUrl); });
        const imgMap = new Map<string, string>();
        (imgSigned.data || []).forEach((s: any, i: number) => { if (s?.signedUrl) imgMap.set(imgPaths[i], s.signedUrl); });
        const withUrls = loadedMessages.map((m) => ({
          ...m,
          attachments: (m.attachments || []).map((a) => a.path && attMap.has(a.path) ? { ...a, dataUrl: attMap.get(a.path) } : a),
          image: m.image && imgMap.has(m.image.path) ? { ...m.image, signedUrl: imgMap.get(m.image.path) } : m.image,
        }));
        setMessages(withUrls);
        convMessagesCache.set(activeId, withUrls);
      }

      const conv = conversations.find((c) => c.id === activeId);

      if (conv?.model === "council") {
        setCouncil(true);
      } else if (conv?.model) {
        setCouncil(false);
        setModel(conv.model);
      }
    })();
    return () => { cancelled = true; };
  }, [activeId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const newConversation = async (folderId: string | null = null) => {
    setActiveId(null);
    setMessages([]);
    setAttachments([]);
    setInput("");
    setPendingFolderId(folderId);
    // New chat inherits the patient currently broadcast by an open protocol tab.
    const a = getActiveContext();
    userTouchedPendingRef.current = false;
    setPendingPatient({ id: a?.patientId ?? null, name: a?.patientName ?? null });
    if (folderId) setOpenFolders((prev) => ({ ...prev, [folderId]: true }));
  };

  // Derive current thread binding: persisted conv first, otherwise pending (for new chat).
  const currentConv = conversations.find((c) => c.id === activeId) ?? null;
  const threadPatient = activeId && currentConv
    ? { id: currentConv.patient_id, name: currentConv.patient_name }
    : pendingPatient;

  const updateThreadPatient = async (sel: { id: string | null; name: string | null }) => {
    if (!activeId) {
      userTouchedPendingRef.current = true;
      setPendingPatient(sel);
      toast.success(sel.id ? `Чат привяжется к пациенту: ${sel.name}` : "Чат без привязки");
      return;
    }
    const { error } = await supabase
      .from("ai_conversations")
      .update({ patient_id: sel.id, patient_name: sel.name })
      .eq("id", activeId);
    if (error) { toast.error("Не удалось обновить привязку"); return; }
    setConversations((prev) => prev.map((c) => c.id === activeId
      ? { ...c, patient_id: sel.id, patient_name: sel.name }
      : c,
    ));
    toast.success(sel.id ? `Чат привязан: ${sel.name}` : "Чат отвязан от пациента");
  };


  const renameConversation = async (conv: Conversation) => {
    const name = window.prompt("Название диалога (фамилия пациента, пометка):", conv.title)?.trim();
    if (!name || name === conv.title) return;
    const trimmed = name.slice(0, 120);
    const { error } = await supabase.from("ai_conversations").update({ title: trimmed }).eq("id", conv.id);
    if (error) { toast.error("Не удалось переименовать"); return; }
    setConversations((prev) => prev.map((c) => c.id === conv.id ? { ...c, title: trimmed } : c));
    toast.success("Переименовано");
  };



  const deleteConversation = async (id: string) => {
    const priv = isPrivateConv(id);
    if (!confirm(priv ? "Удалить приватный диалог без следа?" : "Удалить диалог?")) return;
    if (priv) {
      if (activeId === id) {
        setActiveId(null);
        setMessages([]);
      }
      return;
    }
    const { error } = await supabase.from("ai_conversations").delete().eq("id", id);
    if (error) {
      toast.error("Не удалось удалить");
      return;
    }
    if (activeId === id) setActiveId(null);
    loadConversations();
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || !user) return;
    if (!attachmentsSupported) {
      toast.error("Выбранная модель не принимает вложения. Выберите модель с поддержкой картинок/PDF (например, Claude Sonnet, Gemini, GPT-5).");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    const MAX_FILES = 2;
    const MAX_SIZE = 20 * 1024 * 1024; // real upload limit: 20 MB per file
    // PDFs до этого размера идут в модель как base64 (надёжнее для парсеров).
    // Более крупные PDF отдаём через signed URL, иначе запрос раздувается
    // до >25 МБ JSON и упирается в лимит тела edge-функции.
    const LOCAL_FALLBACK_MAX = 4 * 1024 * 1024;
    const list = Array.from(files);
    const out: Attachment[] = [];
    const errors: string[] = [];
    setAttachmentUpload({ phase: "uploading", done: 0, total: list.length, detail: "Проверяю выбранные файлы…" });
    for (const f of list) {
      if (attachments.length + out.length >= MAX_FILES) {
        const msg = `В обычный чат можно прикрепить максимум ${MAX_FILES} файла. Для больших объёмов используйте «Пакетный анализ».`;
        errors.push(msg);
        toast.error(msg);
        break;
      }
      if (f.size > MAX_SIZE) {
        const msg = `${f.name}: больше 20 МБ`;
        errors.push(msg);
        toast.error(msg);
        continue;
      }
      // Some browsers/OS report empty type or "application/octet-stream" for
      // PDFs from USB/сетевых дисков — определяем тип и по расширению.
      const lowerName = (f.name || "").toLowerCase();
      const isPdfByExt = /\.pdf$/i.test(lowerName);
      const isImgByExt = /\.(png|jpe?g|webp|gif|heic|bmp|tiff?)$/i.test(lowerName);
      const rawType = (f.type || "").toLowerCase();
      const isImage = rawType.startsWith("image/") || isImgByExt;
      const isPdf = rawType === "application/pdf" || isPdfByExt;
      if (!isImage && !isPdf) {
        const msg = `${f.name}: только PDF и изображения (получено «${rawType || "неизвестный тип"}»)`;
        errors.push(msg);
        toast.error(msg);
        continue;
      }
      const effectiveType = isPdf ? "application/pdf" : (rawType.startsWith("image/") ? rawType : "image/jpeg");
      const safeName = (f.name || (isPdf ? "document.pdf" : "image.jpg")).replace(/[^\w.\-]+/g, "_");
      const path = `${user.id}/chat/${crypto.randomUUID()}/${safeName}`;
      setAttachmentUpload({
        phase: "uploading",
        done: out.length,
        total: list.length,
        detail: `Загружаю ${safeName} (${formatBytes(f.size)}) в защищённое хранилище…`,
      });
      let up: any;
      try {
        up = await supabase.storage.from("chat-attachments").upload(path, f, {
          contentType: effectiveType, upsert: false,
        });
      } catch (e: any) {
        console.error("[cabinet] storage upload threw", e);
        up = { error: e };
      }
      if (up?.error) {
        console.error("[cabinet] storage upload error", up.error);
        if (f.size <= LOCAL_FALLBACK_MAX) {
          try {
            setAttachmentUpload({
              phase: "uploading",
              done: out.length,
              total: list.length,
              detail: `Хранилище не ответило — готовлю ${safeName} локально для текущего запроса…`,
            });
            const localDataUrl = await fileToDataUrl(f);
            out.push({ name: safeName, type: effectiveType, size: f.size, dataUrl: localDataUrl });
            toast.warning(`${f.name}: прикреплено только к текущему запросу (история без файла)`);
            continue;
          } catch (e: any) {
            const msg = `${f.name}: не удалось подготовить локально (${e?.message || "FileReader"})`;
            errors.push(msg);
            toast.error(msg);
            continue;
          }
        }
        const msg = `${f.name}: не удалось загрузить в хранилище (${up.error.message || "network"})`;
        errors.push(msg);
        toast.error(msg);
        continue;
      }
      let dataUrl = "";
      try {
        setAttachmentUpload({
          phase: "uploading",
          done: out.length,
          total: list.length,
          detail: isPdf && f.size <= LOCAL_FALLBACK_MAX
            ? `Кодирую PDF для модели: ${safeName}…`
            : `Создаю временную ссылку для модели: ${safeName}…`,
        });
        if (isPdf && f.size <= LOCAL_FALLBACK_MAX) {
          dataUrl = await fileToDataUrl(f);
        } else {
          const { data: signed, error: signError } = await supabase.storage
            .from("chat-attachments")
            .createSignedUrl(path, 60 * 60);
          if (signError || !signed?.signedUrl) throw signError || new Error("signed URL missing");
          dataUrl = signed.signedUrl;
        }
      } catch (e) {
        console.error("[cabinet] signed URL failed, falling back to base64", e);
        if (f.size > LOCAL_FALLBACK_MAX) {
          const msg = `${f.name}: файл загружен, но не удалось создать временную ссылку для модели`;
          errors.push(msg);
          toast.error(msg);
          continue;
        }
        try {
          dataUrl = await fileToDataUrl(f);
        } catch (readErr) {
          console.error("[cabinet] fileToDataUrl failed", readErr);
          const msg = `${f.name}: файл загружен, но не удалось подготовить его для модели`;
          errors.push(msg);
          toast.error(msg);
          continue;
        }
      }
      out.push({ name: safeName, type: effectiveType, size: f.size, path, dataUrl });
    }
    if (out.length) {
      const detail = `Готово к отправке: ${out.map((a) => `${a.name}${a.size ? ` · ${formatBytes(a.size)}` : ""}`).join(", ")}`;
      setAttachmentUpload({ phase: "ready", done: out.length, total: list.length, detail });
      toast.success(`Прикреплено: ${out.map((a) => a.name).join(", ")}`);
      setTimeout(() => setAttachmentUpload((s) => s.phase === "ready" ? { phase: "idle", done: 0, total: 0, detail: "" } : s), 8000);
    } else {
      const detail = errors[0] || "Файлы не прикреплены";
      setAttachmentUpload({ phase: "error", done: 0, total: list.length, detail, error: detail });
    }
    setAttachments((prev) => [...prev, ...out]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const pubmedMode = webSearch && searchSource === "pubmed" && !council;

  const ensureConversation = async (titleSeed: string, modelTag: string): Promise<string | null> => {
    if (!user) return null;
    if (activeId) return activeId;
    if (privateMode) {
      const pid = `private:${crypto.randomUUID()}`;
      setActiveId(pid);
      return pid;
    }
    const title = titleSeed.slice(0, 60) || "Новый диалог";
    const { data, error } = await supabase
      .from("ai_conversations")
      .insert({ user_id: user.id, title, model: modelTag, folder_id: pendingFolderId, patient_id: pendingPatient.id, patient_name: pendingPatient.name })
      .select("id, title, model, updated_at, folder_id, patient_id, patient_name")
      .single();
    if (error || !data) { toast.error("Не удалось создать диалог"); return null; }
    setActiveId(data.id);
    setConversations((prev) => [data as Conversation, ...prev]);
    setPendingFolderId(null);
    return data.id;
  };

  const handleBatchResult = useCallback(async ({ final, partial, task }: { final: string; partial: BatchPartial[]; task: string }) => {
    if (!user) return;
    const convId = await ensureConversation(`📚 ${task.slice(0, 50)}`, "anthropic/claude-sonnet-4.6");
    if (!convId) return;
    const userContent = `📚 Пакетный анализ документов: ${task}`;
    const priv = isPrivateConv(convId);
    if (!priv) {
      const { error: loadErr3 } = await supabase.from("ai_messages").insert({
        conversation_id: convId, user_id: user.id, role: "user", content: userContent, model: "batch-input",
      });
      if (loadErr3) reportLoadError("ai_messages", loadErr3, { write: true });
      const batchJson = JSON.stringify({ task, partial });
      const b64 = btoa(unescape(encodeURIComponent(batchJson)));
      const { error: loadErr4 } = await supabase.from("ai_messages").insert({
        conversation_id: convId, user_id: user.id, role: "assistant",
        content: final, model: "anthropic/claude-sonnet-4.6 (batch)",
        attachments: [{ name: "__batch__", type: "application/json", dataUrl: `data:application/json;base64,${b64}` }] as any,
      });
      if (loadErr4) reportLoadError("ai_messages", loadErr4, { write: true });
      const { error: loadErr5 } = await supabase.from("ai_conversations").update({ updated_at: new Date().toISOString() }).eq("id", convId);
      if (loadErr5) reportLoadError("ai_conversations", loadErr5, { write: true });
    }
    // Append to local view
    setMessages((prev) => [
      ...prev,
      { role: "user", content: userContent },
      { role: "assistant", content: final, model: "anthropic/claude-sonnet-4.6 (batch)", batch: { task, partial } },
    ]);
    if (!priv) loadConversations();
    toast.success("Анализ готов");
  }, [user, activeId, pendingFolderId, privateMode]);

  const persistPubmedAssistant = async (
    convId: string, content: string, payload: PubmedPayload,
  ) => {
    if (!user || isPrivateConv(convId)) return;
    const pubmedB64 = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
    const { error: loadErr6 } = await supabase.from("ai_messages").insert({
      conversation_id: convId,
      user_id: user.id,
      role: "assistant",
      content,
      model: `pubmed:${model}`,
      attachments: [{ name: "__pubmed__", type: "application/json", dataUrl: `data:application/json;base64,${pubmedB64}` }] as any,
    });
    if (loadErr6) reportLoadError("ai_messages", loadErr6, { write: true });
    const { error: loadErr7 } = await supabase.from("ai_conversations").update({ updated_at: new Date().toISOString() }).eq("id", convId);
    if (loadErr7) reportLoadError("ai_conversations", loadErr7, { write: true });
    loadConversations();
  };

  const sendPubmedMessage = async () => {
    if (!user || streaming) return;
    const text = input.trim();
    if (!text) { toast.error("Введите клинический вопрос"); return; }
    setStreaming(true);
    setStreamStartedAt(Date.now());

    const userMsg: Msg = { role: "user", content: text };
    const convId = await ensureConversation(text, `pubmed:${model}`);
    if (!convId) { setStreaming(false); return; }
    setMessages((prev) => [...prev, userMsg, { role: "assistant", content: "" }]);
    setInput("");
    if (!isPrivateConv(convId)) {
      const { error: loadErr8 } = await supabase.from("ai_messages").insert({
        conversation_id: convId, user_id: user.id, role: "user", content: text, model,
      });
      if (loadErr8) reportLoadError("ai_messages", loadErr8, { write: true });
    }

    try {
      const { data: sess } = await supabase.auth.getSession();
      const resp = await fetch(PUBMED_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
        body: JSON.stringify({ question: text, filters: pubmedFilters, model, system: systemPrompt }),
      });
      if (!resp.ok) {
        const err = await resp.text().catch(() => "");
        throw new Error(err || `HTTP ${resp.status}`);
      }
      const json = await resp.json();
      const answerText = String(json.answer || "").trim();
      const payload: PubmedPayload = {
        used_query: json.used_query || "",
        english_query: json.english_query || "",
        total_count: Number(json.total_count) || 0,
        retstart: Number(json.retstart) || 0,
        sources: (json.sources || []) as PubmedSource[],
      };
      if (!answerText) {
        throw new Error(
          payload.sources.length === 0
            ? `PubMed по запросу «${payload.english_query || text}» не нашёл источников — модель нечего было анализировать.`
            : `PubMed вернул ${payload.sources.length} источников, но модель не сформировала текст ответа. Смените модель или повторите.`
        );
      }
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = { role: "assistant", content: answerText, model: `pubmed:${model}`, pubmed: payload };
        return next;
      });
      await persistPubmedAssistant(convId, answerText, payload);
    } catch (e: any) {
      toast.error("PubMed-поиск не удался: " + (e?.message || ""));
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = { role: "assistant", content: "⚠️ Ошибка PubMed-поиска." };
        return next;
      });
    } finally {
      setStreaming(false);
    }
  };

  const loadMorePubmed = async (msgIndex: number) => {
    const msg = messages[msgIndex];
    if (!msg?.pubmed || pubmedLoadingMore !== null) return;
    setPubmedLoadingMore(msgIndex);
    try {
      const nextStart = msg.pubmed.retstart + msg.pubmed.sources.length;
      const { data: sess } = await supabase.auth.getSession();
      const resp = await fetch(PUBMED_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
        body: JSON.stringify({
          question: msg.pubmed.english_query,
          english_query: msg.pubmed.english_query,
          filters: pubmedFilters,
          model,
          retstart: nextStart,
          skip_answer: true,
        }),
      });
      if (!resp.ok) throw new Error(await resp.text());
      const json = await resp.json();
      const newSources: PubmedSource[] = json.sources || [];
      const merged: PubmedSource[] = [...msg.pubmed.sources];
      for (const s of newSources) {
        if (!merged.some((x) => x.pmid === s.pmid)) merged.push(s);
      }
      const updated: PubmedPayload = { ...msg.pubmed, sources: merged, total_count: Number(json.total_count) || msg.pubmed.total_count };
      setMessages((prev) => prev.map((m, i) => i === msgIndex ? { ...m, pubmed: updated } : m));
      if (msg.id && !isPrivateConv(activeId)) {
        const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(updated))));
        const { error: loadErr9 } = await supabase.from("ai_messages").update({
          attachments: [{ name: "__pubmed__", type: "application/json", dataUrl: `data:application/json;base64,${b64}` }] as any,
        }).eq("id", msg.id);
        if (loadErr9) reportLoadError("ai_messages", loadErr9, { write: true });
      }
    } catch (e: any) {
      toast.error("Не удалось дозагрузить: " + (e?.message || ""));
    } finally {
      setPubmedLoadingMore(null);
    }
  };

  const callFulltext = async (args: { pmid: string; pmcid?: string; title?: string; question: string }) => {
    const { data: sess } = await supabase.auth.getSession();
    const resp = await fetch(PUBMED_FULLTEXT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
      body: JSON.stringify({
        pmid: args.pmid,
        pmcid: args.pmcid,
        question: args.question,
        model,
        system: systemPrompt,
      }),
    });
    const json = await resp.json();
    return { ok: resp.ok, json } as const;
  };

  const persistFulltextMessage = async (content: string, meta: FulltextMeta) => {
    const convId = activeId;
    if (!convId || !user || isPrivateConv(convId)) return;
    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(meta))));
    const att = { name: "__fulltext__", type: "application/json", dataUrl: `data:application/json;base64,${b64}` };
    const { error: loadErr10 } = await supabase.from("ai_messages").insert({
      conversation_id: convId, user_id: user.id, role: "assistant", content,
      model: `pubmed-fulltext:${model}`, attachments: [att] as any,
    });
    if (loadErr10) reportLoadError("ai_messages", loadErr10, { write: true });
    const { error: loadErr11 } = await supabase.from("ai_conversations").update({ updated_at: new Date().toISOString() }).eq("id", convId);
    if (loadErr11) reportLoadError("ai_conversations", loadErr11, { write: true });
    loadConversations();
  };

  const analyzePubmedArticle = async (source: PubmedSource, originalQuestion: string) => {
    if (!user || pubmedAnalyzing) return;
    setPubmedAnalyzing(source.pmid);
    try {
      const { ok, json } = await callFulltext({
        pmid: source.pmid, pmcid: source.pmcid, title: source.title, question: originalQuestion,
      });
      if (!ok) {
        toast.error(json?.error || "Не удалось получить полный текст");
        return;
      }
      const meta: FulltextMeta = {
        pmid: source.pmid,
        pmcid: json.pmcid || source.pmcid,
        title: source.title,
        pmc_url: json.pmc_url,
      };
      const content = json.analysis || "";
      const assistantMsg: Msg = { role: "assistant", content, model: `pubmed-fulltext:${model}`, fulltext: meta };
      setMessages((prev) => [...prev, assistantMsg]);
      await persistFulltextMessage(content, meta);
    } catch (e: any) {
      toast.error("Ошибка разбора: " + (e?.message || ""));
    } finally {
      setPubmedAnalyzing(null);
    }
  };

  const [fulltextFollowupLoading, setFulltextFollowupLoading] = useState<string | null>(null);
  const askFulltextFollowup = async (meta: FulltextMeta, userQuestion: string) => {
    if (!user || fulltextFollowupLoading) return;
    setFulltextFollowupLoading(meta.pmid);
    // Show the user's question in the thread for transparency
    const userMsg: Msg = { role: "user", content: userQuestion };
    setMessages((prev) => [...prev, userMsg]);
    if (activeId && !isPrivateConv(activeId)) {
      const { error: loadErr12 } = await supabase.from("ai_messages").insert({
        conversation_id: activeId, user_id: user.id, role: "user", content: userQuestion, model,
      });
      if (loadErr12) reportLoadError("ai_messages", loadErr12, { write: true });
    }
    try {
      const { ok, json } = await callFulltext({
        pmid: meta.pmid, pmcid: meta.pmcid, title: meta.title, question: userQuestion,
      });
      if (!ok) {
        toast.error(json?.error || "Не удалось получить ответ");
        return;
      }
      const assistantMsg: Msg = {
        role: "assistant",
        content: json.analysis || "",
        model: `pubmed-fulltext:${model}`,
        fulltext: meta,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      await persistFulltextMessage(assistantMsg.content, meta);
    } catch (e: any) {
      toast.error("Ошибка: " + (e?.message || ""));
    } finally {
      setFulltextFollowupLoading(null);
    }
  };


  // ─── Image generation ────────────────────────────────────────────────────
  const addImageRefFromStorage = async (bucket: string, path: string, name?: string) => {
    try {
      const { data: signed, error: loadErr1 } = await supabase.storage.from(bucket).createSignedUrl(path, 60 * 60);
      if (loadErr1) reportLoadError("данные", loadErr1);
      setImageRefs((prev) => [...prev, { bucket, path, signedUrl: signed?.signedUrl, name }]);
    } catch {
      setImageRefs((prev) => [...prev, { bucket, path, name }]);
    }
  };

  const handleImageRefFiles = async (files: FileList | null) => {
    if (!files) return;
    const arr = Array.from(files).slice(0, 4);
    for (const f of arr) {
      if (!f.type.startsWith("image/")) { toast.error(`${f.name}: не картинка`); continue; }
      if (f.size > 8 * 1024 * 1024) { toast.error(`${f.name}: больше 8 МБ`); continue; }
      const dataUrl = await fileToDataUrl(f);
      const b64 = dataUrl.split(",")[1] || "";
      const preview = URL.createObjectURL(f);
      setImageUploads((prev) => [...prev, { name: f.name, dataBase64: b64, mime: f.type, previewUrl: preview }]);
    }
  };

  const generateImage = async (opts?: { promptOverride?: string; refsOverride?: { bucket: string; path: string }[] }) => {
    if (!user || streaming) return;
    const prompt = (opts?.promptOverride ?? input).trim();
    if (!prompt) { toast.error("Опишите изображение"); return; }
    setStreaming(true);
    setStreamStartedAt(Date.now());

    // Ensure conversation
    let convId = activeId;
    if (!convId) {
      if (privateMode) {
        convId = `private:${crypto.randomUUID()}`;
        setActiveId(convId);
      } else {
        const title = prompt.slice(0, 60) || "Иллюстрация";
        const { data, error } = await supabase
          .from("ai_conversations")
          .insert({ user_id: user.id, title, model, folder_id: pendingFolderId, patient_id: pendingPatient.id, patient_name: pendingPatient.name })
          .select("id, title, model, updated_at, folder_id, patient_id, patient_name")
          .single();
        if (error || !data) {
          toast.error("Не удалось создать диалог");
          setStreaming(false);
          return;
        }
        convId = data.id;
        setActiveId(convId);
        setConversations((prev) => [data as Conversation, ...prev]);
        setPendingFolderId(null);
      }
    }
    const priv = isPrivateConv(convId);

    // User message (prompt + reference thumbnails as attachments for display)
    const refAttachments: Attachment[] = imageRefs.map((r) => ({
      name: r.name || r.path.split("/").pop() || "ref",
      type: "image/png",
      dataUrl: r.signedUrl,
      path: r.path,
    }));
    const uploadAttachments: Attachment[] = imageUploads.map((u) => ({
      name: u.name, type: u.mime, dataUrl: u.previewUrl,
    }));
    const userMsg: Msg = { role: "user", content: prompt, attachments: [...refAttachments, ...uploadAttachments] };
    setMessages((prev) => [...prev, userMsg, { role: "assistant", content: "", model }]);
    if (!opts?.promptOverride) setInput("");

    const refsForCall = opts?.refsOverride ?? imageRefs.map((r) => ({ bucket: r.bucket, path: r.path }));

    if (!priv) {
      const { error: loadErr13 } = await supabase.from("ai_messages").insert({
        conversation_id: convId,
        user_id: user.id,
        role: "user",
        content: prompt,
        attachments: (refAttachments.map((a) => ({ name: a.name, type: a.type, path: a.path })) as any),
        model,
      });
      if (loadErr13) reportLoadError("ai_messages", loadErr13, { write: true });
    }

    try {
      const { data: sess } = await supabase.auth.getSession();
      const resp = await fetch(GENERATE_IMAGE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
        body: JSON.stringify({
          prompt, model, conversationId: convId,
          references: refsForCall,
          uploadedRefs: imageUploads.map((u) => ({ name: u.name, dataBase64: u.dataBase64, mime: u.mime })),
        }),
      });
      const j = await resp.json().catch(() => ({} as any));
      if (!resp.ok) {
        throw new Error(j?.error || `HTTP ${resp.status}`);
      }
      const allRefs = [...refsForCall, ...((j.savedRefs as any[]) || [])];
      const imageMeta: Msg["image"] = {
        path: j.imagePath,
        signedUrl: j.signedUrl,
        model: j.model || model,
        cost: typeof j.cost === "number" ? j.cost : null,
        refs: allRefs,
      };

      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = { role: "assistant", content: "", model, image: imageMeta };
        return next;
      });

      if (!priv) {
        const { error: loadErr14 } = await supabase.from("ai_messages").insert({
          conversation_id: convId,
          user_id: user.id,
          role: "assistant",
          content: "",
          model,
          image_path: j.imagePath,
          image_model: j.model || model,
          image_cost: typeof j.cost === "number" ? j.cost : null,
          image_refs: allRefs.map((r) => `${r.bucket}/${r.path}`),
        } as any);
        if (loadErr14) reportLoadError("ai_messages", loadErr14, { write: true });
        const { error: loadErr15 } = await supabase.from("ai_conversations").update({ model, updated_at: new Date().toISOString() }).eq("id", convId);
        if (loadErr15) reportLoadError("ai_conversations", loadErr15, { write: true });
        loadConversations();
      }

      // Очистить референсы/загрузки после успешной генерации
      setImageRefs([]);
      imageUploads.forEach((u) => URL.revokeObjectURL(u.previewUrl));
      setImageUploads([]);

      if (typeof j.cost === "number" && j.cost > 0) {
        toast.success(`Готово · $${j.cost.toFixed(4)}`);
      } else {
        toast.success("Изображение готово");
      }
    } catch (e: any) {
      toast.error(e?.message || "Не удалось сгенерировать");
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = { role: "assistant", content: "⚠️ Ошибка генерации изображения." };
        return next;
      });
    } finally {
      setStreaming(false);
    }
  };

  // Иллюстрировать существующий ответ ассистента: берём его текст, отправляем в image-модель,
  // дорисовываем картинку в конце диалога.
  const illustrateMessage = async (msgIdx: number, text: string) => {
    if (!user || streaming || illustratingMsgIdx !== null) return;
    const clean = (text || "").trim();
    if (!clean) { toast.error("Нечего иллюстрировать"); return; }
    const imgModel =
      illustrateModel
      || imageModels.find((m) => m.key === "img-gemini-flash" && m.available)?.id
      || imageModels.find((m) => m.available)?.id
      || "google/gemini-3.1-flash-image";

    // Должен быть активный диалог — кнопка показывается только в открытом чате
    let convId = activeId;
    if (!convId) { toast.error("Откройте диалог"); return; }
    const priv = isPrivateConv(convId);

    const prompt =
      "Создай образовательную клиническую медицинскую иллюстрацию в стиле анатомического атласа/учебника " +
      "(как Netter, Sobotta): схематично, без фотореализма, без обнажённых людей — только анатомические структуры " +
      "(органы, сосуды, ткани в разрезе), educational medical textbook diagram, non-explicit, clinical, anatomical chart. " +
      "Минимум текста, подписи на русском.\n\n" +
      "ВАЖНО про стороны: используй анатомическую ориентацию пациента — " +
      "правая сторона ПАЦИЕНТА находится СЛЕВА от зрителя, левая сторона ПАЦИЕНТА — СПРАВА от зрителя " +
      "(как при осмотре врачом лицом к лицу). Подписи 'правый/правая' и 'левый/левая' " +
      "обязательно соотноси со стороной пациента, а не зрителя. Если в тексте указана сторона " +
      "(например 'левостороннее варикоцеле'), помести изображение этой патологии справа на картинке.\n\n" +
      "Ответ:\n" + clean.slice(0, 1800);

    setIllustratingMsgIdx(msgIdx);
    // Добавляем плейсхолдер ассистента в конец
    setMessages((prev) => [...prev, { role: "assistant", content: "", model: imgModel }]);

    try {
      const { data: sess } = await supabase.auth.getSession();
      const resp = await fetch(GENERATE_IMAGE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
        body: JSON.stringify({ prompt, model: imgModel, conversationId: convId, references: [], uploadedRefs: [] }),
      });
      const j = await resp.json().catch(() => ({} as any));
      if (!resp.ok) throw new Error(j?.error || `HTTP ${resp.status}`);

      const imageMeta: Msg["image"] = {
        path: j.imagePath,
        signedUrl: j.signedUrl,
        model: j.model || imgModel,
        cost: typeof j.cost === "number" ? j.cost : null,
        refs: [],
      };
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = { role: "assistant", content: "", model: imgModel, image: imageMeta };
        return next;
      });

      if (!priv) {
        const { error: loadErr16 } = await supabase.from("ai_messages").insert({
          conversation_id: convId,
          user_id: user.id,
          role: "assistant",
          content: "",
          model: imgModel,
          image_path: j.imagePath,
          image_model: j.model || imgModel,
          image_cost: typeof j.cost === "number" ? j.cost : null,
          image_refs: [],
        } as any);
        if (loadErr16) reportLoadError("ai_messages", loadErr16, { write: true });
        const { error: loadErr17 } = await supabase.from("ai_conversations").update({ updated_at: new Date().toISOString() }).eq("id", convId);
        if (loadErr17) reportLoadError("ai_conversations", loadErr17, { write: true });
      }

      if (typeof j.cost === "number" && j.cost > 0) {
        toast.success(`Иллюстрация готова · $${j.cost.toFixed(4)}`);
      } else {
        toast.success("Иллюстрация готова");
      }
    } catch (e: any) {
      const raw = e?.message || "Не удалось проиллюстрировать";
      const isModeration = /moderation_blocked|safety_violations|safety system|content_policy/i.test(raw);
      const isOpenAI = imgModel.startsWith("openai/");
      const friendly = isModeration
        ? (isOpenAI
            ? "OpenAI заблокировал медицинский запрос (фильтр безопасности). Переключитесь на Gemini-модель — она обычно пропускает клиническую анатомию."
            : "Модель отклонила запрос по фильтру безопасности. Попробуйте другую модель или переформулируйте.")
        : raw;
      toast.error(friendly, { duration: 8000 });
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = { role: "assistant", content: `⚠️ ${friendly}` };
        return next;
      });
    } finally {
      setIllustratingMsgIdx(null);
    }
  };


  const downloadImage = async (signedUrl: string, filename: string) => {
    try {
      const r = await fetch(signedUrl);
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      window.open(signedUrl, "_blank");
    }
  };

  const printImage = async (signedUrl: string) => {
    try {
      const r = await fetch(signedUrl);
      const blob = await r.blob();
      const dataUrl: string = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result as string);
        fr.onerror = reject;
        fr.readAsDataURL(blob);
      });
      setPrintPreview({ open: true, dataUrl });
    } catch {
      toast.error("Не удалось загрузить изображение для предпросмотра");
    }
  };

  const confirmPrint = () => {
    const dataUrl = printPreview.dataUrl;
    if (!dataUrl) return;
    const w = window.open("", "_blank", "width=900,height=1200");
    if (!w) {
      toast.error("Браузер заблокировал окно печати. Разрешите всплывающие окна.");
      return;
    }
    w.document.write(`<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<title>Печать изображения</title>
<style>
  @page { size: A4; margin: 10mm; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .sheet {
    width: 190mm; height: 277mm;
    display: flex; align-items: center; justify-content: center;
    margin: 0 auto;
  }
  .sheet img {
    max-width: 100%; max-height: 100%;
    object-fit: contain;
    image-rendering: -webkit-optimize-contrast;
  }
  @media screen {
    body { background: #2a2a2a; padding: 20px 0; }
    .sheet { background: #fff; box-shadow: 0 4px 24px rgba(0,0,0,.4); }
  }
</style>
</head>
<body>
  <div class="sheet"><img id="i" src="${dataUrl}" alt="" /></div>
  <script>
    const img = document.getElementById('i');
    function go(){ setTimeout(() => { window.focus(); window.print(); }, 150); }
    if (img.complete) go(); else img.addEventListener('load', go);
  </script>
</body>
</html>`);
    w.document.close();
    setPrintPreview({ open: false, dataUrl: null });
  };

  const useGeneratedAsRef = async (img: NonNullable<Msg["image"]>) => {
    await addImageRefFromStorage("generated-images", img.path, "Предыдущая генерация");
    toast.success("Добавлено как референс — отредактируйте промпт и нажмите «Сгенерировать»");
  };

  const publishToLibrary = (msgIdx: number, img: NonNullable<Msg["image"]>) => {
    setPublishDialog({ open: true, msgIdx, img, title: "", description: "", tags: "" });
  };

  const confirmPublishToLibrary = async () => {
    if (!user) return;
    const { msgIdx, img, title, description, tags: tagsRaw } = publishDialog;
    if (msgIdx === null || !img) return;
    const tags = tagsRaw.split(",").map((t) => t.trim()).filter(Boolean);
    setPublishingMsgIdx(msgIdx);
    setPublishDialog((d) => ({ ...d, open: false }));
    try {
      const { data: blob, error: dlErr } = await supabase.storage.from("generated-images").download(img.path);
      if (dlErr || !blob) throw new Error(dlErr?.message || "download failed");
      const refId = crypto.randomUUID();
      const refPath = `${user.id}/${refId}.png`;
      const up = await supabase.storage.from("reference-library").upload(refPath, blob, { contentType: "image/png", upsert: false });
      if (up.error) throw up.error;
      const { error: insErr } = await supabase.from("image_references").insert({
        user_id: user.id, path: refPath, title: title.trim() || null, description: description.trim() || null, tags,
      });
      if (insErr) throw insErr;
      toast.success("Опубликовано в библиотеке референсов");
    } catch (e: any) {
      toast.error(e?.message || "Не удалось опубликовать");
    } finally {
      setPublishingMsgIdx(null);
    }
  };

  const sendMessage = async () => {
    if (isImageModel) return generateImage();
    if (pubmedMode) return sendPubmedMessage();
    if (!user || streaming) return;
    let text = input.trim();
    if (!text && !attachments.length) return;

    setStreaming(true);
    setStreamStartedAt(Date.now());
    setCouncilProgress(null);

    // Прикрепить содержимое активного протокола пациента (жалобы/анамнез/статус)
    // к текущему сообщению — так модель видит клинический контекст, о котором
    // пишет пользователь в соседней вкладке.
    // Прикрепить содержимое активного протокола пациента (жалобы/анамнез/статус)
    // к текущему сообщению — так модель видит клинический контекст, о котором
    // пишет пользователь в соседней вкладке.
    // Патч: контекст пациента (активный протокол + полная ретроспектива) вставляем
    // ОДИН РАЗ на диалог. При повторных сообщениях этот блок уже присутствует
    // в истории `messages` — повторная инъекция удваивает контекст, что
    // приводит к переполнению окна модели и «отказу» на второй вопрос.
    // Пациент, к которому реально привязан открытый чат (а не черновая привязка).
    const boundPatient = threadPatient;
    const protocolAlreadyAttached = messages.some(
      (m) => m.role === "user" && typeof m.content === "string" &&
        m.content.includes("[Контекст пациента из активного протокола") &&
        (!boundPatient.name || m.content.includes(`— ${boundPatient.name}]`)),
    );
    const historyAlreadyAttached = messages.some(
      (m) => m.role === "user" && typeof m.content === "string" &&
        m.content.includes("[Полная ретроспектива пациента") &&
        m.content.includes(`— ${boundPatient.name || boundPatient.id}]`),
    );

    if (attachProtocol && !protocolAlreadyAttached) {
      const ctx = getActiveContext();
      // Не подмешиваем протокол чужого пациента в чат, привязанный к другому.
      const mismatched = !!(ctx && boundPatient.id && ctx.patientId && ctx.patientId !== boundPatient.id);
      if (mismatched) {
        toast.warning(`Протокол открыт по другому пациенту (${ctx?.patientName}) — не прикрепляю к чату ${boundPatient.name || ""}`);
      }
      if (ctx && !mismatched) {
        try {
          const body = await fetchActiveProtocolText(ctx);
          if (body && body.trim()) {
            text = `[Контекст пациента из активного протокола (${ctx.kind}) — ${ctx.patientName}]\n\n${body}\n\n---\n\n${text || "(без дополнительного вопроса — оцените и предложите тактику)"}`;
            toast.success(`Прикреплён протокол: ${ctx.patientName}`, { duration: 2000 });
          }
        } catch (e) {
          console.warn("attach protocol failed", e);
        }
      }
    }

    // Полная ретроспектива пациента: все прошлые визиты/УЗИ/анализы/заключения + таблицы динамики
    if (attachHistory && boundPatient.id && !historyAlreadyAttached) {
      try {
        toast.info("Собираю всю историю пациента…", { duration: 2000 });
        const { text: historyText, counts } = await fetchPatientHistory(boundPatient.id, boundPatient.name || undefined);
        const summary = summarizeCounts(counts);
        setHistoryCountsHint(summary);
        if (historyText && historyText.trim()) {
          text = `[Полная ретроспектива пациента — ${boundPatient.name || boundPatient.id}]\n${summary}\n\n${historyText}\n\n---\n\n${text || "(без дополнительного вопроса — проанализируйте динамику и предложите тактику)"}`;
          toast.success(`История подтянута: ${summary}`, { duration: 3000 });
        } else {
          toast.warning("По пациенту не найдено исторических записей");
        }
      } catch (e: any) {
        console.warn("attach history failed", e);
        toast.error(`Не удалось собрать историю: ${e?.message || e}`);
      }
    }


    const attachmentsForSend = await Promise.all(attachments.map(async (a) => {
      if (a.dataUrl || !a.path) return a;
      const { data: signed, error: loadErr2 } = await supabase.storage.from("chat-attachments").createSignedUrl(a.path, 60 * 60);
      if (loadErr2) reportLoadError("chat-attachments", loadErr2);
      return signed?.signedUrl ? { ...a, dataUrl: signed.signedUrl } : a;
    }));
    const unavailable = attachmentsForSend.filter((a) => !a.dataUrl);
    if (unavailable.length) {
      toast.error(`Не могу передать модели файл: ${unavailable.map((a) => a.name).join(", ")}`);
      setStreaming(false);
      return;
    }

    const userMsg: Msg = { role: "user", content: text, attachments: attachmentsForSend };

    // Ensure conversation
    let convId = activeId;
    if (!convId) {
      if (privateMode) {
        convId = `private:${crypto.randomUUID()}`;
        setActiveId(convId);
      } else {
        const title = text.slice(0, 60) || "Новый диалог";
        const { data, error } = await supabase
          .from("ai_conversations")
          .insert({ user_id: user.id, title, model, folder_id: pendingFolderId, patient_id: pendingPatient.id, patient_name: pendingPatient.name })
          .select("id, title, model, updated_at, folder_id, patient_id, patient_name")
          .single();
        if (error || !data) {
          toast.error(`Не удалось создать диалог: ${error?.message || "нет ответа сервера"}`);
          setStreaming(false);
          return;
        }
        convId = data.id;
        setActiveId(convId);
        setConversations((prev) => [data as Conversation, ...prev]);
        setPendingFolderId(null);
      }
    }
    const priv = isPrivateConv(convId);

    setMessages((prev) => [...prev, userMsg, { role: "assistant", content: "" }]);
    setInput("");
    setAttachments([]);

    // Persist user message — strip transient signed URLs for path-based attachments
    const persistedAtts = (userMsg.attachments || []).map((a) =>
      a.path ? { name: a.name, type: a.type, size: a.size, path: a.path } : { name: a.name, type: a.type, size: a.size },
    );
    if (!priv) {
      const { error: saveErr } = await supabase.from("ai_messages").insert({
        conversation_id: convId,
        user_id: user.id,
        role: "user",
        content: text,
        attachments: persistedAtts as any,
        model,
      });
      // Не повторяем: запись могла уже выполниться. Показываем фактическую ошибку один раз.
      if (saveErr) toast.error(`Сообщение не сохранено в истории: ${saveErr.message}`, { id: "ai-msg-save-error" });
    }

    // Build request messages (full history)
    const historyForApi = [...messages, userMsg].map((m) => ({
      role: m.role,
      content: buildMultimodalContent(m.content, m.attachments || []),
    }));

    let assistantSoFar = "";
    let councilAnswers: CouncilAnswer[] | undefined;
    let collectedSources: SourceCitation[] = [];
    const usedWebSearch = webSearch && !council;
    if (council) {
      setCouncilStatuses(councilPanel.map((m) => ({ model: m, state: "pending" })));
      setCouncilProgress({ done: 0, total: councilPanel.length, stage: "fanout" });
    } else {
      setCouncilStatuses([]);
    }
    try {
      const { data: sess } = await supabase.auth.getSession();
      const url = council ? COUNCIL_URL : CHAT_URL;
      const payload = council
        ? { messages: historyForApi, system: systemPrompt, system_summarizer: summarizerPrompt, models: councilPanel }
        : { model, messages: historyForApi, reasoning_effort: speed === "fast" ? "low" : "high", system: systemPrompt, web_search: usedWebSearch, search_source: searchSource };

      setStreamPhase("connecting");
      setStreamBytes(0);
      setStreamChunks(0);
      setTtftMs(null);
      setStreamStatusLine("Открываю защищённый канал к модели…");
      const controller = new AbortController();
      activeStreamAbortRef.current = controller;
      const reqStartedAt = Date.now();

      // Единый «stall-детектор» для ЛЮБОЙ модели.
      // Сбрасывается на КАЖДЫЙ прочитанный чанк (в т.ч. heartbeat, reasoning,
      // annotations) — а не только на первый content-токен. Если 90 с ни одного
      // байта — считаем канал зависшим и рвём соединение.
      const STALL_LIMIT_MS = 90_000;                 // между чанками
      const HARD_LIMIT_MS = 300_000;                 // общий потолок стрима
      let stallTimer: ReturnType<typeof setTimeout> | null = null;
      const armStall = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => controller.abort("stream_stalled"), STALL_LIMIT_MS);
      };
      const hardTimer = setTimeout(() => controller.abort("stream_hard_limit"), HARD_LIMIT_MS);
      armStall();

      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sess.session?.access_token ?? ""}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        const errTxt = await resp.text().catch(() => "");
        if (stallTimer) clearTimeout(stallTimer);
        clearTimeout(hardTimer);
        setStreamPhase("idle");
        throw new Error(errTxt || `HTTP ${resp.status}`);
      }
      setStreamPhase("waiting");
      const usedModelHeader = resp.headers.get("x-used-model");
      const usedGatewayHeader = resp.headers.get("x-used-gateway");
      if (usedModelHeader) {
        setStreamStatusLine(`HTTP ${resp.status} · модель приняла запрос: ${usedModelHeader}${usedGatewayHeader ? ` · ${usedGatewayHeader}` : ""}`);
      } else {
        setStreamStatusLine(`HTTP ${resp.status} · соединение установлено, жду первый токен`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let pendingEvent: string | null = null;
      let firstTokenSeen = false;
      let reasoningChars = 0;              // Символов reasoning'а (o1/Kimi/deepseek-reasoner)
      let progressEvents = 0;              // Любая активность бэкенда (heartbeat/status/progress)
      let fatalStreamError: Error | null = null;
      const mergeAnnotations = (anns: any) => {
        if (!Array.isArray(anns)) return;
        for (const a of anns) {
          const cit = a?.url_citation || (a?.type === "url_citation" ? a : null);
          const url = cit?.url || a?.url;
          if (!url) continue;
          if (collectedSources.some((s) => s.url === url)) continue;
          collectedSources.push({ url, title: cit?.title || a?.title, content: cit?.content || a?.content });
        }
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          armStall();                       // ЛЮБОЙ байт = жив
          setStreamBytes((b) => b + value.byteLength);
          setStreamChunks((c) => c + 1);
        }
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n")) !== -1) {
          let line = buf.slice(0, idx);
          buf = buf.slice(idx + 1);
          if (line.endsWith("\r")) line = line.slice(0, -1);
          if (line.startsWith("event: ")) { pendingEvent = line.slice(7).trim(); continue; }
          if (!line.startsWith("data: ")) { if (line === "") pendingEvent = null; continue; }
          const json = line.slice(6).trim();
          if (json === "[DONE]") { pendingEvent = null; continue; }
          try {
            const parsed = JSON.parse(json);
            if (pendingEvent === "status") {
              progressEvents++;
              const usedModel = parsed?.model ? String(parsed.model) : model;
              const gateway = parsed?.gateway ? String(parsed.gateway) : "gateway";
              setStreamPhase("waiting");
              setStreamStatusLine(`Канал открыт · ${usedModel} · ${gateway} · жду токены`);
              pendingEvent = null;
              continue;
            }
            if (pendingEvent === "heartbeat") {
              progressEvents++;
              const elapsed = Number(parsed?.elapsed_sec) || elapsedSec;
              setStreamStatusLine(
                reasoningChars > 0
                  ? `Модель размышляет · ${reasoningChars} симв. reasoning · ${elapsed}s`
                  : `Канал жив · ожидание токенов ${elapsed}s · ${(streamBytes / 1024).toFixed(1)} KB`
              );
              pendingEvent = null;
              continue;
            }
            if (pendingEvent === "error") {
              fatalStreamError = new Error(parsed?.message || parsed?.error || "Модель оборвала поток без ответа");
              pendingEvent = null;
              break;
            }
            if (council) {
              if (pendingEvent === "progress") {
                progressEvents++;
                setCouncilProgress({
                  done: Number(parsed.done) || 0,
                  total: Number(parsed.total) || 0,
                  stage: String(parsed.stage || "fanout"),
                });
                if (parsed.model && parsed.stage === "fanout") {
                  setCouncilStatuses((prev) => prev.map((s) =>
                    s.model === parsed.model ? { ...s, state: parsed.ok ? "ok" : "fail" } : s
                  ));
                }
              } else if (pendingEvent === "answers") {
                councilAnswers = parsed as CouncilAnswer[];
                setMessages((prev) => {
                  const next = [...prev];
                  next[next.length - 1] = { role: "assistant", content: assistantSoFar, model: "council", council: councilAnswers };
                  return next;
                });
              } else if (typeof parsed.delta === "string") {
                assistantSoFar += parsed.delta;
                if (!firstTokenSeen && parsed.delta.trim()) {
                  firstTokenSeen = true;
                  setTtftMs(Date.now() - reqStartedAt);
                  setStreamPhase("streaming");
                }
                setMessages((prev) => {
                  const next = [...prev];
                  next[next.length - 1] = { role: "assistant", content: assistantSoFar, model: "council", council: councilAnswers };
                  return next;
                });
              }
            } else {
              const choice = parsed.choices?.[0];
              const delta = choice?.delta?.content;
              // Reasoning-токены (o1, deepseek-reasoner, Kimi thinking, Grok):
              // разные провайдеры кладут их в разные поля — принимаем все известные.
              const reasoning: string | undefined =
                choice?.delta?.reasoning ??
                choice?.delta?.reasoning_content ??
                choice?.delta?.thinking ??
                (typeof choice?.delta?.reasoning_delta === "string" ? choice.delta.reasoning_delta : undefined);
              if (typeof reasoning === "string" && reasoning.length) {
                reasoningChars += reasoning.length;
                setStreamPhase("waiting");
                setStreamStatusLine(`Модель размышляет · ${reasoningChars} симв. reasoning`);
              }
              mergeAnnotations(choice?.delta?.annotations);
              mergeAnnotations(choice?.message?.annotations);
              if (delta) {
                assistantSoFar += delta;
                if (!firstTokenSeen) {
                  firstTokenSeen = true;
                  setTtftMs(Date.now() - reqStartedAt);
                  setStreamPhase("streaming");
                  setStreamStatusLine("Получаю текст ответа…");
                }
              }
              if (delta || collectedSources.length) {
                const sourcesSnapshot = collectedSources.slice();
                setMessages((prev) => {
                  const next = [...prev];
                  next[next.length - 1] = { role: "assistant", content: assistantSoFar, model, sources: sourcesSnapshot.length ? sourcesSnapshot : undefined };
                  return next;
                });
              }
            }
          } catch { /* partial JSON — дождёмся следующего чанка */ }
          pendingEvent = null;
        }
        if (fatalStreamError) break;
      }

      if (stallTimer) clearTimeout(stallTimer);
      clearTimeout(hardTimer);
      if (fatalStreamError) throw fatalStreamError;

      // Пустой ответ — для ЛЮБОГО режима (обычный чат, council, любая модель).
      // Раньше это молча заканчивалось «Готово», и пользователь видел бесконечное
      // ожидание либо пустой пузырь. Теперь всегда явная ошибка с диагностикой.
      if (!assistantSoFar.trim()) {
        if (council) {
          const okCount = (councilAnswers || []).filter((a) => a?.content && !a.error).length;
          throw new Error(
            okCount === 0
              ? "Консилиум завершился без единого ответа: все модели вернули пусто/ошибку. Смените состав панели."
              : `Суммаризатор консилиума не выдал текст (ответили ${okCount} модели). Повторите запрос или смените модель суммаризатора.`
          );
        }
        if (reasoningChars > 0) {
          throw new Error(
            `Модель ушла в reasoning (${reasoningChars} симв.), но не выдала ни одного токена ответа. ` +
            `Обычно это исчерпание бюджета reasoning'а. Переключитесь на «быстрый» режим или другую модель.`
          );
        }
        throw new Error(
          progressEvents > 0
            ? "Канал был открыт, backend слал heartbeat'ы, но модель не прислала ни одного токена контента. Смените модель или повторите запрос."
            : "Соединение открылось, но не пришло ни одного байта данных. Проверьте сеть/провайдера модели."
        );
      }
      setStreamPhase("done");
      setStreamStatusLine(
        reasoningChars > 0
          ? `Ответ получен · reasoning ${reasoningChars} симв. · ${(streamBytes / 1024).toFixed(1)} KB`
          : "Ответ получен полностью"
      );
      if (council) playCompletionChime();




      // Persist assistant message
      if (assistantSoFar && !priv) {
        const persistModel = council ? "council" : model;
        const persistAtts: any[] = [];
        if (councilAnswers) {
          persistAtts.push({ name: "__council__", type: "application/json", dataUrl: `data:application/json;base64,${btoa(unescape(encodeURIComponent(JSON.stringify(councilAnswers))))}` });
        }
        if (collectedSources.length) {
          persistAtts.push({ name: "__sources__", type: "application/json", dataUrl: `data:application/json;base64,${btoa(unescape(encodeURIComponent(JSON.stringify(collectedSources))))}` });
        }
        const { error: loadErr18 } = await supabase.from("ai_messages").insert({
          conversation_id: convId,
          user_id: user.id,
          role: "assistant",
          content: assistantSoFar,
          model: persistModel,
          attachments: persistAtts as any,
        });
        if (loadErr18) reportLoadError("ai_messages", loadErr18, { write: true });
        const { error: loadErr19 } = await supabase.from("ai_conversations").update({ model: persistModel, updated_at: new Date().toISOString() }).eq("id", convId);
        if (loadErr19) reportLoadError("ai_conversations", loadErr19, { write: true });
        loadConversations();
      }
    } catch (e: any) {
      const abortReason = String((e as any)?.reason || e?.message || "");
      const rawMessage =
        e?.name === "AbortError" && /stall/i.test(abortReason)
          ? "Стрим завис: 90 секунд не пришло ни одного байта. Соединение автоматически разорвано, чтобы не висело вечное колесо. Смените модель или повторите."
          : e?.name === "AbortError" && /hard_limit/i.test(abortReason)
            ? "Достигнут общий потолок стрима (5 мин). Соединение разорвано."
            : e?.name === "AbortError"
              ? "Запрос отменён."
              : e?.message || "";
      toast.error(friendlyChatError(rawMessage));
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = { role: "assistant", content: `⚠️ Ошибка получения ответа.\n\n${rawMessage}` };
        return next;
      });
    } finally {
      if (activeStreamAbortRef.current) activeStreamAbortRef.current = null;
      setStreaming(false);
      setStreamPhase("idle");
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }
  if (!user) return <Navigate to="/auth" replace />;
  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <Card className="p-6 max-w-md text-center">
          <h1 className="text-xl font-semibold mb-2">Доступ ограничен</h1>
          <p className="text-muted-foreground text-sm">Этот раздел доступен только владельцу сайта.</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-background">
      {/* Sidebar */}
      <aside
        className="border-r border-border md:h-screen flex flex-col bg-muted/30 w-full md:w-auto md:shrink-0 relative"
        style={{ width: typeof window !== "undefined" && window.innerWidth >= 768 ? `${sidebarWidth}px` : undefined }}
      >
        <div className="p-3 border-b border-border space-y-2">
          <Button onClick={() => newConversation(null)} className="w-full" size="sm">
            <Plus className="w-4 h-4 mr-2" />Новый диалог
          </Button>
          <Button onClick={createFolder} className="w-full" size="sm" variant="outline">
            <FolderPlus className="w-4 h-4 mr-2" />Новая папка
          </Button>
        </div>
        <ScrollArea className="flex-1">
          <div className="p-2 space-y-1">
            {conversations.length === 0 && folders.length === 0 && (
              <p className="text-xs text-muted-foreground p-3 text-center">История пуста</p>
            )}

            {/* Folders */}
            {folders.map((f) => {
              const items = conversations.filter((c) => c.folder_id === f.id);
              const isOpen = openFolders[f.id] ?? true;
              return (
                <div
                  key={f.id}
                  className={`space-y-0.5 rounded-md ${dragOverFolder === f.id ? "bg-primary/10 ring-1 ring-primary/40" : ""}`}
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes("application/x-conv-id")) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      setDragOverFolder(f.id);
                    }
                  }}
                  onDragLeave={() => setDragOverFolder((cur) => (cur === f.id ? null : cur))}
                  onDrop={(e) => {
                    const id = e.dataTransfer.getData("application/x-conv-id");
                    setDragOverFolder(null);
                    if (id) moveConversation(id, f.id);
                  }}
                >
                  <div className="group flex items-center gap-1 rounded-md px-1 py-1.5 hover:bg-accent">
                    <button
                      type="button"
                      onClick={() => toggleFolder(f.id)}
                      className="flex items-center gap-1 flex-1 min-w-0 text-left"
                    >
                      {isOpen ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
                      {isOpen ? <FolderOpen className="w-3.5 h-3.5 shrink-0 text-primary" /> : <Folder className="w-3.5 h-3.5 shrink-0 text-primary" />}
                      <span className="text-sm font-medium truncate">{f.name}</span>
                      <span className="text-xs text-muted-foreground">{items.length}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); newConversation(f.id); }}
                      className="opacity-0 group-hover:opacity-100 p-1 hover:text-primary"
                      aria-label="Новый чат в папке"
                      title="Новый чат в папке"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button className="opacity-0 group-hover:opacity-100 p-1" aria-label="Действия">
                          <MoreVertical className="w-3.5 h-3.5" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => renameFolder(f)}>
                          <Pencil className="w-3.5 h-3.5 mr-2" />Переименовать
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => deleteFolder(f)} className="text-destructive">
                          <Trash2 className="w-3.5 h-3.5 mr-2" />Удалить папку
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  {isOpen && (
                    <div className="pl-5 space-y-0.5">
                      {items.length === 0 && (
                        <p className="text-xs text-muted-foreground px-2 py-1">Пусто</p>
                      )}
                      {items.map((c) => (
                        <ConvRow
                          key={c.id}
                          conv={c}
                          active={activeId === c.id}
                          folders={folders}
                          onOpen={() => setActiveId(c.id)}
                          onDelete={() => deleteConversation(c.id)}
                          onMove={(fid) => moveConversation(c.id, fid)}
                          onRename={() => renameConversation(c)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Unfiled */}
            {(() => {
              const unfiled = conversations.filter((c) => !c.folder_id);
              if (!folders.length) {
                return unfiled.map((c) => (
                  <ConvRow
                    key={c.id}
                    conv={c}
                    active={activeId === c.id}
                    folders={folders}
                    onOpen={() => setActiveId(c.id)}
                    onDelete={() => deleteConversation(c.id)}
                    onMove={(fid) => moveConversation(c.id, fid)}
                          onRename={() => renameConversation(c)}
                  />
                ));
              }
              return (
                <div
                  className={`space-y-0.5 pt-1 rounded-md ${dragOverFolder === "unfiled" ? "bg-primary/10 ring-1 ring-primary/40" : ""}`}
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes("application/x-conv-id")) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      setDragOverFolder("unfiled");
                    }
                  }}
                  onDragLeave={() => setDragOverFolder((cur) => (cur === "unfiled" ? null : cur))}
                  onDrop={(e) => {
                    const id = e.dataTransfer.getData("application/x-conv-id");
                    setDragOverFolder(null);
                    if (id) moveConversation(id, null);
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setUnfiledOpen((v) => !v)}
                    className="flex items-center gap-1 w-full text-left rounded-md px-1 py-1.5 hover:bg-accent"
                  >
                    {unfiledOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Без папки</span>
                    <span className="text-xs text-muted-foreground">{unfiled.length}</span>
                  </button>
                  {unfiledOpen && (
                    <div className="pl-5 space-y-0.5">
                      {unfiled.map((c) => (
                        <ConvRow
                          key={c.id}
                          conv={c}
                          active={activeId === c.id}
                          folders={folders}
                          onOpen={() => setActiveId(c.id)}
                          onDelete={() => deleteConversation(c.id)}
                          onMove={(fid) => moveConversation(c.id, fid)}
                          onRename={() => renameConversation(c)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </ScrollArea>
        {/* Resize handle (desktop only) */}
        <div
          onMouseDown={(e) => {
            e.preventDefault();
            sidebarResizingRef.current = true;
            document.body.style.cursor = "col-resize";
            document.body.style.userSelect = "none";
          }}
          onDoubleClick={() => setSidebarWidth(288)}
          className="hidden md:block absolute top-0 right-0 h-full w-1.5 -mr-0.5 cursor-col-resize hover:bg-primary/40 active:bg-primary/60 transition-colors z-10"
          title="Потяните, чтобы изменить ширину (двойной клик — сбросить)"
          aria-label="Изменить ширину панели"
          role="separator"
        />
      </aside>

      {/* Main chat */}
      <main className="flex-1 flex flex-col md:h-screen">
        <header className="border-b border-border px-4 pt-3 pb-3 flex flex-col gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-lg font-semibold truncate">Мультимодальный ассистент профессора</h1>
            <ThreadPatientBadge value={threadPatient} onChange={updateThreadPatient} variant="header" />
            {threadPatient?.id && (
              <a
                href={`/admin/patients/${threadPatient.id}/metabolic-map`}
                className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded border border-border hover:bg-accent transition-colors"
                title="Метаболическая карта пациента"
              >
                <Activity className="w-3.5 h-3.5" />Метаб. карта
              </a>
            )}
          </div>
          {threadPatient?.id && (
            <MetabolicMapMiniCard patientId={threadPatient.id} patientName={threadPatient.name} />
          )}
          <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-border overflow-hidden">
            <button
              type="button"
              onClick={() => setSpeed("fast")}
              disabled={streaming}
              className={`px-3 py-1.5 text-xs flex items-center gap-1 transition-colors ${
                speed === "fast" ? "bg-primary text-primary-foreground" : "bg-background hover:bg-accent"
              }`}
              title="Минимальное обдумывание — быстрый ответ"
            >
              <Zap className="w-3.5 h-3.5" />Быстро
            </button>
            <button
              type="button"
              onClick={() => setSpeed("deep")}
              disabled={streaming}
              className={`px-3 py-1.5 text-xs flex items-center gap-1 transition-colors border-l border-border ${
                speed === "deep" ? "bg-primary text-primary-foreground" : "bg-background hover:bg-accent"
              }`}
              title="Расширенное обдумывание — медленнее, но глубже"
            >
              <Brain className="w-3.5 h-3.5" />Вдумчиво
            </button>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCouncil((v) => !v)}
              disabled={streaming}
              className={`px-3 py-1.5 text-xs rounded-md border flex items-center gap-1 transition-colors ${
                council ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-accent border-border"
              }`}
              title="Параллельный опрос Claude, GPT, Gemini, Grok + сводный ответ"
            >
              <Users className="w-3.5 h-3.5" />Консилиум
            </button>
            <button
              type="button"
              onClick={() => { const next = !soundOn; setSoundOn(next); setSoundEnabled(next); }}
              className="px-2 py-1.5 text-xs rounded-md border bg-background hover:bg-accent border-border flex items-center"
              title="Звук по завершении Консилиума"
            >
              {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            </button>
            <Popover open={councilKeysOpen} onOpenChange={setCouncilKeysOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  disabled={streaming}
                  className="px-2 py-1.5 text-xs rounded-md border bg-background hover:bg-accent border-border flex items-center"
                  title="Выбрать модели консилиума"
                >
                  <Settings className="w-3.5 h-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-64 p-3" align="end">
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {COUNCIL_MODEL_CANDIDATES.map((key) => {
                    const label = resolvedModels.find((m) => m.key === key)?.label ?? key;
                    const checked = councilSelectedKeys.includes(key);
                    const isFugu = key === "sakana-fugu";
                    return (
                      <div key={key} className="flex items-start gap-2">
                        <Checkbox
                          id={`council-key-${key}`}
                          checked={checked}
                          onCheckedChange={() =>
                            setCouncilSelectedKeys((prev) =>
                              prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
                            )
                          }
                        />
                        <label
                          htmlFor={`council-key-${key}`}
                          className="text-sm leading-tight cursor-pointer"
                          title={isFugu ? "Fugu Ultra дороже остальных моделей ($5/$30 за 1М токенов)" : undefined}
                        >
                          {label}
                          {isFugu && (
                            <span className="block text-xs text-muted-foreground mt-0.5">
                              Fugu Ultra дороже остальных моделей ($5/$30 за 1М токенов)
                            </span>
                          )}
                        </label>
                      </div>
                    );
                  })}
                </div>
              </PopoverContent>
            </Popover>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !privateMode;
              setPrivateMode(next);
              if (next && activeId && !isPrivateConv(activeId)) {
                // Start a fresh private chat to avoid writing into the saved one
                newConversation(null);
              }
              if (!next && isPrivateConv(activeId)) {
                // Leaving private mode while in a private chat: close it (no trace left)
                setActiveId(null);
                setMessages([]);
              }
              toast.success(next ? "🔒 Приватный режим включён — переписка не сохраняется" : "Приватный режим выключен");
            }}
            disabled={streaming}
            className={`px-3 py-1.5 text-xs rounded-md border flex items-center gap-1 transition-colors ${
              privateMode || isPrivateConv(activeId)
                ? "bg-destructive text-destructive-foreground border-destructive"
                : "bg-background hover:bg-accent border-border"
            }`}
            title="Приватный режим: переписка не сохраняется ни в истории, ни в базе. Удаляется бесследно при закрытии."
          >
            <Lock className="w-3.5 h-3.5" />Приватно
          </button>
          <Link
            to="/cabinet/agent"
            className="px-3 py-1.5 text-xs rounded-md border bg-gradient-to-r from-primary/90 to-purple-600 text-primary-foreground border-primary hover:opacity-90 flex items-center gap-1 transition-opacity"
            title="Агентный режим: ИИ автономно ищет, анализирует, готовит назначения"
          >
            <Bot className="w-3.5 h-3.5" />🤖 Агент</Link>
          <Link
            to="/cabinet/vault"
            className="px-3 py-1.5 text-xs rounded-md border bg-card hover:bg-muted flex items-center gap-1"
            title="Vault — заметки, [[wiki-ссылки]], граф связей (как Obsidian)"
          >
            🗂 Vault
          </Link>
          <Select value={model} onValueChange={setModel} disabled={streaming || council}>
            <SelectTrigger className="w-[300px]">
              <SelectValue>
                {(() => {
                  const r = currentResolved;
                  if (r) return `${r.emoji} ${r.label}${!r.available ? " · недоступно" : ""}`;
                  if (currentLive) return `🧪 ${currentLive.name || currentLive.id}`;
                  return `⚠ ${model}`;
                })()}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <div className="px-2 py-1 text-[10px] uppercase tracking-wide text-muted-foreground">Быстрые</div>
              {fastModels.map((m) => (
                <SelectItem key={m.key} value={m.id} title={buildModelTooltip(m)}>
                  <span className="flex items-center gap-1">
                    <span>{m.emoji}</span>
                    <span>{m.label}</span>
                    {!m.available && <span className="text-[10px] text-amber-600 ml-1" title="Слаг не найден в live-списке OpenRouter — будет использован серверный fallback">⚠ fallback</span>}
                  </span>
                </SelectItem>
              ))}
              <div className="px-2 py-1 mt-1 text-[10px] uppercase tracking-wide text-muted-foreground">Глубокие</div>
              {deepModels.map((m) => (
                <SelectItem key={m.key} value={m.id} title={buildModelTooltip(m)}>
                  <span className="flex items-center gap-1">
                    <span>{m.emoji}</span>
                    <span>{m.label}</span>
                    {!m.available && <span className="text-[10px] text-amber-600 ml-1" title="Слаг не найден в live-списке OpenRouter — будет использован серверный fallback">⚠ fallback</span>}
                  </span>
                </SelectItem>
              ))}

              {imageModels.length > 0 && (
                <>
                  <div className="px-2 py-1 mt-1 text-[10px] uppercase tracking-wide text-muted-foreground border-t border-border/50 pt-2">🎨 Иллюстрации</div>
                  {imageModels.map((m) => (
                    <SelectItem key={m.key} value={m.id} title={m.hint || m.id}>
                      <span className="flex items-center gap-1">
                        <span>{m.emoji}</span>
                        <span>{m.label}</span>
                        {m.hint && <span className="text-[10px] text-muted-foreground ml-1">· {m.hint}</span>}
                      </span>
                    </SelectItem>
                  ))}
                </>
              )}
              {currentResolved == null && currentLive && (
                <>
                  <div className="px-2 py-1 mt-1 text-[10px] uppercase tracking-wide text-muted-foreground">Расширенный выбор</div>
                  <SelectItem value={model}>🧪 {currentLive.name || currentLive.id}</SelectItem>
                </>
              )}
            </SelectContent>
          </Select>
          <button
            type="button"
            onClick={() => setExtendedPickerOpen(true)}
            disabled={streaming || council}
            className="px-2.5 py-1.5 text-xs rounded-md border border-border bg-background hover:bg-accent flex items-center gap-1 disabled:opacity-40"
            title={modelKnown
              ? `Выбрать любую модель из живого списка OpenRouter\n\nТекущая: ${buildModelTooltip(currentResolved ?? { key: "live", label: currentLive?.name || model, tier: "fast", emoji: "🧪", id: model, available: true, liveInfo: currentLive, source: model.startsWith("venice/") ? "venice" : "openrouter", kind: "text" })}`
              : `⚠ Слаг ${model} не найден в OpenRouter — может вернуть 404`}
          >
            <Search className="w-3.5 h-3.5" />Ещё
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                disabled={messages.length === 0}
                className="px-2.5 py-1.5 text-xs rounded-md border border-border bg-background hover:bg-accent flex items-center gap-1 disabled:opacity-40"
                title="Экспорт всего диалога"
              >
                <Download className="w-3.5 h-3.5" />Экспорт
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onClick={async () => {
                  const ok = await copyToClipboard(messagesToMarkdown(messages as ExportMessage[]));
                  ok ? toast.success("Скопировано") : toast.error("Не удалось скопировать");
                }}
              >
                <Copy className="w-3.5 h-3.5 mr-2" /> Копировать (Markdown)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => downloadMarkdown(messagesToMarkdown(messages as ExportMessage[]))}>
                <FileCode2 className="w-3.5 h-3.5 mr-2" /> Скачать .md
              </DropdownMenuItem>
              <DropdownMenuItem onClick={async () => { await downloadDocx(messages as ExportMessage[]); toast.success("DOCX сохранён"); }}>
                <FileType2 className="w-3.5 h-3.5 mr-2" /> Скачать .docx
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => { const ok = downloadPdf(messages as ExportMessage[]); if (!ok) toast.error("Браузер заблокировал окно печати"); }}>
                <FileDown className="w-3.5 h-3.5 mr-2" /> Скачать .pdf (через печать)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button
            type="button"
            onClick={() => {
              setSystemDraft(systemPrompt);
              setSummarizerDraft(summarizerPrompt);
              setSettingsOpen(true);
            }}
            className="px-2.5 py-1.5 text-xs rounded-md border border-border bg-background hover:bg-accent flex items-center gap-1"
            title="Системные промпты"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
          </div>
        </header>

        <ExtendedModelPicker
          open={extendedPickerOpen}
          onOpenChange={setExtendedPickerOpen}
          onPick={(id) => setModel(id)}
          currentId={model}
        />

        <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>

          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Системные промпты</DialogTitle>
              <DialogDescription>
                Сохраняются локально в этом браузере.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-2">
              <div className="text-xs font-medium text-muted-foreground">
                Основной промпт (обычный чат и модели-участники консилиума)
              </div>
              <Textarea
                value={systemDraft}
                onChange={(e) => setSystemDraft(e.target.value)}
                rows={12}
                className="font-mono text-xs"
              />
              <div className="flex justify-end">
                <Button size="sm" variant="ghost" onClick={() => setSystemDraft(DEFAULT_SYSTEM_PROMPT)}>
                  Вернуть по умолчанию
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-muted-foreground">
                Промпт суммаризатора консилиума
              </div>
              <Textarea
                value={summarizerDraft}
                onChange={(e) => setSummarizerDraft(e.target.value)}
                rows={10}
                className="font-mono text-xs"
              />
              <div className="flex justify-end">
                <Button size="sm" variant="ghost" onClick={() => setSummarizerDraft(DEFAULT_SUMMARIZER_PROMPT)}>
                  Вернуть по умолчанию
                </Button>
              </div>
            </div>

            <DialogFooter className="gap-2 sm:gap-2">
              <Button variant="ghost" onClick={() => setSettingsOpen(false)}>Отмена</Button>
              <Button
                onClick={() => {
                  const sys = systemDraft.trim() || DEFAULT_SYSTEM_PROMPT;
                  const sum = summarizerDraft.trim() || DEFAULT_SUMMARIZER_PROMPT;
                  setSystemPrompt(sys);
                  setSummarizerPrompt(sum);
                  try {
                    window.localStorage.setItem(SYSTEM_PROMPT_LS_KEY, sys);
                    window.localStorage.setItem(SUMMARIZER_PROMPT_LS_KEY, sum);
                  } catch { /* ignore */ }
                  setSettingsOpen(false);
                  toast.success("Промпты сохранены");
                }}
              >
                Сохранить
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>



        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {(isPrivateConv(activeId) || (privateMode && !activeId)) && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 text-destructive px-3 py-2 text-xs flex items-center gap-2">
              <Lock className="w-3.5 h-3.5" />
              Приватный режим: переписка не сохраняется в истории и в базе. После закрытия вкладки или удаления — исчезает бесследно.
            </div>
          )}
          {messagesLoading && messages.length === 0 && (
            <div className="text-center text-muted-foreground text-sm pt-16 animate-pulse">
              Загружаю запрос из истории…
            </div>
          )}
          {!messagesLoading && messages.length === 0 && (
            <div className="text-center text-muted-foreground text-sm pt-16">
              Задайте вопрос. Можно прикрепить изображения или PDF.
            </div>
          )}

          {messages.map((m, i) => (
            <div key={i} className={`flex gap-3 ${m.role === "user" ? "flex-row-reverse" : ""}`}>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                m.role === "user" ? "bg-accent/15" : "bg-primary/15"
              }`}>
                {m.role === "user" ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4 text-primary" />}
              </div>
              {(() => {
                const bubble = (
                  <div className={`rounded-2xl px-4 py-2.5 max-w-[80%] ${
                    m.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted"
                  }`}>
                {m.attachments && m.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-2">
                    {m.attachments.map((a, j) => (
                      <div key={j} className="text-xs flex items-center gap-1 bg-background/40 rounded px-2 py-1">
                        {a.type.startsWith("image/")
                          ? <img src={a.dataUrl} alt={a.name} className="w-16 h-16 object-cover rounded" />
                          : <><FileText className="w-3 h-3" />{a.name}</>}
                      </div>
                    ))}
                  </div>
                )}
                {m.role === "assistant" ? (
                  m.content || m.council || m.image ? (
                    <>
                      {m.council && m.council.length > 0 && (
                        <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1 flex items-center gap-1">
                          <Users className="w-3 h-3" /> Сводный ответ консилиума
                        </div>
                      )}
                      {m.content && m.fulltext ? (
                        <PubmedFulltextAnalysis
                          raw={m.content}
                          meta={m.fulltext}
                          onFollowup={(q) => askFulltextFollowup(m.fulltext!, q)}
                          followupLoading={fulltextFollowupLoading === m.fulltext.pmid}
                        />
                      ) : m.content ? (

                        <ChatMarkdownWith
                          extraComponents={m.pubmed ? {
                            a: ({ href, children, ...props }: any) => {
                              if (typeof href === "string" && href.startsWith("#pubmed-src-")) {
                                return (
                                  <a
                                    href={href}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      const el = document.getElementById(href.slice(1));
                                      if (el) {
                                        el.scrollIntoView({ behavior: "smooth", block: "center" });
                                        el.classList.add("ring-2", "ring-primary");
                                        setTimeout(() => el.classList.remove("ring-2", "ring-primary"), 1400);
                                      }
                                    }}
                                    className="inline-flex items-center px-1 rounded bg-primary/10 text-primary no-underline hover:bg-primary/20 font-medium text-[0.85em] mx-0.5"
                                    {...props}
                                  >
                                    {children}
                                  </a>
                                );
                              }
                              return <a href={href} {...props}>{children}</a>;
                            },
                          } : undefined}
                        >
                          {m.pubmed ? linkifyPubmedCitations(m.content, m.pubmed.sources, i) : m.content}
                        </ChatMarkdownWith>

                      ) : m.image ? null : (
                        <div className="text-xs text-muted-foreground flex items-center gap-2">
                          <Loader2 className="w-3 h-3 animate-spin" /> Сводим ответы…
                        </div>
                      )}
                      {m.image && (
                        <div className="mt-1 space-y-2">
                          {m.image.signedUrl ? (
                            <div className="relative inline-block group">
                              <img
                                src={m.image.signedUrl}
                                alt="Сгенерированное изображение"
                                className="rounded-lg border border-border max-w-full max-h-[600px] object-contain bg-background cursor-zoom-in"
                                loading="lazy"
                                onClick={() => setZoomImage({ url: m.image!.signedUrl!, model: m.image!.model })}
                              />
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setZoomImage({ url: m.image!.signedUrl!, model: m.image!.model }); }}
                                className="absolute top-2 right-2 p-1.5 rounded-md bg-background/80 backdrop-blur border border-border opacity-0 group-hover:opacity-100 transition-opacity hover:bg-background"
                                title="Увеличить"
                                aria-label="Увеличить изображение"
                              >
                                <ZoomIn className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <div className="rounded-lg border border-dashed border-border h-64 flex items-center justify-center text-xs text-muted-foreground">
                              <Loader2 className="w-4 h-4 animate-spin mr-2" /> Подписываем ссылку…
                            </div>
                          )}
                          {m.image.signedUrl && (
                            <div className="text-[10px] leading-snug text-muted-foreground italic max-w-[600px] flex items-start gap-1.5">
                              <Copyright className="w-3 h-3 mt-0.5 flex-shrink-0" />
                              <span>
                                Разработано интеллектуальным ассистентом профессора Тарусина Дмитрия Игоревича для пациента {pendingPatient.name || "(ФИО)"} и существует в единственном экземпляре. tarusin.pro
                              </span>
                            </div>
                          )}
                          <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="font-mono">{m.image.model}</span>
                            {typeof m.image.cost === "number" && m.image.cost > 0 && (
                              <span>· ${m.image.cost.toFixed(4)}</span>
                            )}
                            {m.image.refs && m.image.refs.length > 0 && (
                              <span>· референсов: {m.image.refs.length}</span>
                            )}
                          </div>
                          {m.image.signedUrl && (
                            <div className="flex flex-wrap gap-2">
                              <Button size="sm" variant="outline" onClick={() => downloadImage(m.image!.signedUrl!, `image-${Date.now()}.png`)}>
                                <Download className="w-3.5 h-3.5 mr-1" /> Скачать
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => printImage(m.image!.signedUrl!)}>
                                <Printer className="w-3.5 h-3.5 mr-1" /> Печать A4
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => useGeneratedAsRef(m.image!)}>
                                <ImageIcon className="w-3.5 h-3.5 mr-1" /> Как референс
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => publishToLibrary(i, m.image!)} disabled={publishingMsgIdx === i}>
                                {publishingMsgIdx === i ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <BookmarkPlus className="w-3.5 h-3.5 mr-1" />}
                                В библиотеку
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                      {m.council && m.council.length > 0 && (
                        <Accordion type="single" collapsible className="mt-3 border-t border-border/50 pt-2">
                          <AccordionItem value="answers" className="border-0">
                            <AccordionTrigger className="text-xs py-1 hover:no-underline">
                              Ответы моделей по отдельности ({m.council.length})
                            </AccordionTrigger>
                            <AccordionContent>
                              <div className="space-y-3">
                                {m.council.map((a, k) => (
                                  <div key={k} className="rounded-md bg-background/60 p-2">
                                    <div className="text-[11px] font-mono text-muted-foreground mb-1">{a.model}</div>
                                    {a.error ? (
                                      <div className="text-xs text-destructive">⚠️ {a.error}</div>
                                    ) : (
                                      <ChatMarkdown className="prose prose-xs dark:prose-invert max-w-none text-xs">{a.content}</ChatMarkdown>

                                    )}
                                  </div>
                                ))}
                              </div>
                            </AccordionContent>
                          </AccordionItem>
                        </Accordion>
                      )}
                      {m.batch && m.batch.partial.length > 0 && (
                        <Accordion type="single" collapsible className="mt-3 border-t border-border/50 pt-2">
                          <AccordionItem value="batch" className="border-0">
                            <AccordionTrigger className="text-xs py-1 hover:no-underline">
                              <span className="inline-flex items-center gap-1"><Layers className="w-3 h-3" /> Разбор по подпакетам ({m.batch.partial.length})</span>
                            </AccordionTrigger>
                            <AccordionContent>
                              <div className="space-y-3">
                                {m.batch.partial.map((p, k) => (
                                  <div key={k} className="rounded-md bg-background/60 p-2">
                                    <div className="text-[11px] font-mono text-muted-foreground mb-1">
                                      Подпакет {p.subbatch_index + 1} · {p.files.length} файлов: {p.files.join(", ")}
                                    </div>
                                    {p.error ? (
                                      <div className="text-xs text-destructive">⚠️ {p.error}</div>
                                    ) : (
                                      <ChatMarkdown className="prose prose-xs dark:prose-invert max-w-none text-xs">{p.content || ""}</ChatMarkdown>
                                    )}
                                    {p.per_file_errors && p.per_file_errors.length > 0 && (
                                      <div className="mt-1 text-[11px] text-amber-600">
                                        Не прочитано: {p.per_file_errors.map(f => f.file).join(", ")}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </AccordionContent>
                          </AccordionItem>
                        </Accordion>
                      )}
                      {m.sources && m.sources.length > 0 && (
                        <div className="mt-3 border-t border-border/50 pt-2">
                          <div className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5 flex items-center gap-1">
                            <Globe className="w-3 h-3" /> Источники ({m.sources.length})
                          </div>
                          <ol className="space-y-1 text-xs list-decimal pl-4">
                            {m.sources.map((s, k) => (
                              <li key={k} className="leading-snug">
                                <a
                                  href={s.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-primary hover:underline inline-flex items-start gap-1 break-all"
                                  title={s.url}
                                >
                                  <span>{s.title || s.url}</span>
                                  <ExternalLink className="w-3 h-3 flex-shrink-0 mt-0.5" />
                                </a>
                                {s.title && (
                                  <div className="text-[10px] text-muted-foreground break-all">{s.url}</div>
                                )}
                              </li>
                            ))}
                          </ol>
                        </div>
                      )}
                      {m.pubmed && (
                        <div className="mt-3 border-t border-border/50 pt-2 space-y-2">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                            <span className="uppercase tracking-wide font-semibold">PubMed</span>
                            <span>· Найдено: {m.pubmed.total_count}</span>
                            <span>· Показано: {m.pubmed.sources.length}</span>
                            <a
                              href={`https://pubmed.ncbi.nlm.nih.gov/?term=${encodeURIComponent(m.pubmed.used_query)}`}
                              target="_blank" rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-primary hover:underline ml-auto"
                            >
                              <ExternalLink className="w-3 h-3" /> Открыть в PubMed
                            </a>
                          </div>
                          {m.pubmed.used_query && (
                            <details className="text-[11px] text-muted-foreground">
                              <summary className="cursor-pointer">Использованный запрос</summary>
                              <code className="block mt-1 p-2 bg-background/50 rounded text-[10px] whitespace-pre-wrap break-all">{m.pubmed.used_query}</code>
                            </details>
                          )}
                          <div className="space-y-2">
                            {m.pubmed.sources.map((s, k) => (
                              <div
                                key={s.pmid}
                                id={`pubmed-src-${i}-${s.pmid}`}
                                className="rounded-md transition-shadow scroll-mt-24"
                              >
                                <PubmedSourceCard
                                  index={k + 1}
                                  source={s}
                                  onAnalyze={(src) => {
                                    const userQ = (() => {
                                      for (let x = i - 1; x >= 0; x--) {
                                        if (messages[x]?.role === "user") return messages[x].content;
                                      }
                                      return "";
                                    })();
                                    analyzePubmedArticle(src, userQ);
                                  }}
                                  analyzing={pubmedAnalyzing === s.pmid}
                                />
                              </div>
                            ))}
                          </div>
                          <div className="flex flex-wrap gap-2 pt-1">
                            {m.pubmed.sources.length < m.pubmed.total_count && (
                              <Button
                                type="button" size="sm" variant="outline"
                                onClick={() => loadMorePubmed(i)}
                                disabled={pubmedLoadingMore !== null}
                              >
                                {pubmedLoadingMore === i ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : null}
                                Показать ещё
                              </Button>
                            )}
                            <Button
                              type="button" size="sm" variant="ghost"
                              onClick={() => downloadSourcesDocx(m.pubmed!.sources)}
                            >
                              <FileType2 className="w-3 h-3 mr-1" />Экспорт .docx
                            </Button>
                            <Button
                              type="button" size="sm" variant="ghost"
                              onClick={() => downloadRis(m.pubmed!.sources)}
                            >
                              <FileDown className="w-3 h-3 mr-1" />Экспорт .ris
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span className="tabular-nums flex-1">
                          {councilProgress
                            ? councilProgress.stage === "summarizing"
                              ? `Сборка сводного ответа консилиума… ${elapsedSec}s`
                              : `Опрос моделей консилиума: ${councilProgress.done}/${councilProgress.total} · ${elapsedSec}s`
                            : <>
                                {streamPhase === "connecting" && <>🔌 Соединяюсь с моделью <span className="opacity-70">({model})</span>… {elapsedSec}s</>}
                                {streamPhase === "waiting" && <>✅ Соединение установлено · ⏳ Жду первый токен… {elapsedSec}s</>}
                                {streamPhase === "streaming" && <>📡 Стрим идёт · {elapsedSec}s · {(streamBytes/1024).toFixed(1)} KB · {streamChunks} чанков{ttftMs !== null && <> · TTFT {(ttftMs/1000).toFixed(1)}s</>}</>}
                                {streamPhase === "done" && <>✅ Ответ получен · {elapsedSec}s</>}
                                {streamPhase === "idle" && <>Думаю… {elapsedSec}s</>}
                                {elapsedSec >= 60 && elapsedSec < 240 && streamPhase !== "streaming" && (
                                  <span className="text-xs opacity-70"> · модель размышляет, ответ скоро пойдёт</span>
                                )}
                                {elapsedSec >= 240 && (
                                  <span className="text-xs text-amber-600 dark:text-amber-400"> · долго, риск обрыва — можно отменить и сменить модель</span>
                                )}
                              </>
                          }
                        </span>
                          {!councilProgress && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={cancelActiveStream}
                              className="h-7 px-2 text-xs"
                              title="Остановить текущий запрос"
                            >
                              <Square className="w-3 h-3 mr-1" /> Стоп
                            </Button>
                          )}
                      </div>
                        {!councilProgress && streamStatusLine && (
                          <div className="rounded-md border border-border bg-background/60 px-2 py-1 text-[11px] text-muted-foreground">
                            <div className="font-mono break-all">{streamStatusLine}</div>
                            <div className="mt-0.5 tabular-nums">байты: {streamBytes} · чанки: {streamChunks} · таймаут первого токена: 180s</div>
                          </div>
                        )}
                      <Progress
                        value={
                          councilProgress && councilProgress.total > 0
                            ? councilProgress.stage === "summarizing"
                              ? Math.max(90, Math.min(99, 90 + Math.floor(elapsedSec / 6)))
                              : Math.round((councilProgress.done / councilProgress.total) * 85)
                            : (m.content?.length ?? 0) > 0
                              ? Math.max(genericProgress, 60)
                              : genericProgress
                        }
                        className="h-1.5"
                      />
                      {council && councilStatuses.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-[11px] font-mono">
                          {councilStatuses.map((s) => {
                            const short = s.model.split("/").pop();
                            const icon = s.state === "ok" ? "✓" : s.state === "fail" ? "✗" : "…";
                            const color = s.state === "ok" ? "text-emerald-600 dark:text-emerald-400"
                              : s.state === "fail" ? "text-destructive"
                              : "text-muted-foreground";
                            return (
                              <li key={s.model} className={`flex items-center gap-2 ${color}`}>
                                <span className="w-3 tabular-nums">{icon}</span>
                                <span className="truncate">{short}</span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )
                ) : (
                  <div className="whitespace-pre-wrap text-sm">{m.content}</div>
                )}
                {m.role === "assistant" && m.content && !streaming && (
                  <div className="flex items-center gap-1 mt-2 -mb-1 opacity-70 hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyToClipboard(m.content);
                        ok ? toast.success("Скопировано") : toast.error("Ошибка");
                      }}
                      className="p-1 rounded hover:bg-background/60"
                      title="Копировать"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadMarkdown(m.content, `answer-${i + 1}.md`)}
                      className="p-1 rounded hover:bg-background/60"
                      title="Скачать .md"
                    >
                      <FileCode2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await downloadDocx([{ role: "assistant", content: m.content, model: m.model }], `answer-${i + 1}.docx`, "Ответ");
                        toast.success("DOCX сохранён");
                      }}
                      className="p-1 rounded hover:bg-background/60"
                      title="Скачать .docx"
                    >
                      <FileType2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => { const ok = downloadPdf([{ role: "assistant", content: m.content, model: m.model }], "Ответ"); if (!ok) toast.error("Браузер заблокировал окно печати"); }}
                      className="p-1 rounded hover:bg-background/60"
                      title="Скачать .pdf"
                    >
                      <FileDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => illustrateMessage(i, m.content)}
                      disabled={illustratingMsgIdx !== null || streaming}
                      className="p-1 rounded hover:bg-background/60 disabled:opacity-40"
                      title="Иллюстрировать схемой (генерация изображения по этому ответу)"
                    >
                      {illustratingMsgIdx === i
                        ? <Loader2 className="w-3 h-3 animate-spin" />
                        : <ImageIcon className="w-3 h-3" />}
                    </button>
                    <select
                      value={illustrateModel}
                      onChange={(e) => setIllustrateModel(e.target.value)}
                      disabled={illustratingMsgIdx !== null || streaming}
                      className="text-[10px] bg-transparent border border-border/60 rounded px-1 py-0.5 hover:bg-background/60 disabled:opacity-40 max-w-[140px]"
                      title="Модель для иллюстрации"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {imageModels.length > 0 ? (
                        imageModels.map((im) => (
                          <option key={im.key} value={im.id} disabled={!im.available}>
                            {im.emoji} {im.label}{!im.available ? " (нет)" : ""}
                          </option>
                        ))
                      ) : (
                        <>
                          <option value="google/gemini-3.1-flash-image">⚡ Gemini Flash Image</option>
                          <option value="google/gemini-3-pro-image">💎 Gemini Pro Image</option>
                          <option value="openai/gpt-image-2">🎨 GPT Image 2</option>{/* @gateway-lovable */}
                        </>
                      )}
                    </select>
                    {m.model && <span className="text-[10px] text-muted-foreground ml-auto">{m.model}</span>}
                  </div>
                )}
                {m.model && m.role === "assistant" && (!m.content || streaming) && (
                  <div className="text-[10px] text-muted-foreground mt-1 opacity-60">{m.model}</div>
                )}
                  </div>
                );
                return m.role === "assistant"
                  ? <SelectionContextMenu fullText={m.content} boundPatient={threadPatient} onBoundPatientChange={updateThreadPatient}>{bubble}</SelectionContextMenu>
                  : bubble;
              })()}
            </div>
          ))}
        </div>

        <div className="border-t border-border p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <ThreadPatientBadge value={threadPatient} onChange={updateThreadPatient} variant="inline" />
          </div>

          {pubmedMode && user && (
            <PubmedPanel
              userId={user.id}
              filters={pubmedFilters}
              onFiltersChange={setPubmedFilters}
              disabled={streaming}
            />
          )}
          {!isImageModel && (attachmentUpload.phase !== "idle" || attachments.length > 0) && (
            <div className="space-y-2 rounded-md border border-border bg-muted/30 px-3 py-2">
              {attachmentUpload.phase !== "idle" && (
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    {attachmentUpload.phase === "uploading" ? <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" /> : attachmentUpload.phase === "error" ? <X className="w-3.5 h-3.5 text-destructive" /> : <FileText className="w-3.5 h-3.5 text-primary" />}
                    <span className={attachmentUpload.phase === "error" ? "text-destructive" : "text-foreground"}>{attachmentUpload.detail}</span>
                  </div>
                  {attachmentUpload.total > 0 && (
                    <Progress value={Math.min(100, Math.max(8, Math.round((attachmentUpload.done / attachmentUpload.total) * 100)))} className="h-1" />
                  )}
                </div>
              )}
              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {attachments.map((a, i) => (
                    <div key={i} className="flex items-center gap-1 bg-background rounded px-2 py-1 text-xs border border-border">
                      {a.type.startsWith("image/") ? <ImageIcon className="w-3 h-3" /> : <FileText className="w-3 h-3" />}
                      <span className="max-w-[160px] truncate">{a.name}</span>
                      {a.size ? <span className="text-muted-foreground">· {formatBytes(a.size)}</span> : null}
                      <span className="text-primary">· готов</span>
                      <button
                        onClick={() => setAttachments((p) => p.filter((_, j) => j !== i))}
                        className="hover:text-destructive"
                        aria-label="Убрать"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {isImageModel && (imageRefs.length > 0 || imageUploads.length > 0) && (
            <div className="flex flex-wrap gap-2">
              {imageRefs.map((r, i) => (
                <div key={`r-${i}`} className="relative group">
                  {r.signedUrl ? (
                    <img src={r.signedUrl} alt={r.name || r.path} className="w-16 h-16 object-cover rounded border border-border" />
                  ) : (
                    <div className="w-16 h-16 bg-muted rounded flex items-center justify-center text-[10px] text-muted-foreground">{r.bucket}</div>
                  )}
                  <button
                    onClick={() => setImageRefs((p) => p.filter((_, j) => j !== i))}
                    className="absolute -top-1 -right-1 bg-destructive text-destructive-foreground rounded-full w-4 h-4 flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100 transition-opacity"
                    aria-label="Убрать"
                  >
                    ×
                  </button>
                </div>
              ))}
              {imageUploads.map((u, i) => (
                <div key={`u-${i}`} className="relative group">
                  <img src={u.previewUrl} alt={u.name} className="w-16 h-16 object-cover rounded border border-border" />
                  <button
                    onClick={() => {
                      URL.revokeObjectURL(u.previewUrl);
                      setImageUploads((p) => p.filter((_, j) => j !== i));
                    }}
                    className="absolute -top-1 -right-1 bg-destructive text-destructive-foreground rounded-full w-4 h-4 flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100 transition-opacity"
                    aria-label="Убрать"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          {isImageModel ? (
            <div className="flex items-end gap-2">
              <input
                ref={imageRefFileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => { handleImageRefFiles(e.target.files); e.target.value = ""; }}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => imageRefFileInputRef.current?.click()}
                disabled={streaming}
                aria-label="Приложить референс"
                title="Приложить референс с компьютера (до 4 картинок)"
              >
                <Paperclip className="w-4 h-4" />
              </Button>
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                placeholder={`Опишите изображение — ${currentResolved?.label || "image-модель"} (Enter — сгенерировать)`}
                className="flex-1 min-h-[44px] max-h-40 resize-none"
                disabled={streaming}
              />
              <Button onClick={() => generateImage()} disabled={streaming || !input.trim()} size="icon" title="Сгенерировать">
                {streaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              </Button>
            </div>
          ) : (
          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf,.pdf,.png,.jpg,.jpeg,.webp,.gif,.heic"
              multiple
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => fileInputRef.current?.click()}
              disabled={streaming || attachmentUpload.phase === "uploading" || !attachmentsSupported}
              aria-label="Прикрепить файл"
              title={
                attachmentsSupported
                  ? "Прикрепить PDF/изображение (до 2 файлов, 20 МБ)"
                  : `Модель «${currentLive?.name || model}» не принимает картинки/PDF.\nПодходят: ${visionCapableLabels.length ? visionCapableLabels.join(", ") : "Claude Sonnet, Gemini, GPT-5"}.`
              }
            >
              <Paperclip className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => setBatchDialogOpen(true)}
              disabled={streaming || !user}
              aria-label="Пакетный анализ документов"
              title="Пакетный анализ документов (много PDF/изображений сразу, через Claude)"
            >
              <Layers className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              variant={recording ? "destructive" : "outline"}
              size="icon"
              onClick={recording ? stopRecording : startRecording}
              disabled={streaming || transcribing}
              aria-label={recording ? "Остановить запись" : "Голосовой ввод"}
              title={recording ? "Остановить запись" : "Голосовой ввод (микрофон)"}
              className={recording ? "animate-pulse" : ""}
            >
              {transcribing ? <Loader2 className="w-4 h-4 animate-spin" /> : recording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </Button>
            <Button
              type="button"
              variant={attachProtocol ? "default" : "outline"}
              size="icon"
              onClick={() => setAttachProtocol((v) => !v)}
              disabled={streaming}
              aria-label="Прикреплять активный протокол"
              title={
                attachProtocol
                  ? "К вопросу прикрепляется активный протокол пациента (жалобы, анамнез, статус). Кликните, чтобы выключить."
                  : "Включить автоматическую передачу содержимого активного протокола пациента в вопрос"
              }
            >
              <FileText className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              variant={attachHistory ? "default" : "outline"}
              size="sm"
              onClick={() => setAttachHistory((v) => !v)}
              disabled={streaming || !pendingPatient.id}
              aria-label="Включить полную историю пациента"
              title={
                !pendingPatient.id
                  ? "Сначала привяжите пациента к диалогу"
                  : attachHistory
                    ? `Будет отправлена вся ретроспектива пациента (визиты, УЗИ, анализы, планы, заключения) с таблицей динамики. ${historyCountsHint ? "Последний сбор: " + historyCountsHint : ""}`
                    : "📚 Включить всю историю пациента (все УЗИ, визиты, анализы, прошлые заключения) с хронологией и динамикой"
              }
              className="gap-1 px-2"
            >
              📚 <span className="hidden sm:inline text-xs">История</span>
              {historyCountsHint && attachHistory && (
                <span className="hidden md:inline text-[10px] opacity-75">({historyCountsHint.split(" · ").length})</span>
              )}
            </Button>
            <Button
              type="button"
              variant={webSearch ? "default" : "outline"}
              size="icon"
              onClick={() => setWebSearch((v) => !v)}
              disabled={streaming || council}
              aria-label="Поиск источников"
              title={
                council
                  ? "Поиск недоступен в режиме Консилиум"
                  : webSearch
                    ? `Поиск включён (${searchSource === "pubmed" ? "PubMed" : "Веб"}) — модель опирается на источники`
                    : "Включить поиск источников для этого сообщения"
              }
            >
              <Globe className="w-4 h-4" />
            </Button>
            {webSearch && !council && (
              <div className="flex rounded-md border overflow-hidden text-xs">
                <button
                  type="button"
                  onClick={() => setSearchSource("web")}
                  disabled={streaming}
                  className={`px-2 py-1 ${searchSource === "web" ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
                  title="Поиск в открытом вебе"
                >
                  Веб
                </button>
                <button
                  type="button"
                  onClick={() => setSearchSource("pubmed")}
                  disabled={streaming}
                  className={`px-2 py-1 border-l ${searchSource === "pubmed" ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
                  title="Поиск в PubMed (англоязычная медицинская литература)"
                >
                  PubMed
                </button>
              </div>
            )}
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage();
                }
              }}
              placeholder={pubmedMode ? "Клинический вопрос для поиска в PubMed (Enter — искать)" : "Сообщение (Enter — отправить, Shift+Enter — перенос)"}
              className="flex-1 min-h-[44px] max-h-40 resize-none"
              disabled={streaming}
            />
            <Button onClick={sendMessage} disabled={streaming || attachmentUpload.phase === "uploading" || (!input.trim() && !attachments.length)} size="icon" aria-label="Отправить">
              {streaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </Button>
          </div>
          )}
        </div>
      </main>
      {user && (
        <BatchAnalysisDialog
          open={batchDialogOpen}
          onOpenChange={setBatchDialogOpen}
          userId={user.id}
          conversationId={activeId}
          onResult={handleBatchResult}
        />
      )}
      <Dialog open={publishDialog.open} onOpenChange={(open) => setPublishDialog((d) => ({ ...d, open }))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Опубликовать в библиотеку референсов</DialogTitle>
            <DialogDescription>
              Изображение будет сохранено в вашу личную библиотеку — его можно будет выбирать как референс в новых генерациях.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Название</label>
              <Input
                value={publishDialog.title}
                onChange={(e) => setPublishDialog((d) => ({ ...d, title: e.target.value }))}
                placeholder="Например: лапароскопическая укладка"
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Описание</label>
              <Textarea
                value={publishDialog.description}
                onChange={(e) => setPublishDialog((d) => ({ ...d, description: e.target.value }))}
                placeholder="Контекст использования, детали композиции..."
                rows={3}
              />
              <p className="text-xs text-muted-foreground">Необязательно. Поможет вспомнить, зачем сохраняли.</p>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Теги</label>
              <Input
                value={publishDialog.tags}
                onChange={(e) => setPublishDialog((d) => ({ ...d, tags: e.target.value }))}
                placeholder="через запятую: операционная, дети, схема"
              />
              <p className="text-xs text-muted-foreground">Необязательно. Помогут искать в библиотеке.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPublishDialog((d) => ({ ...d, open: false }))}>Отмена</Button>
            <Button onClick={confirmPublishToLibrary}>Опубликовать</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={printPreview.open} onOpenChange={(open) => setPrintPreview((d) => ({ ...d, open }))}>
        <DialogContent className="sm:max-w-2xl max-sm:inset-0 max-sm:left-0 max-sm:top-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:h-[100dvh] max-sm:max-w-none max-sm:rounded-none">
          <DialogHeader>
            <DialogTitle>Предпросмотр печати A4</DialogTitle>
            <DialogDescription>
              Проверьте компоновку перед отправкой на принтер.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-center py-2">
            <div
              className="bg-white shadow-md border"
              style={{ width: "190mm", maxWidth: "100%", aspectRatio: "210/297" }}
            >
              {printPreview.dataUrl && (
                <img
                  src={printPreview.dataUrl}
                  alt="Предпросмотр A4"
                  className="w-full h-full object-contain"
                />
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPrintPreview({ open: false, dataUrl: null })}>Отмена</Button>
            <Button onClick={confirmPrint}><Printer className="w-4 h-4 mr-2" /> Печать</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!zoomImage} onOpenChange={(open) => { if (!open) setZoomImage(null); }}>
        <DialogContent className="max-w-[98vw] sm:max-w-[95vw] w-[98vw] sm:w-[95vw] h-[95vh] p-2 sm:p-3 bg-background flex flex-col gap-2">
          <DialogHeader className="sr-only">
            <DialogTitle>Просмотр изображения</DialogTitle>
            <DialogDescription>{zoomImage?.model || "Сгенерированное изображение"}</DialogDescription>
          </DialogHeader>
          {zoomImage && (
            <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center bg-muted/30 rounded">
              <img
                src={zoomImage.url}
                alt="Увеличенное изображение"
                className="max-w-full max-h-full object-contain"
              />
            </div>
          )}
          {zoomImage?.model && (
            <div className="text-[11px] text-muted-foreground font-mono text-center flex-shrink-0">{zoomImage.model}</div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
