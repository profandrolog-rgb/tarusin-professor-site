// AI Chat proxy → OpenRouter with SSE streaming.
// Validates Supabase JWT, forwards {model, messages} to OpenRouter,
// streams chunks back to the client. OPENROUTER_API_KEY never leaves server.
import { createClient } from "npm:@supabase/supabase-js@2";
import { inlineStoragePdfs, PdfInlineError } from "../_shared/inlineStoragePdfs.ts";
import { splitPdf } from "../_shared/pdfSplitter.ts";
// автозамена снятых моделей на старшие
import "../_shared/modelSuccessor.ts";
import { requireRole } from "../_shared/requireRole.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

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

const CHAT_FALLBACK_MODELS = [
  "google/gemini-3.8-flash",
  "anthropic/claude-sonnet-5.5",
  "openai/gpt-5.4-mini",
  "deepseek/deepseek-v4.1-flash",
  "qwen/qwen3.8-flash",
];

const CHAT_MODEL_FALLBACKS: Record<string, string[]> = {
  "google/gemini-4-carbon": ["google/gemini-4-argon", "google/gemini-3.1-pro-preview"],
  "google/gemini-4-argon": ["google/gemini-3.1-pro-preview", "google/gemini-3.8-flash"],
  "google/gemini-4-neon": ["google/gemini-4-carbon", "google/gemini-4-hydrogen"],
  "google/gemini-2.5-pro": ["google/gemini-4-hydrogen", "google/gemini-3.1-pro-preview"],
  "google/gemini-3.1-pro-preview": ["google/gemini-3-flash-preview"],
  "openai/gpt-6-astra-pro": ["openai/gpt-6.1-terra-pro", "openai/gpt-5.5"],
  "openai/gpt-6.2-astra-pro": ["openai/gpt-6.2-sol", "openai/gpt-6.1-terra"],
  "openai/gpt-6.2-sol": ["openai/gpt-6.1-terra", "openai/gpt-6-luna"],
  "openai/gpt-6.1-terra-pro": ["openai/gpt-5.5", "openai/gpt-6-luna"],
  // gpt-5 / gpt-5-mini сняты с OpenRouter 11.12.2026 — старые выборы ведут на преемников.
  "openai/gpt-5": ["openai/gpt-6.2-sol", "openai/gpt-6.1-terra"],
  "openai/gpt-5-mini": ["openai/gpt-6-luna", "openai/gpt-5.4-mini"],
  "anthropic/claude-opus-5.5": ["anthropic/claude-sonnet-5.5"],
  "anthropic/claude-fable-5.2": ["anthropic/claude-sonnet-5.5"],
  "anthropic/claude-opus-4.8": ["anthropic/claude-opus-5.5", "anthropic/claude-sonnet-5.5"],
  "anthropic/claude-opus-5": ["anthropic/claude-opus-5.5", "anthropic/claude-sonnet-5.5"],
  "moonshotai/kimi-k3.1-pro": ["moonshotai/kimi-k3", "qwen/qwen3.8-flash"],
  "moonshotai/kimi-k2-thinking": ["moonshotai/kimi-k3", "moonshotai/kimi-k3.1-pro"],
  "moonshotai/kimi-k3": ["moonshotai/kimi-k3.1-pro", "qwen/qwen3.8-flash"],
  "deepseek/deepseek-v4-pro": ["deepseek/deepseek-v4-flash", "deepseek/deepseek-v3.2"],
};

const unique = (items: string[]) => items.filter((item, index, arr) => Boolean(item) && arr.indexOf(item) === index);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  // Кабинет ИИ открыт только администратору — та же проверка на сервере
  // (служебный ключ backend тоже проходит).
  {
    const denied = await requireRole(req, ["admin"], corsHeaders);
    if (denied) return denied;
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsErr } = await supabase.auth.getClaims(token);
    if (claimsErr || !claimsData?.claims) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body.model !== "string" || !Array.isArray(body.messages)) {
      return new Response(JSON.stringify({ error: "Invalid request body" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const rawModelInput = (body.model as string).replace(/^pubmed:/, "");
    const isVenice = rawModelInput.startsWith("venice/");
    const isPerplexity = rawModelInput.startsWith("perplexity/");
    const rawModel = isVenice
      ? rawModelInput.slice("venice/".length)
      : isPerplexity
        ? rawModelInput.slice("perplexity/".length)
        : rawModelInput;
    const resolvedModel = !isVenice && !isPerplexity && rawModel === "x-ai/grok-4" ? "x-ai/grok-4.3" : rawModel;

    const openrouterKey = Deno.env.get("OPENROUTER_API_KEY");
    const apiKey = isVenice
      ? Deno.env.get("VENICE_API_KEY")
      : isPerplexity
        ? Deno.env.get("PERPLEXITY_API_KEY")
        : openrouterKey;
    if (!apiKey) {
      const keyName = isVenice ? "VENICE_API_KEY" : isPerplexity ? "PERPLEXITY_API_KEY" : "OPENROUTER_API_KEY";
      return new Response(JSON.stringify({ error: `${keyName} not configured` }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const effort: "low" | "medium" | "high" =
      body.reasoning_effort === "high" || body.reasoning_effort === "medium"
        ? body.reasoning_effort
        : "low";
    const systemPrompt = typeof body.system === "string" && body.system.trim()
      ? body.system
      : DEFAULT_SYSTEM_PROMPT;
    const TABLE_FORMAT_RULES =
      "Форматирование таблиц (строго): " +
      "(1) Для простых табличных данных используй валидный GFM-markdown: первая строка заголовков `| A | B | C |`, ОБЯЗАТЕЛЬНАЯ строка-разделитель `| --- | --- | --- |`, далее строки данных. " +
      "(2) Если в ячейках нужны списки/несколько пунктов (например, плюсы/минусы, сравнение опций) — отдавай ПОЛНОЦЕННЫЙ HTML: `<table><thead><tr><th>…</th></tr></thead><tbody><tr><td><ul><li>…</li></ul></td></tr></tbody></table>`. Внутри `<td>` разрешены `<ul>`, `<ol>`, `<li>`, `<br>`, `<strong>`, `<em>`, `<mark>`. " +
      "(3) Никогда не смешивай в одной таблице сырые `|` GFM-синтаксиса и блочные HTML-теги. " +
      "(4) Никогда не выводи разметку таблицы как обычный текст: не оставляй видимыми символы `|`, `||`, `<br>`, `<ul>`, `<li>` без оборачивающей таблицы. Если выбрал HTML — все теги корректно закрыты; если markdown — есть строка-разделитель `---`. " +
      "(5) Не оборачивай таблицу в ```code-блоки.";
    const messagesWithSystem = [
      { role: "system", content: systemPrompt },
      { role: "system", content: TABLE_FORMAT_RULES },
      ...body.messages,
    ];


    // Venice не поддерживает наши PubMed-/web-плагины OpenRouter — отключаем.
    const webSearch = !isVenice && !isPerplexity && body.web_search === true;
    const searchSource: "web" | "pubmed" =
      body.search_source === "pubmed" ? "pubmed" : "web";
    const usePubmed = webSearch && searchSource === "pubmed" && !isPerplexity;

    const hasPdfInput = (body.messages as any[]).some((msg: any) =>
      Array.isArray(msg?.content) && msg.content.some((part: any) =>
        part?.type === "file" && (
          /\.pdf$/i.test(String(part?.file?.filename || "")) ||
          String(part?.file?.file_data || part?.file?.fileData || "").startsWith("data:application/pdf") ||
          String(part?.file?.file_data || part?.file?.fileData || "").toLowerCase().includes(".pdf")
        )
      )
    );

    // PubMed mode: fetch citations and inject them as context
    let pubmedSources: Array<{ url: string; title: string; content: string }> = [];
    let finalMessages = messagesWithSystem;
    if (usePubmed) {
      try {
        const lastUser = [...body.messages].reverse().find((m: any) => m?.role === "user");
        const userText = typeof lastUser?.content === "string"
          ? lastUser.content
          : Array.isArray(lastUser?.content)
            ? lastUser.content.filter((p: any) => p?.type === "text").map((p: any) => p.text).join(" ")
            : "";

        // 1) Ask model to formulate short English PubMed query
        let englishQuery = userText.slice(0, 200);
        try {
          const qResp = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: resolvedModel,
              messages: [
                { role: "system", content: "You translate a clinical question into a concise English PubMed search query (keywords, MeSH-like). Output ONLY the query, no quotes, no explanations." },
                { role: "user", content: userText },
              ],
              max_tokens: 2000,
            }),
          });
          if (qResp.ok) {
            const qJson = await qResp.json();
            const q = qJson?.choices?.[0]?.message?.content?.trim();
            if (q) englishQuery = q.replace(/^["']|["']$/g, "").slice(0, 300);
          }
        } catch (_) { /* fall back to raw text */ }

        console.log("[ai-chat] pubmed query", englishQuery);

        // 2) esearch → PMIDs
        const ncbiKey = Deno.env.get("NCBI_API_KEY");
        const keyParam = ncbiKey ? `&api_key=${ncbiKey}` : "";
        const esearchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=6&sort=relevance&term=${encodeURIComponent(englishQuery)}${keyParam}`;
        const esearchResp = await fetch(esearchUrl);
        const esearchJson = await esearchResp.json();
        const pmids: string[] = esearchJson?.esearchresult?.idlist ?? [];

        if (pmids.length) {
          // 3) esummary + efetch (abstracts) in parallel
          const esummaryUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${pmids.join(",")}${keyParam}`;
          const efetchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&rettype=abstract&retmode=text&id=${pmids.join(",")}${keyParam}`;
          const [sumResp, fetchResp] = await Promise.all([fetch(esummaryUrl), fetch(efetchUrl)]);
          const sumJson = await sumResp.json();
          const abstractsText = await fetchResp.text();

          // Split abstracts (PubMed separates with blank line between records)
          const abstractBlocks = abstractsText.split(/\n\n(?=\d+:\s|\n*PMID-)/g);

          pubmedSources = pmids.map((pmid, i) => {
            const r = sumJson?.result?.[pmid] || {};
            const title = r.title || "(no title)";
            const authors = Array.isArray(r.authors)
              ? r.authors.slice(0, 4).map((a: any) => a?.name).filter(Boolean).join(", ") +
                (r.authors.length > 4 ? ", et al." : "")
              : "";
            const journal = r.fulljournalname || r.source || "";
            const year = (r.pubdate || "").slice(0, 4);
            const doi = Array.isArray(r.articleids)
              ? r.articleids.find((x: any) => x?.idtype === "doi")?.value
              : undefined;
            const abstract = (abstractBlocks[i] || "").trim().slice(0, 1500);
            return {
              url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
              title: `[PMID:${pmid}] ${title}`,
              content: `${authors}. ${journal}. ${year}.${doi ? ` DOI: ${doi}.` : ""}\n${abstract}`,
            };
          });

          // 4) Inject context block before user messages
          const contextBlock = pubmedSources.map((s, i) => {
            const pmid = s.url.match(/\/(\d+)\//)?.[1] ?? "";
            const cleanTitle = s.title.replace(/^\[PMID:\d+\]\s*/, "");
            return `[${i + 1}] ${cleanTitle}${pmid ? ` (PMID:${pmid})` : ""}\n${s.content}`;
          }).join("\n\n");
          const pubmedSystem =
            "Тебе предоставлены пронумерованные аннотации из PubMed по запросу пользователя. Отвечай на русском, по существу клинического вопроса, опираясь на эти источники.\n" +
            "СТРОГИЕ ПРАВИЛА ЦИТИРОВАНИЯ:\n" +
            `• Ссылайся на источники ТОЛЬКО по их порядковому номеру в списке ниже, в формате [1], [2], … [${pubmedSources.length}].\n` +
            "• НИКОГДА не пиши PMID в тексте ответа. Не используй форму [PMID:...] и не выдумывай идентификаторы — настоящие PMID и ссылки уже показаны пользователю в карточках источников.\n" +
            "• Допустимо группировать ссылки: [1, 3] или [2][4]. Если данных недостаточно — скажи прямо.\n\n" +
            "ИСТОЧНИКИ PUBMED (запрос: \"" + englishQuery + "\"):\n\n" + contextBlock;
          finalMessages = [
            { role: "system", content: systemPrompt },
            { role: "system", content: pubmedSystem },
            ...body.messages,
          ];
        } else {
          finalMessages = [
            { role: "system", content: systemPrompt },
            { role: "system", content: `PubMed по запросу "${englishQuery}" не вернул результатов. Сообщи об этом пользователю и ответь на основе собственных знаний, отметив отсутствие источников PubMed.` },
            ...body.messages,
          ];
        }
      } catch (e) {
        console.error("[ai-chat] pubmed error", e);
      }
    }

    const NO_REASONING_RE = /^(google\/gemini-.*-pro|deepseek\/|xiaomi\/|x-ai\/grok-4)/;
    const makePayload = (modelId: string, gateway: "openrouter" | "venice" | "perplexity") => {
      const payload: Record<string, unknown> = {
        model: modelId,
        messages: finalMessages,
        stream: true,
        max_tokens: 16000,
      };
      if (gateway === "openrouter") {
        payload.provider = { sort: "throughput" };
        if (!NO_REASONING_RE.test(modelId)) {
          payload.reasoning = { effort };
        }
        const plugins: unknown[] = [];
        if (webSearch && !usePubmed) plugins.push({ id: "web", max_results: 5 });
        if (hasPdfInput) plugins.push({ id: "file-parser", pdf: { engine: "cloudflare-ai" } });
        if (plugins.length) payload.plugins = plugins;
      } else if (gateway === "venice") {
        payload.venice_parameters = { include_venice_system_prompt: false };
      }
      return payload;
    };


    console.log("[ai-chat] request", JSON.stringify({
      user: claimsData.claims.sub,
      origin: req.headers.get("origin"),
      gateway: isVenice ? "venice" : isPerplexity ? "perplexity" : "openrouter",
      original_model: body.model,
      resolved_model: resolvedModel,
      messages_count: body.messages.length,
    }));

    const selectedAttempt = {
      gateway: (isVenice ? "venice" : isPerplexity ? "perplexity" : "openrouter") as "openrouter" | "venice" | "perplexity",
      model: resolvedModel,
      key: apiKey,
    };
    const fallbackModels = openrouterKey
      ? unique([...(CHAT_MODEL_FALLBACKS[resolvedModel] ?? []), ...CHAT_FALLBACK_MODELS]).filter((m) => m !== resolvedModel)
      : [];
    const attempts = [
      selectedAttempt,
      ...fallbackModels.map((m) => ({ gateway: "openrouter" as const, model: m, key: openrouterKey! })),
    ];

    // Поток открывается СРАЗУ: перебор моделей (до 45 с на попытку) идёт внутри
    // него под heartbeat. Раньше заголовки уходили только после ответа модели,
    // и клиент/шлюзы минуты видели «молчащее» соединение.
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const annotations = pubmedSources.map((s) => ({
      type: "url_citation",
      url_citation: { url: s.url, title: s.title, content: s.content.slice(0, 400) },
    }));
    const annChunk = annotations.length
      ? `data: ${JSON.stringify({ choices: [{ delta: { annotations } }] })}\n\n`
      : "";
    let annotationsSent = false;
    let finished = false;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let currentAbort: AbortController | null = null;
    let usedAttempt = selectedAttempt;
    const outBody = new ReadableStream<Uint8Array>({
      async start(controller) {
        const startedAt = Date.now();
        const send = (chunk: string) => { try { controller.enqueue(enc.encode(chunk)); } catch (_) { /* closed */ } };
        send(`event: status\ndata: ${JSON.stringify({ model: selectedAttempt.model, gateway: selectedAttempt.gateway, phase: "connecting" })}\n\n`);
        const heartbeat = setInterval(() => {
          if (finished) return;
          send(`event: heartbeat\ndata: ${JSON.stringify({
            elapsed_sec: Math.floor((Date.now() - startedAt) / 1000),
            model: usedAttempt.model,
          })}\n\n`);
        }, 10_000);

        try {
          try {
            const inlinedPdf = await inlineStoragePdfs(finalMessages, {
              origin: Deno.env.get("SUPABASE_URL")!,
              serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || undefined,
              splitPdf,
              userId: String(claimsData.claims.sub || ""),
            });
            finalMessages = inlinedPdf.messages;
            if (inlinedPdf.inlined || inlinedPdf.linked || inlinedPdf.omitted.length) console.log("[ai-chat] pdf prepared", JSON.stringify({ inlined: inlinedPdf.inlined, linked: inlinedPdf.linked, split: inlinedPdf.split, omitted: inlinedPdf.omitted.length, bytes: inlinedPdf.bytes }));
          } catch (e: any) {
            console.error("[ai-chat] pdf inline failed", e?.message || String(e));
            send(`event: error\ndata: ${JSON.stringify({
              error: "attachment_unreadable",
              message: e instanceof PdfInlineError ? e.message : "Не удалось подготовить PDF-вложение для модели. Прикрепите файл заново.",
              model: selectedAttempt.model,
            })}\n\n`);
            send("data: [DONE]\n\n");
            return;
          }
          let orResp: Response | null = null;
          let lastErrText = "";
          for (const attempt of attempts) {
            if (finished) break;
            const upstreamUrl = attempt.gateway === "venice"
              ? "https://api.venice.ai/api/v1/chat/completions"
              : attempt.gateway === "perplexity"
                ? "https://api.perplexity.ai/chat/completions"
                : "https://openrouter.ai/api/v1/chat/completions";
            const ac = new AbortController();
            currentAbort = ac;
            const timeout = setTimeout(() => ac.abort(new Error("timeout 45000ms")), 45_000);
            try {
              const resp = await fetch(upstreamUrl, {
                method: "POST",
                headers: {
                  "Authorization": `Bearer ${attempt.key}`,
                  "Content-Type": "application/json",
                  ...(attempt.gateway === "openrouter" ? {
                    "HTTP-Referer": req.headers.get("origin") ?? "https://lovable.app",
                    "X-Title": "Tarusin Cabinet AI",
                  } : {}),
                },
                body: JSON.stringify(makePayload(attempt.model, attempt.gateway)),
                signal: ac.signal,
              });
              if (resp.ok && resp.body) {
                orResp = resp;
                usedAttempt = attempt;
                break;
              }
              lastErrText = await resp.text().catch(() => "");
              console.error("[ai-chat] upstream attempt failed", JSON.stringify({ status: resp.status, model: attempt.model, gateway: attempt.gateway, body_preview: lastErrText.slice(0, 500) }));
              if (resp.status === 402 || resp.status === 429) lastErrText = `HTTP ${resp.status}: ${lastErrText}`;
            } catch (e: any) {
              lastErrText = e?.message || String(e);
              console.error("[ai-chat] upstream attempt failed", JSON.stringify({ model: attempt.model, gateway: attempt.gateway, error: lastErrText }));
            } finally {
              clearTimeout(timeout);
            }
            if (!finished && attempts.length > 1) {
              send(`event: status\ndata: ${JSON.stringify({ model: attempt.model, gateway: attempt.gateway, phase: "fallback" })}\n\n`);
            }
          }

          if (!orResp || !orResp.body) {
            send(`event: error\ndata: ${JSON.stringify({
              error: "all_model_attempts_failed",
              message: `Все модели недоступны. ${lastErrText.slice(0, 500)}`,
              model: selectedAttempt.model,
            })}\n\n`);
            send("data: [DONE]\n\n");
            return;
          }

          console.log("[ai-chat] openrouter response", JSON.stringify({
            status: orResp.status,
            content_type: orResp.headers.get("content-type"),
            used_model: usedAttempt.model,
            used_gateway: usedAttempt.gateway,
          }));
          send(`event: status\ndata: ${JSON.stringify({
            model: usedAttempt.model,
            gateway: usedAttempt.gateway,
            upstream_status: orResp.status,
          })}\n\n`);

          reader = orResp.body.getReader();
          while (true) {
            const read = await Promise.race([
              reader.read(),
              new Promise<{ done: true; value?: undefined; timeout: true }>((resolve) =>
                setTimeout(() => resolve({ done: true, timeout: true }), 180_000)
              ),
            ] as const);

            if ((read as any).timeout) {
              send(`event: error\ndata: ${JSON.stringify({
                error: "upstream_no_tokens_timeout",
                message: "Модель открыла поток, но 180 секунд не прислала ни одного чанка. Поток остановлен вместо вечного ожидания.",
                model: usedAttempt.model,
              })}\n\n`);
              send("data: [DONE]\n\n");
              await reader.cancel().catch(() => null);
              break;
            }

            if (read.done) {
              if (annChunk && !annotationsSent) {
                send(annChunk);
                annotationsSent = true;
                send("data: [DONE]\n\n");
              }
              break;
            }

            const value = read.value;
            const text = dec.decode(value, { stream: true });
            if (annChunk && text.includes("[DONE]")) {
              const cleaned = text.replace(/data:\s*\[DONE\]\s*\n+/g, "");
              if (cleaned) send(cleaned);
              send(annChunk);
              annotationsSent = true;
              send("data: [DONE]\n\n");
            } else {
              try { controller.enqueue(value); } catch (_) { /* closed */ }
            }
          }
        } catch (e: any) {
          send(`event: error\ndata: ${JSON.stringify({
            error: "stream_proxy_error",
            message: e?.message || String(e),
            model: usedAttempt.model,
          })}\n\n`);
        } finally {
          finished = true;
          clearInterval(heartbeat);
          try { controller.close(); } catch (_) { /* closed */ }
        }
      },
      cancel() {
        finished = true;
        currentAbort?.abort();
        reader?.cancel().catch(() => null);
      },
    });

    return new Response(outBody, {
      headers: {
        ...corsHeaders,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
        "X-Requested-Model": selectedAttempt.model,
      },
    });
  } catch (err) {
    console.error("ai-chat error", err);
    return new Response(JSON.stringify({ error: "Internal error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
