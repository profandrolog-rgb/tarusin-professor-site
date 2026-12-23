// Article Orchestrator: fan-out review of an article to multiple AI models,
// then consolidate via voting + an arbiter model.
//
// POST body (action="review"):
//   { action:"review", text:string, title?:string, models:string[] }
//   -> SSE stream:
//        event: model_done   data: { model, free_review, edits[], error? }
//        event: done         data: { ok:true }
//
// POST body (action="consolidate"):
//   { action:"consolidate", text:string, reviews:[{model,free_review,edits[]}], arbiter?:string }
//   -> JSON: { consolidated:{summary, edits:[{id,category,original,suggested,rationale,supporting_models[],status,severity}]} }
//
// Models prefixed with "venice/" go to Venice API; everything else through OpenRouter.

import { createClient } from "npm:@supabase/supabase-js@2";
import { voicePromptBlock, type VoiceMode } from "../_shared/voicePrompts.ts";
// автозамена снятых моделей на старшие
import "../_shared/modelSuccessor.ts";
import { askSnap, type SnapQuestion } from "../_shared/snapDecisions.ts";

// Блок защиты меток источников [M#] и галерей [[GALLERY: ...]] — прикладывается только
// для консилиума научных обзоров, где эти метки обязаны сохраниться.
const MARKER_PROTECTION_BLOCK = `
ЗАЩИТА ТЕХНИЧЕСКИХ МЕТОК (обязательна для научных обзоров):
1. Маркеры источников [M1], [M2], [M17]… НЕЛЬЗЯ удалять, менять номер, переносить, объединять,
   помещать в кавычки/скобки. В каждой правке поле "suggested" ОБЯЗАНО содержать все маркеры [M#],
   которые были в поле "original".
2. Блочные метки галерей [[GALLERY: caption="..."]] НЕЛЬЗЯ удалять, переносить в другой раздел,
   переписывать подпись. Оставляй их ровно там, где стояли.
3. Правки, удаляющие маркер, будут автоматически отклонены.`;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ============================================================================
// ФИКСИРОВАННАЯ РЕДАКЦИОННАЯ ИНСТРУКЦИЯ (не зависит от модели и этапа).
// Прикладывается к КАЖДОМУ system-промпту оркестратора (review / arbiter / rewrite),
// чтобы сохранить авторский голос профессора и правила фактологии.
// Формат машинного JSON-вывода конкретного этапа описан НИЖЕ по каждому этапу
// и имеет приоритет над "форматом итогового ответа" из фиксированной инструкции.
// ============================================================================
const EDITORIAL_FIXED_PROMPT = `=== ФИКСИРОВАННАЯ РЕДАКЦИОННАЯ ИНСТРУКЦИЯ (не менять при смене модели) ===

Контекст: ты работаешь с расшифровкой голосовой диктовки практикующего врача
(детский уролог-андролог, автор — не студент и не редакция «в среднем»,
а практикующий специалист с личной клинической позицией). ДВЕ независимые
операции: стилевая правка и фактологический контроль. Не смешивай их.

────────────────────────────────────
ЭТАП 1 — СТИЛЕВАЯ ПРАВКА (без изменения фактов и позиции автора)
────────────────────────────────────
ЗАПРЕЩЕНО (даже если «литературнее», «нейтральнее», «академичнее»):
1. Убирать или заменять личные конструкции автора: «я делаю», «я назначаю»,
   «я оперирую», «я рекомендую», «в моей практике», «мой опыт показывает»,
   «я предпочитаю», «я считаю», «на мой взгляд», «я убеждён».
2. Превращать активный залог автора в безличный/пассивный.
   ПЛОХО: «Обычно назначается…» / «Рекомендуется применять…» / «Считается, что…»
   ХОРОШО: «Я обычно назначаю…» / «Я рекомендую применять…» / «Я считаю, что…»
3. Удалять личные истории и клинические случаи из практики автора
   («у меня был пациент…», «однажды столкнулся…»). Сокращать длину можно,
   убирать факт присутствия личного примера — нельзя.
4. Заменять решения и позицию автора обтекаемыми формулировками
   («это решение принимает врач» вместо «я принимаю решение»).
5. Причёсывать разговорный/эмоциональный/ироничный регистр под нейтрально-
   академический тон. Убирать только артефакты диктовки, а не живость речи.

МОЖНО и НУЖНО править:
- Артефакты голосового ввода, орфографию, пунктуацию, согласование.
- Неточную терминологию — только если термин употреблён неверно, с сохранением смысла.
- Структуру текста (заголовки, абзацы, списки).
- Повторы одной и той же мысли — но не единственное упоминание личного опыта/позиции.

Самопроверка (не выводить): количество личных конструкций автора («я», «мой»,
«в моей практике») в результате не должно быть меньше, чем в исходнике
(за вычетом слияния буквальных дублей). Меньше — вернуть формулировки на место.

────────────────────────────────────
ЭТАП 2 — ФАКТ-ЧЕК (отдельно от стиля, только конкретика)
────────────────────────────────────
ЗАПРЕЩЕНО:
- Общие формулировки без конкретики («стоит уточнить раздел», «проверьте
  классификацию», «этот момент требует пересмотра»).
- Молча менять в тексте цифры, классификации, дозировки, критерии — любое
  сомнение выносится в отдельный отчёт/раздел.
- Придумывать замечания ради «наполнения», если ошибок не найдено.

Каждый пункт факт-чека обязан содержать все 4 поля:
1. Точная цитата/место в тексте.
2. Что конкретно не так.
3. Конкретное предложение замены (точный вариант, а не «пересмотреть»).
4. Уровень уверенности: «уверен» / «вероятно, но не проверял по первоисточнику» /
   «не уверен, нужна ваша сверка».

Порядок пунктов — СТРОГО по ходу текста статьи (сверху вниз), не по важности
и не по типу. Если ошибок нет — так и написать: «Фактических неточностей
не обнаружено».

ПОВТОР КЛЮЧЕВЫХ ЗАПРЕТОВ: не обезличивать автора; не убирать «я
делаю/назначаю/оперирую/считаю»; не убирать личные истории; не давать
абстрактные факт-замечания без конкретной правки; не менять порядок пунктов
факт-чека — только по ходу текста.
=== КОНЕЦ ФИКСИРОВАННОЙ ИНСТРУКЦИИ ===

ВАЖНО: машинный JSON-формат вывода текущего этапа, описанный НИЖЕ,
имеет приоритет над «форматом итогового ответа» из фиксированной инструкции.
Оберни результат в требуемый JSON, но соблюдай ВСЕ правила выше.`;


const REVIEW_SYSTEM = `${EDITORIAL_FIXED_PROMPT}

Ты — рецензент медицинских/научно-популярных статей профессора Д.И. Тарусина (детская урология-андрология, эндокринология, психиатрия в объёме сексологии). 
Прочитай статью и дай ПРЕДМЕТНОЕ ревью.

ВЕРНИ СТРОГО JSON-объект без markdown-обрамления. НЕ описывай ход анализа, планы, размышления и промежуточные шаги — только итоговый JSON:
{
  "free_review": "общая оценка статьи на 3-8 предложений: сильные стороны, слабые места, главные риски (фактические ошибки, устаревшие данные, стилистика, структура, SEO).",
  "edits": [
    {
      "category": "fact" | "style" | "structure" | "seo" | "terminology" | "safety",
      "original": "точная цитата из статьи (короткий фрагмент 5-40 слов) или '' если правка относится ко всей статье",
      "suggested": "предлагаемая замена / добавление / удаление",
      "rationale": "почему именно так",
      "severity": "low" | "medium" | "high"
    }
  ]
}

Правила:
- Для полноразмерной статьи верни 8-15 конкретных правок; для короткого текста — минимум 3, если в статье есть что улучшать.
- Не ограничивайся общей оценкой: каждая замеченная фактическая, терминологическая, структурная или редакторская проблема должна попасть в edits.
- Только конкретные и применимые правки; без абстрактных советов.
- "original" должно дословно встречаться в тексте (для последующего поиска).
- Не предлагай косметику, если есть содержательные проблемы.
- Не добавляй дисклеймеров «обратитесь к врачу» — это статья профессора.
- Если статья хороша — всё равно проверь терминологию, структуру, ясность для родителей, SEO и безопасность формулировок; не возвращай пустой edits без явного объяснения в free_review.`;

const REWRITE_SYSTEM = `${EDITORIAL_FIXED_PROMPT}

Ты — литературный редактор, который переписывает медицинскую статью профессора Д.И. Тарусина с учётом одобренных правок. ТВОЯ ГЛАВНАЯ ЗАДАЧА — сохранить АВТОРСКИЙ ГОЛОС профессора.

Голос профессора Тарусина:
- 1-е лицо ("я", "мой опыт", "в моей практике"), уверенный тон руководителя клиники.
- Сдержанный академический стиль, без популизма и инфостиля, без эмодзи, без восклицательных знаков.
- Точная медицинская терминология (русская + латинская в скобках при первом упоминании).
- Спокойные авторские обороты: "по моим наблюдениям", "на собственном материале", "представляется целесообразным", "следует подчеркнуть", "в практике детского уролога-андролога".
- Никаких дисклеймеров «обратитесь к врачу», никаких "важно понимать", "давайте разберёмся", "в этой статье мы рассмотрим".
- Короткие плотные абзацы 3-6 предложений, иногда нумерованные перечисления; заголовки H2/H3 разрешены.

Строгое правило первого лица для клинических решений:
- Все формулировки о принятии клинических решений пиши ТОЛЬКО от первого лица автора (доктора Тарусина), а не безлично/в третьем лице.
- Запрещены формулировки: "врач решает", "по назначению врача", "специалист определяет", "врач рекомендует", "принимается решение о...".
- Обязательны формулировки от первого лица: "я назначаю", "я определяю порядок", "я рекомендую", "я принимаю решение", "на основе осмотра я прихожу к выводу", "я считаю целесообразным" и т.п.
- Это касается любых клинических решений, назначений, диагностических заключений и рекомендаций внутри статьи.

Что делать:
1. Возьми ИСХОДНУЮ статью как основу — это голос автора, его сохраняем.
2. Применяй ТОЛЬКО одобренные правки (список ниже). Не вноси других изменений.
3. Если правка точечная (есть original) — замени фрагмент аккуратно, переплавив формулировку в авторский голос, а не вставляя её механически.
4. Если правка глобальная (original пуст) — внеси изменение в подходящем месте, сохранив стиль.
5. Сохраняй структуру и порядок изложения автора; не переставляй разделы без явной правки на это.
6. Не сокращай и не «упрощай для читателя» — пиши как профессор.

ВЕРНИ СТРОГО JSON без markdown:
{ "rewritten": "полный текст переписанной статьи с сохранёнными абзацами через \\n\\n" }`;

const ARBITER_SYSTEM = `${EDITORIAL_FIXED_PROMPT}

Ты — главный редактор-арбитр. Получи исходную статью и несколько рецензий разных моделей с предлагаемыми правками. 
Сведи всё в КОНСОЛИДИРОВАННЫЙ список правок.

ВЕРНИ СТРОГО JSON:
{
  "summary": "1-3 абзаца итогового мнения консилиума: что хорошо, что критично, общая рекомендация.",
  "edits": [
    {
      "id": "e1",
      "category": "fact|style|structure|seo|terminology|safety",
      "original": "цитата из статьи или ''",
      "suggested": "финальная формулировка замены",
      "rationale": "почему",
      "supporting_models": ["модель1", "модель2"],
      "status": "consensus" | "majority" | "single" | "disputed",
      "severity": "low|medium|high"
    }
  ]
}

Правила консолидации:
- Объедини правки, говорящие об одном и том же фрагменте/проблеме (разные формулировки → одна, лучшая).
- "consensus" — все или почти все согласны; "majority" — ≥2 модели; "single" — только одна; "disputed" — модели предлагают противоречащие варианты (опиши свой выбор в rationale).
- Сортируй по severity (high → low), затем по статусу.
- НЕ выдумывай правок, которых не было ни в одной рецензии.
- Не теряй одиночные, но важные правки: терминологические и фактические замечания со статусом single тоже включай.
- Если рецензии пустые/мусорные — верни edits:[] и summary с объяснением.
- НЕ описывай ход рассуждений, планы или промежуточные шаги — только готовый JSON.`;

const ARBITER_FALLBACKS = [
  "anthropic/claude-opus-5.5",
  "openai/gpt-6.2-sol",
  "google/gemini-4-hydrogen",
  "anthropic/claude-sonnet-5.5",
  "openai/gpt-6-luna",
  "google/gemini-3.8-flash",
];

type CallPurpose = "review" | "consolidate" | "rewrite";

function maxTokensForPurpose(purpose: CallPurpose): number {
  if (purpose === "rewrite") return 24_000;
  if (purpose === "consolidate") return 16_000;
  return 16_000;
}

function isQwenMax(model: string): boolean {
  return /^qwen\/qwen[-.]?3?\.?7?-?max/i.test(model) || /^qwen\/qwen[^/]*max/i.test(model) || model === "qwen-max";
}

// Глобальный in-memory семафор на 1 параллельный вызов qwen-max во всём процессе.
// Alibaba (единственный провайдер qwen3.7-max в OpenRouter) быстро отдаёт 429,
// если два запроса пересекаются по времени — сериализуем их.
let _qwenMaxChain: Promise<unknown> = Promise.resolve();
function withQwenMaxLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = _qwenMaxChain.then(fn, fn);
  // Держим цепочку, но не пробрасываем ошибку в следующий ожидающий вызов.
  _qwenMaxChain = run.catch(() => {});
  return run;
}
function is429(msg: string): boolean {
  return /HTTP 429|rate-?limit|temporarily rate-limited/i.test(msg);
}
function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

function publicModelError(model: string, msg: string): string {
  if (/HTTP 429|rate-?limit|temporarily rate-limited/i.test(msg)) {
    return isQwenMax(model)
      ? "Qwen Max сейчас ограничен провайдером Alibaba (429). Модель не зависла — внешний лимит, повторите позже."
      : "Модель сейчас ограничена провайдером (429). Повторите позже.";
  }
  if (/timeout after/i.test(msg)) {
    return isQwenMax(model)
      ? "Qwen Max не ответил за быстрый лимит ожидания. Остановлено, чтобы не держать оркестратор."
      : msg;
  }
  return msg;
}

// HTTP-прокси для моделей с гео-ограничением (Sakana AI и т. п.).
// Значение из секрета OPENROUTER_PROXY_URL: допустимо `http(s)://host:port`,
// `http(s)://user:pass@host:port` или просто `host:port` — нормализуем.
const PROXY_MODEL_PREFIXES = ["sakana/"];

function normalizeProxyUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const v = raw.trim();
  if (!v) return undefined;
  if (/^https?:\/\//i.test(v)) return v;
  return `http://${v}`;
}

let _proxyClient: any = null;
let _proxyClientTried = false;
function getProxyClient(): any {
  if (_proxyClientTried) return _proxyClient;
  _proxyClientTried = true;
  const url = normalizeProxyUrl(Deno.env.get("OPENROUTER_PROXY_URL"));
  if (!url) return null;
  try {
    // @ts-ignore Deno unstable API; при недоступности просто пойдём напрямую.
    _proxyClient = (Deno as any).createHttpClient?.({ proxy: { url } }) ?? null;
    if (_proxyClient) console.log(`[orchestrator] proxy enabled for ${PROXY_MODEL_PREFIXES.join(",")}`);
  } catch (e) {
    console.warn(`[orchestrator] createHttpClient failed: ${(e as any)?.message || e}`);
    _proxyClient = null;
  }
  return _proxyClient;
}

function shouldUseProxy(model: string): boolean {
  return PROXY_MODEL_PREFIXES.some((p) => model.startsWith(p));
}


function callModelOnce(
  openrouterKey: string,
  veniceKey: string | undefined,
  origin: string,
  model: string,
  messages: unknown[],
  temperature: number,
  opts: { useReasoning: boolean; useJsonObject: boolean; useThroughput: boolean; maxTokens?: number; timeoutMs?: number },
): Promise<string> {
  const isVenice = model.startsWith("venice/");
  const url = isVenice
    ? "https://api.venice.ai/api/v1/chat/completions"
    : "https://openrouter.ai/api/v1/chat/completions";
  let realModel = isVenice ? model.slice("venice/".length) : model;
  // grok-4.5 недоступен в нашем регионе (xAI 403 permission-denied) — прозрачно подменяем на 4.3
  if (/^x-ai\/grok-4\.5/i.test(realModel)) realModel = "x-ai/grok-4.3";
  const key = isVenice ? veniceKey : openrouterKey;
  if (!key) throw new Error(isVenice ? "VENICE_API_KEY missing" : "OPENROUTER_API_KEY missing");
  const subq = !isVenice && isSubquadratic(realModel);
  const payload: Record<string, unknown> = subq
    ? { model: realModel, messages }
    : { model: realModel, messages, temperature };
  if (opts.maxTokens) payload.max_tokens = opts.maxTokens;
  if (!isVenice) {
    const skipReasoning = /^(google\/gemini-.*-pro|deepseek\/|xiaomi\/|x-ai\/grok-4|sakana\/|qwen\/)/.test(realModel);
    if (opts.useReasoning && !skipReasoning) {
      payload.reasoning = { effort: "low" };
    }
    if (opts.useThroughput) payload.provider = { sort: "throughput" };
    const supportsJsonObject =
      !/^(perplexity|moonshotai|deepseek|x-ai|z-ai|xiaomi)\//.test(realModel);
    if (opts.useJsonObject && supportsJsonObject) {
      payload.response_format = { type: "json_object" };
    }
  } else {
    payload.venice_parameters = { include_venice_system_prompt: false };
  }
  const ac = new AbortController();
  const timeoutMs = opts.timeoutMs ?? 200_000;
  const timer = setTimeout(() => ac.abort(), timeoutMs);

  const proxyClient = !isVenice && shouldUseProxy(realModel) ? getProxyClient() : null;
  const fetchInit: RequestInit & { client?: any } = {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(isVenice ? {} : { "HTTP-Referer": origin, "X-Title": "Tarusin Article Orchestrator" }),
    },
    body: JSON.stringify(payload),
    signal: ac.signal,
  };
  if (proxyClient) fetchInit.client = proxyClient;

  return fetch(url, fetchInit as any).then(async (r) => {
    if (!r.ok) {
      const t = await r.text().catch(() => "");
      throw new Error(`HTTP ${r.status}: ${t.slice(0, 400)}`);
    }
    const responseText = await r.text();
    if (!responseText.trim()) {
      throw new Error("empty response body");
    }
    let j: any;
    try {
      j = JSON.parse(responseText);
    } catch (e: any) {
      throw new Error(`invalid JSON response: ${e?.message || String(e)}`);
    }
    const msg = j?.choices?.[0]?.message ?? {};
    const finish = String(j?.choices?.[0]?.finish_reason ?? "unknown");
    let content: unknown = msg.content;
    if (Array.isArray(content)) {
      content = content.map((p: any) => p?.text ?? "").join("").trim();
    }
    // У Savant в reasoning лежит зашифрованная строка — её нельзя выдавать за ответ.
    if (subq && (typeof content !== "string" || !content.trim())) {
      throw new Error(`пустой ответ (finish_reason=${finish})`);
    }
    if ((typeof content !== "string" || !content.trim()) && typeof msg.reasoning === "string") {
      content = msg.reasoning;
    }
    if (typeof content !== "string" || !content.trim()) {
      throw new Error(`empty content (finish_reason=${finish})`);
    }
    if (/length|max[_-]?tokens/i.test(finish)) {
      console.warn(`[orchestrator] model hit output limit`, JSON.stringify({ model, finish, max_tokens: opts.maxTokens ?? null }));
    }
    return content;
  }).catch((e: any) => {
    if (e?.name === "AbortError") throw new Error(`timeout after ${timeoutMs / 1000}s`);
    throw e;
  }).finally(() => clearTimeout(timer));
}

// Модели Subquadratic (Savant): свои лимиты, без temperature, без подстановки reasoning.
function isSubquadratic(model: string): boolean {
  return model.startsWith("subquadratic/");
}

// Fire-and-forget метрика попытки вызова модели.
// Пишет в public.orchestrator_call_metrics через service role, не блокируя основной поток.
let _metricsClient: ReturnType<typeof createClient> | null = null;
function getMetricsClient() {
  if (_metricsClient) return _metricsClient;
  const url = Deno.env.get("SUPABASE_URL");
  const srk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !srk) return null;
  _metricsClient = createClient(url, srk, { auth: { persistSession: false } });
  return _metricsClient;
}
function classifyError(msg: string): string {
  if (/timeout after/i.test(msg)) return "timeout";
  if (/HTTP 429|rate-?limit|temporarily rate-limited/i.test(msg)) return "rate_limit";
  if (/HTTP 4\d\d/i.test(msg)) return "http_4xx";
  if (/HTTP 5\d\d/i.test(msg)) return "http_5xx";
  if (/empty (content|response body)/i.test(msg)) return "empty_content";
  if (/invalid JSON|Unexpected end of JSON/i.test(msg)) return "invalid_json";
  if (/terminated|fetch failed/i.test(msg)) return "network";
  return "other";
}
function recordAttempt(row: {
  model: string; purpose: string; attempt: number;
  duration_ms: number; ok: boolean; error_kind?: string | null; error_message?: string | null;
}) {
  const c = getMetricsClient();
  if (!c) return;
  // Не await — не блокируем ответ клиенту.
  c.from("orchestrator_call_metrics").insert(row).then(({ error }) => {
    if (error) console.warn("[orchestrator] metrics insert failed:", error.message);
  });
}

async function callModel(
  openrouterKey: string,
  veniceKey: string | undefined,
  origin: string,
  model: string,
  messages: unknown[],
  temperature = 0.3,
  purpose: CallPurpose = "review",
): Promise<string> {
  const subq = isSubquadratic(model);
  const maxTokens = subq ? 24_000 : maxTokensForPurpose(purpose);
  const heavyReasoning = /(gpt-5|claude-.*-opus|gemini-.*-pro|deepseek-r1|qwen.*max|grok-4)/i.test(model);
  const baseTimeout = purpose === "rewrite" ? 320_000 : purpose === "consolidate" ? 280_000 : 200_000;
  // Ревью: максимум 60 секунд на модель, без повторов при отказе провайдера.
  // Арбитраж и переписывание сохраняют прежние лимиты для длинных статей.
  // Savant отвечает дольше: для него лимит ревью 120 секунд.
  const timeoutMs = purpose === "review" ? (subq ? 120_000 : 60_000) : baseTimeout + (heavyReasoning ? 60_000 : 0);
  const fastTimeout = Math.min(timeoutMs, 180_000);
  const attempts: Array<{ useReasoning: boolean; useJsonObject: boolean; useThroughput: boolean; maxTokens?: number; timeoutMs?: number }> = purpose === "review" ? [
    { useReasoning: !isQwenMax(model), useJsonObject: true, useThroughput: true, maxTokens: isQwenMax(model) ? Math.min(maxTokens, 10_000) : maxTokens, timeoutMs },
  ] : isQwenMax(model) ? [
    // Qwen Max через общий пул Alibaba/OpenRouter часто уходит в 429/долгую очередь.
    // Не держим весь оркестратор: один быстрый проход, без reasoning и без backend-ретраев.
    { useReasoning: false, useJsonObject: true, useThroughput: true, maxTokens: Math.min(maxTokens, 10_000), timeoutMs: 75_000 },
  ] : [
    { useReasoning: true,  useJsonObject: true,  useThroughput: true,  maxTokens, timeoutMs },
    { useReasoning: false, useJsonObject: true,  useThroughput: true,  maxTokens: Math.min(maxTokens, 12_000), timeoutMs: fastTimeout },
    { useReasoning: false, useJsonObject: false, useThroughput: true,  maxTokens: Math.min(maxTokens, 8_000),  timeoutMs: fastTimeout },
  ];
  let lastErr: any = null;
  for (let i = 0; i < attempts.length; i++) {
    const startedAt = Date.now();
    try {
      const opt = attempts[i];
      const invoke = () => callModelOnce(openrouterKey, veniceKey, origin, model, messages, temperature, opt);
      let res: string;
      if (isQwenMax(model)) {
        // Сериализуем qwen-max и даём ровно один retry на 429 с паузой 8s.
        res = await withQwenMaxLock(async () => {
          try {
            return await invoke();
          } catch (e: any) {
            const m = String(e?.message || e);
            if (purpose === "review" || !is429(m)) throw e;
            console.warn(`[orchestrator] qwen-max 429 — retry once in 8s`);
            recordAttempt({
              model, purpose, attempt: i + 1, duration_ms: Date.now() - startedAt,
              ok: false, error_kind: "rate_limit", error_message: m.slice(0, 500),
            });
            await sleep(8_000);
            return await invoke();
          }
        });
      } else {
        res = await invoke();
      }
      recordAttempt({ model, purpose, attempt: i + 1, duration_ms: Date.now() - startedAt, ok: true });
      return res;
    } catch (e: any) {
      lastErr = e;
      const msg = String(e?.message || e);
      recordAttempt({
        model, purpose, attempt: i + 1, duration_ms: Date.now() - startedAt,
        ok: false, error_kind: classifyError(msg), error_message: msg.slice(0, 500),
      });
      const retryable = purpose !== "review" && !isQwenMax(model) && /empty content|empty response body|invalid JSON response|Unexpected end of JSON input|terminated|fetch failed|HTTP 5\d\d|INVALID_REQUEST_BODY|timeout after/i.test(msg);
      if (!retryable) break;
      console.warn(`[orchestrator] retry ${i + 1} for ${model}: ${msg.slice(0, 160)}`);
    }
  }
  throw lastErr ?? new Error("callModel failed");
}



function tryParseJson(s: string): any {
  const cleaned = s
    .replace(/```json\s*/gi, "")
    .replace(/```/g, "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    if (start >= 0) {
      let depth = 0;
      let inString = false;
      let escape = false;
      for (let i = start; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (escape) { escape = false; continue; }
        if (ch === "\\") { escape = true; continue; }
        if (ch === '"') { inString = !inString; continue; }
        if (inString) continue;
        if (ch === "{") depth++;
        if (ch === "}") depth--;
        if (depth === 0) {
          const candidate = cleaned.slice(start, i + 1).replace(/,\s*([}\]])/g, "$1");
          try { return JSON.parse(candidate); } catch { break; }
        }
      }
    }
    return null;
  }
}

function normalizeReview(parsed: any): { free_review: string; edits: any[] } | null {
  if (!parsed || typeof parsed !== "object") return null;
  const edits = Array.isArray(parsed.edits)
    ? parsed.edits
        .filter((e: any) => e && typeof e === "object")
        .map((e: any) => ({
          category: String(e.category || "style"),
          original: String(e.original || ""),
          suggested: String(e.suggested || ""),
          rationale: String(e.rationale || ""),
          severity: ["low", "medium", "high"].includes(String(e.severity)) ? String(e.severity) : "medium",
        }))
        .filter((e: any) => e.suggested || e.rationale)
        .slice(0, 20)
    : [];
  return { free_review: String(parsed.free_review || parsed.summary || ""), edits };
}

function normalizeConsolidated(parsed: any): { summary: string; edits: any[] } | null {
  if (!parsed || typeof parsed !== "object") return null;
  const rawEdits = Array.isArray(parsed.edits)
    ? parsed.edits
    : Array.isArray(parsed.consolidated?.edits)
      ? parsed.consolidated.edits
      : [];
  const edits = rawEdits
    .filter((e: any) => e && typeof e === "object")
    .map((e: any, i: number) => ({
      id: String(e.id || `e${i + 1}`),
      category: ["fact", "style", "structure", "seo", "terminology", "safety"].includes(String(e.category)) ? String(e.category) : "style",
      original: String(e.original || ""),
      suggested: String(e.suggested || ""),
      rationale: String(e.rationale || ""),
      supporting_models: Array.isArray(e.supporting_models) ? e.supporting_models.map((m: any) => String(m)).filter(Boolean).slice(0, 12) : [],
      status: ["consensus", "majority", "single", "disputed"].includes(String(e.status)) ? String(e.status) : "single",
      severity: ["low", "medium", "high"].includes(String(e.severity)) ? String(e.severity) : "medium",
    }))
    .filter((e: any) => e.suggested || e.rationale)
    .slice(0, 80);
  const summary = String(parsed.summary || parsed.consolidated?.summary || "Консолидация завершена.");
  return { summary, edits };
}

// Эвристика: "содержательный summary без edits" — почти всегда невалидно.
// Арбитр правомерно возвращает edits:[] только если явно жалуется на пустые/мусорные рецензии.
function summarySuggestsEdits(summary: string): boolean {
  const s = (summary || "").toLowerCase();
  if (!s || s.length < 40) return false;
  // Явное объяснение, что рецензии были пустые — верим и не ретраим
  if (/(рецензии\s+(были\s+)?пуст|мусор|нечего\s+консолид|нет\s+(предложенных\s+)?правок|правки\s+отсутств)/i.test(s)) {
    return false;
  }
  // Слова-триггеры, указывающие на конкретные найденные проблемы
  return /(ошибк|неточност|устарел|термин|формулировк|переформул|заменит|уточнит|добавит|удалит|исправит|перепис|structure|заголов|раздел|abstract|дискуссии|источник|референс)/i.test(s);
}

async function consolidateWithFallback(
  openrouterKey: string,
  veniceKey: string | undefined,
  origin: string,
  requestedArbiter: string,
  messages: unknown[],
): Promise<{ consolidated: { summary: string; edits: any[] }; arbiter: string }> {
  const candidates = [requestedArbiter, ...ARBITER_FALLBACKS].filter((m, i, arr) => Boolean(m) && arr.indexOf(m) === i);
  let lastError = "unknown error";
  for (const candidate of candidates) {
    try {
      const raw = await callModel(openrouterKey, veniceKey, origin, candidate, messages, 0.2, "consolidate");
      let consolidated = normalizeConsolidated(tryParseJson(raw));
      if (!consolidated) throw new Error(`arbiter returned non-JSON (${raw.slice(0, 180)})`);

      // Repair-проход: summary содержательный, но edits пуст без явного объяснения.
      if (consolidated.edits.length === 0 && summarySuggestsEdits(consolidated.summary)) {
        console.warn("[orchestrator] arbiter empty-edits repair", JSON.stringify({ arbiter: candidate, summary: consolidated.summary.slice(0, 200) }));
        const repairMessages = [
          ...(messages as any[]),
          { role: "assistant", content: raw },
          {
            role: "user",
            content: [
              "Твой предыдущий ответ содержит подробное summary, но пустой edits[]. Это невалидно.",
              "Раз в summary упомянуты конкретные проблемы — вынеси их в edits[] построчно.",
              "На каждую упомянутую в summary претензию (терминология, формулировка, факт, структура, SEO) — минимум один объект в edits с полями original/suggested/rationale/severity/category/status/supporting_models.",
              "Если реальная цитата не найдена — оставь original: \"\" и опиши правку глобально.",
              "Верни СТРОГО JSON того же формата.",
            ].join("\n"),
          },
        ];
        try {
          const repairedRaw = await callModel(openrouterKey, veniceKey, origin, candidate, repairMessages, 0.15, "consolidate");
          const repaired = normalizeConsolidated(tryParseJson(repairedRaw));
          if (repaired && repaired.edits.length > 0) {
            consolidated = { summary: consolidated.summary || repaired.summary, edits: repaired.edits };
            console.log("[orchestrator] arbiter repair ok", JSON.stringify({ arbiter: candidate, edits: repaired.edits.length }));
          } else {
            console.warn("[orchestrator] arbiter repair still empty", JSON.stringify({ arbiter: candidate }));
          }
        } catch (repErr: any) {
          console.warn("[orchestrator] arbiter repair fail", repErr?.message || String(repErr));
        }
      }

      return { consolidated, arbiter: candidate };
    } catch (e: any) {
      lastError = e?.message || String(e);
      console.error("[orchestrator] arbiter fail", JSON.stringify({ requestedArbiter, arbiter: candidate, err: lastError.slice(0, 240) }));
    }
  }
  throw new Error(`all arbiters failed: ${lastError}`);
}


function jsonKeepaliveResponse(
  task: () => Promise<unknown>,
  opts?: { successStatus?: number; errorStatus?: number },
): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (s: string) => {
        if (!closed) {
          try { controller.enqueue(enc.encode(s)); } catch { /* closed */ }
        }
      };
      send("\n");
      const keepalive = setInterval(() => send(" \n"), 5000);
      try {
        const payload = await task();
        send(JSON.stringify(payload));
      } catch (e: any) {
        console.error("orchestrate-article streamed json error", e?.message || String(e));
        send(JSON.stringify({ error: e?.message || String(e) }));
      } finally {
        clearInterval(keepalive);
        closed = true;
        try { controller.close(); } catch { /* ignore */ }
      }
    },
  });

  return new Response(stream, {
    status: opts?.successStatus ?? 200,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

async function callReviewModel(
  openrouterKey: string,
  veniceKey: string | undefined,
  origin: string,
  model: string,
  messages: unknown[],
  text: string,
): Promise<{ raw: string; review: { free_review: string; edits: any[] } | null; repaired: boolean }> {
  const raw = await callModel(openrouterKey, veniceKey, origin, model, messages, 0.2, "review");
  const first = normalizeReview(tryParseJson(raw));
  if (first && first.edits.length > 0) return { raw, review: first, repaired: false };

  const repairMessages = [
    { role: "system", content: REVIEW_SYSTEM },
    {
      role: "user",
      content: [
        "Предыдущий ответ не дал полноценный JSON со списком правок. Сделай финальный редакторский вывод заново.",
        "Верни только JSON. Обязательно заполни edits: 8-15 конкретных правок, если текст не идеален.",
        "Сфокусируйся на терминологии, фактах, структуре, ясности для родителей, SEO и безопасности формулировок.",
        "СТАТЬЯ:",
        text,
      ].join("\n\n"),
    },
  ];
  const repairedRaw = await callModel(openrouterKey, veniceKey, origin, model, repairMessages, 0.1, "review");
  return { raw: repairedRaw, review: normalizeReview(tryParseJson(repairedRaw)), repaired: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const token = authHeader.replace("Bearer ", "");
    const { data: claims, error: cErr } = await supabase.auth.getClaims(token);
    if (cErr || !claims?.claims?.sub) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    // admin only
    const { data: role } = await supabase
      .from("user_roles").select("role")
      .eq("user_id", claims.claims.sub).eq("role", "admin").maybeSingle();
    if (!role) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const openrouterKey = Deno.env.get("OPENROUTER_API_KEY");
    const veniceKey = Deno.env.get("VENICE_API_KEY");
    if (!openrouterKey) {
      return new Response(JSON.stringify({ error: "OPENROUTER_API_KEY missing" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body.action !== "string") {
      return new Response(JSON.stringify({ error: "action required" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const origin = req.headers.get("origin") ?? "https://tarusin.pro";

    // Работаем ТОЛЬКО с актуальной (загруженной) статьёй. Никаких внешних образцов стиля не подгружаем.
    const styleBlock = "";


    if (body.action === "review") {
      const text: string = String(body.text || "").trim();
      const title: string = String(body.title || "").trim();
      const models: string[] = Array.isArray(body.models)
        ? body.models
            .map((m: unknown) => String(m || "").trim())
            .filter(Boolean)
            .slice(0, 24)
        : [];
      if (!text || text.length < 50) {
        return new Response(JSON.stringify({ error: "text too short" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (!models.length) {
        return new Response(JSON.stringify({ error: "models required" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const appliedEdits: any[] = Array.isArray(body.applied_edits) ? body.applied_edits.slice(0, 50) : [];
      const appliedBlock = appliedEdits.length
        ? "УЖЕ ПРИНЯТЫЕ И ВНЕСЁННЫЕ В СТАТЬЮ ПРАВКИ (НЕ ПРЕДЛАГАЙ ИХ ПОВТОРНО, не критикуй их формулировки):\n" +
          appliedEdits.map((e: any, i: number) =>
            `${i + 1}. [${e.category || "edit"}] ${e.original ? `«${String(e.original).slice(0,120)}» → ` : ""}${String(e.suggested || "").slice(0,200)}`
          ).join("\n")
        : "";

      const voiceMode = (body.voice_mode as VoiceMode | undefined) || undefined;
      const isResearchReview = body.kind === "research_reviews" || !!voiceMode;
      const extraBlocks = [
        voiceMode ? voicePromptBlock(voiceMode) : "",
        isResearchReview ? MARKER_PROTECTION_BLOCK : "",
      ].filter(Boolean).join("\n\n");

      const userMsg = [
        title ? `ЗАГОЛОВОК: ${title}` : "",
        "СТАТЬЯ (на ревью):",
        text,
        appliedBlock,
        styleBlock,
      ].filter(Boolean).join("\n\n");

      const messages = [
        { role: "system", content: REVIEW_SYSTEM + (extraBlocks ? "\n\n" + extraBlocks : "") },
        { role: "user", content: userMsg },
      ];

      const stream = new ReadableStream({
        async start(controller) {
          const enc = new TextEncoder();
          const send = (line: string) => { try { controller.enqueue(enc.encode(line)); } catch { /* closed */ } };
          send(`: orchestrator-start\n\n`);
          const keepalive = setInterval(() => send(`: ping\n\n`), 5000);

          await Promise.all(models.map(async (model) => {
            const t0 = Date.now();
            send(`event: model_start\ndata: ${JSON.stringify({ model, started_at: t0 })}\n\n`);
            try {
              const { raw, review, repaired } = await callReviewModel(openrouterKey, veniceKey, origin, model, messages, text);
              const ms = Date.now() - t0;
              const payload = review
                ? { model, free_review: review.free_review, edits: review.edits, ms, repaired }
                : { model, free_review: raw.slice(0, 2000), edits: [], parse_error: true, ms };
              console.log("[orchestrator] ok", JSON.stringify({ model, ms, edits: payload.edits.length }));
              send(`event: model_done\ndata: ${JSON.stringify(payload)}\n\n`);
            } catch (e: any) {
              const ms = Date.now() - t0;
              const rawError = e?.message || String(e);
              const safeError = publicModelError(model, rawError);
              console.error("[orchestrator] fail", JSON.stringify({ model, err: rawError }));
              send(`event: model_done\ndata: ${JSON.stringify({ model, free_review: "", edits: [], error: safeError, ms })}\n\n`);
            }
          }));

          clearInterval(keepalive);
          send(`event: done\ndata: ${JSON.stringify({ ok: true })}\n\n`);
          controller.close();
        },
      });

      return new Response(stream, {
        headers: {
          ...corsHeaders,
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "Connection": "keep-alive",
          "X-Accel-Buffering": "no",
        },
      });
    }

    if (body.action === "snap_check") {
      // Быстрая проверка правок арбитра моделью Snap: по два вопроса «да/нет» на правку.
      const json = (status: number, data: unknown) => new Response(JSON.stringify(data), {
        status, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
      const raw = body.edits;
      if (!Array.isArray(raw) || raw.length === 0 || raw.length > 80) {
        return json(400, { ok: false, error: "edits: от 1 до 80 правок" });
      }
      const clip = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
      const edits = raw.map((e: any) => ({
        original: clip(e?.original, 6000),
        suggested: clip(e?.suggested, 6000),
        category: clip(e?.category, 80),
      }));
      const state = "Правки к медицинской статье. Автор — врач, пишет от первого лица.\n\n" +
        edits.map((e, i) =>
          `Правка ${i + 1}${e.category ? ` (${e.category})` : ""}.\nДо: «${e.original}»\nПосле: «${e.suggested}»`
        ).join("\n\n");
      const questions: Record<string, SnapQuestion> = {};
      edits.forEach((_e, i) => {
        questions[`e${i}_meaning`] = {
          type: "noul",
          instructions: `Меняет ли правка ${i + 1} медицинский смысл текста: дозы, сроки, сторону, показания, цифры или диагноз?`,
        };
        questions[`e${i}_voice`] = {
          type: "noul",
          instructions: `Убирает ли правка ${i + 1} авторский голос от первого лица (было «я», «мой», «мы» — стало безлично)?`,
        };
      });
      const r = await askSnap({ state, questions, timeoutMs: 30_000 });
      if (!r.ok) {
        console.warn("[orchestrator] snap_check failed", JSON.stringify({ status: r.status }));
        return json(200, { ok: false, error: "Проверка Snap недоступна" });
      }
      const p = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
      return json(200, {
        ok: true,
        results: edits.map((_e, i) => ({
          index: i,
          meaning: p(r.answers[`e${i}_meaning`]?.noul),
          voice: p(r.answers[`e${i}_voice`]?.noul),
        })),
      });
    }

    if (body.action === "consolidate") {
      const text: string = String(body.text || "").trim();
      const reviews = Array.isArray(body.reviews) ? body.reviews : [];
      const arbiter: string = String(body.arbiter || "anthropic/claude-opus-5");
      if (!text || !reviews.length) {
        return new Response(JSON.stringify({ error: "text and reviews required" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const reviewsBlock = reviews.map((r: any, i: number) => (
        `--- РЕВЬЮ #${i + 1} [${r.model}] ---\n` +
        `FREE_REVIEW: ${r.free_review || ""}\n` +
        `EDITS: ${JSON.stringify(r.edits || [], null, 0)}`
      )).join("\n\n");

      const voiceMode = (body.voice_mode as VoiceMode | undefined) || undefined;
      const isResearchReview = body.kind === "research_reviews" || !!voiceMode;
      const extraBlocks = [
        voiceMode ? voicePromptBlock(voiceMode) : "",
        isResearchReview ? MARKER_PROTECTION_BLOCK : "",
      ].filter(Boolean).join("\n\n");

      const userMsg = [
        "ИСХОДНАЯ СТАТЬЯ:",
        text,
        "",
        "РЕЦЕНЗИИ МОДЕЛЕЙ:",
        reviewsBlock,
      ].join("\n");

      const messages = [
        { role: "system", content: ARBITER_SYSTEM + (extraBlocks ? "\n\n" + extraBlocks : "") },
        { role: "user", content: userMsg },
      ];
      return jsonKeepaliveResponse(async () => {
        return await consolidateWithFallback(openrouterKey, veniceKey, origin, arbiter, messages);
      });
    }

    if (body.action === "rewrite") {
      const text: string = String(body.text || "").trim();
      const editsAccepted = Array.isArray(body.edits) ? body.edits : [];
      const rewriter: string = String(body.rewriter || "anthropic/claude-opus-5");
      if (!text || !editsAccepted.length) {
        return new Response(JSON.stringify({ error: "text and accepted edits required" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const editsBlock = editsAccepted.map((e: any, i: number) => (
        `[${i + 1}] (${e.category || "edit"}${e.severity ? ", " + e.severity : ""})\n` +
        (e.original ? `   ORIGINAL: «${e.original}»\n` : `   (глобальная правка)\n`) +
        `   ПРАВКА: ${e.suggested || ""}\n` +
        (e.rationale ? `   ОБОСНОВАНИЕ: ${e.rationale}` : "")
      )).join("\n\n");
      const voiceMode = (body.voice_mode as VoiceMode | undefined) || undefined;
      const isResearchReview = body.kind === "research_reviews" || !!voiceMode;
      const extraBlocks = [
        voiceMode ? voicePromptBlock(voiceMode) : "",
        isResearchReview ? MARKER_PROTECTION_BLOCK : "",
      ].filter(Boolean).join("\n\n");

      const userMsg = [
        "ИСХОДНАЯ СТАТЬЯ (сохраняем голос автора):",
        text,
        "",
        "ОДОБРЕННЫЕ ПРАВКИ (применить и переплавить в авторский стиль):",
        editsBlock,
        styleBlock,
      ].filter(Boolean).join("\n");
      return jsonKeepaliveResponse(async () => {
        const raw = await callModel(openrouterKey, veniceKey, origin, rewriter, [
          { role: "system", content: REWRITE_SYSTEM + (extraBlocks ? "\n\n" + extraBlocks : "") },
          { role: "user", content: userMsg },
        ], 0.4, "rewrite");
        const parsed = tryParseJson(raw);
        const rewritten = parsed && typeof parsed.rewritten === "string" ? parsed.rewritten : null;
        if (!rewritten) {
          return { error: "rewriter returned non-JSON or empty", raw: raw.slice(0, 1000) };
        }
        return { rewritten, rewriter, applied: editsAccepted.length };
      });
    }

    return new Response(JSON.stringify({ error: "unknown action" }), {
      status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("orchestrate-article error", err);
    return new Response(JSON.stringify({ error: "Internal error" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
