// clean-dictation: первичная редактура надиктованного текста через Claude Opus 4.8.
// Удаляет повторы, оговорки, лексические ошибки, сохраняет голос/интонации профессора.
// Никакого додумывания фактов. Возвращает { cleaned: string, model: string }.
import { createClient } from "npm:@supabase/supabase-js@2";
import { fetchWithModelChain } from "../_shared/modelChain.ts";
// автозамена снятых моделей на старшие
import "../_shared/modelSuccessor.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SYSTEM_PROMPT = `Ты — литературный редактор профессора Тарусина. Тебе дана сырая голосовая диктовка статьи.
Задача — аккуратно «причесать» текст:
— убрать слова-паразиты, повторы, оговорки, фальстарты («э-э», «ну вот», «как бы», «то есть в общем», двойные начала фраз);
— исправить очевидные оговорки и лексические/грамматические ошибки распознавания речи (опечатки STT);
— восстановить пунктуацию и разбить на абзацы по смыслу;
— объединить разорванные фразы в связные предложения.

СТРОГИЕ ЗАПРЕТЫ:
— НИЧЕГО НЕ ДОБАВЛЯТЬ от себя: ни фактов, ни выводов, ни рекомендаций, ни вступлений «В данной статье…», ни заголовков, которых не было.
— НЕ ПЕРЕФРАЗИРОВАТЬ ради «литературности» — сохрани авторский голос, интонацию, профессиональные обороты, личные местоимения и стиль профессора.
— НЕ СОКРАЩАТЬ смысловые блоки.
— Не выдумывать дозировки, цифры, названия препаратов, фамилии, ссылки.
— Триггерные фразы вроде «собери статью», «заверши», «готово, собирай», «причеши текст» — это команды редактору, удали их из текста.

Верни ТОЛЬКО причесанный текст статьи, без преамбул, комментариев и markdown-обрамления.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: claims, error: claimsErr } = await supabase.auth.getClaims(authHeader.replace("Bearer ", ""));
    if (claimsErr || !claims?.claims) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const { raw, dictationId } = await req.json();
    if (!raw || typeof raw !== "string" || raw.trim().length < 5) {
      return new Response(JSON.stringify({ error: "raw text is empty" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const openrouterKey = Deno.env.get("OPENROUTER_API_KEY");
    if (!openrouterKey) {
      return new Response(JSON.stringify({ error: "OPENROUTER_API_KEY missing" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const model = "anthropic/claude-opus-5.5";
    // OpenRouter заранее резервирует оплату под максимальный ответ: без предела он берёт
    // потолок модели и при скромном балансе отвечает 402 даже на короткий текст.
    // Ответ — это вычищенная диктовка: ~размер входа + запас.
    const maxTokens = Math.min(32_000, Math.max(2_000, Math.ceil((raw.length / 2) * 1.3)));
    const origin = req.headers.get("origin") || "https://tarusin.pro";

    // Длинная диктовка чистится десятки секунд: сразу отдаём SSE-поток с пингами,
    // чтобы ни шлюз, ни nginx не оборвали «молчащее» соединение (раньше — 502 через ~30 с).
    // Старые вкладки (до обновления сайта) ждут обычный JSON.
    const wantsStream = (req.headers.get("accept") || "").includes("text/event-stream");
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (obj: unknown) => controller.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
        controller.enqueue(enc.encode(": start\n\n"));
        const ping = setInterval(() => { try { controller.enqueue(enc.encode(": ping\n\n")); } catch { /* closed */ } }, 8000);
        try {
          const resp = await fetchWithModelChain("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${openrouterKey}`,
              "Content-Type": "application/json",
              "HTTP-Referer": origin,
              "X-Title": "Tarusin.pro Dictation Cleanup",
            },
            body: JSON.stringify({
              model,
              max_tokens: maxTokens,
              temperature: 0.2,
              messages: [
                { role: "system", content: SYSTEM_PROMPT },
                { role: "user", content: `Сырая диктовка:\n\n${raw}` },
              ],
            }),
          }, { label: "clean-dictation", attemptTimeoutMs: 100000 });
          if (!resp.ok) {
            const body = (await resp.text()).slice(0, 400);
            console.error("[clean-dictation] upstream", resp.status, body);
            send({
              error: resp.status === 402
                ? "Не хватает кредитов OpenRouter на этот объём текста — пополните баланс или разбейте диктовку на части."
                : `Cleaner HTTP ${resp.status}`,
            });
            return;
          }
          const json = await resp.json();
          const cleaned = String(json?.choices?.[0]?.message?.content ?? "").trim();
          if (!cleaned) { send({ error: "empty cleaner response" }); return; }
          if (dictationId) {
            await supabase
              .from("article_dictations")
              .update({ cleaned_dictation: cleaned, cleaning_model: model, status: "cleaned" })
              .eq("id", dictationId);
          }
          send({ cleaned, model });
        } catch (e) {
          send({ error: String((e as Error).message ?? e) });
        } finally {
          clearInterval(ping);
          try { controller.close(); } catch { /* closed */ }
        }
      },
    });

    if (!wantsStream) {
      const text = await new Response(stream).text();
      const events = text.split("\n").filter((l) => l.startsWith("data: "));
      const payload = events.length ? JSON.parse(events[events.length - 1].slice(6)) : { error: "empty" };
      return new Response(JSON.stringify(payload), {
        status: payload.error ? 502 : 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    return new Response(stream, {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Accel-Buffering": "no" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: String((e as Error).message ?? e) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
