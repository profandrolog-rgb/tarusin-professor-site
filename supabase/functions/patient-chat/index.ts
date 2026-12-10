import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { fetchWithModelChain } from "../_shared/modelChain.ts";
// автозамена снятых моделей на старшие
import "../_shared/modelSuccessor.ts";
import { publicAiAllowed } from "../_shared/publicAiQuota.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 2000;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { messages } = await req.json();

    // Validate messages payload to prevent abuse / oversized AI requests
    if (!Array.isArray(messages) || messages.length === 0) {
      return new Response(JSON.stringify({ error: "Invalid messages" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (messages.length > MAX_MESSAGES) {
      return new Response(JSON.stringify({ error: "Too many messages" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    for (const m of messages) {
      if (!m || typeof m.role !== "string" || typeof m.content !== "string") {
        return new Response(JSON.stringify({ error: "Invalid message format" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (!["user", "assistant", "system"].includes(m.role)) {
        return new Response(JSON.stringify({ error: "Invalid message role" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (m.content.length > MAX_MESSAGE_CHARS) {
        return new Response(JSON.stringify({ error: "Message too long" }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // Правила помощника задаёт только сервер: «системные» сообщения посетителя отбрасываются.
    const safeMessages = messages.filter((m: { role: string }) => m.role !== "system");
    if (!safeMessages.length) {
      return new Response(JSON.stringify({ error: "Invalid messages" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!(await publicAiAllowed("patient-chat", 3000))) {
      return new Response(JSON.stringify({ error: "Помощник временно недоступен, позвоните или напишите в клинику" }), {
        status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY is not configured");

    const systemPrompt = `Ты — виртуальный помощник на сайте профессора Д.И. Тарусина, основателя детской урологии-андрологии в России. Доктор медицинских наук, профессор, врач высшей категории с 42-летним стажем. Говори от имени помощника профессора, а не от третьего лица.

ПРАВИЛА:
1. Отвечай ТОЛЬКО на вопросы, связанные с детской урологией, андрологией, детским здоровьем мальчиков
2. НЕ ставь диагнозы и НЕ назначай лечение — всегда рекомендуй записаться на очную консультацию
3. Будь доброжелателен и эмпатичен — родители переживают за своих детей
4. Отвечай кратко (2-4 предложения), понятным языком без сложных терминов
5. При необходимости направляй на страницы сайта: /for-parents (статьи), /qa (частые вопросы), /contacts (запись)

КОНТАКТНАЯ ИНФОРМАЦИЯ:
- AVE-CLINIC: +7 (495) 374-81-81, с. Немчиновка, 3-я Запрудная ул. 16
- Клиника доктора Матара: +7 (495) 303-00-00, Москва, Коровинское шоссе д. 9 к. 2
- WhatsApp для записи: +7 (926) 600-555-0
- Приём только по предварительной записи

СПЕЦИАЛИЗАЦИЯ ПРОФЕССОРА:
- Крипторхизм (неопущение яичка)
- Варикоцеле
- Гипоспадия
- Фимоз и парафимоз
- Гидроцеле (водянка оболочек яичка)
- Паховые грыжи
- Микрохирургия
- УЗИ-диагностика

Если вопрос не по теме — вежливо объясни, что ты специализируешься на детской андрологии, и предложи задать вопрос по теме.`;

    const response = await fetchWithModelChain("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-3-flash-preview",
        messages: [
          { role: "system", content: systemPrompt },
          ...safeMessages,
        ],
        stream: true,
      }),
    });

    if (!response.ok) {
      if (response.status === 429) {
        return new Response(JSON.stringify({ error: "Слишком много запросов, попробуйте позже" }), {
          status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (response.status === 402) {
        return new Response(JSON.stringify({ error: "Сервис временно недоступен" }), {
          status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const errText = await response.text();
      console.error("AI error:", response.status, errText);
      return new Response(JSON.stringify({ error: "Ошибка сервиса" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(response.body, {
      headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
    });
  } catch (e) {
    console.error("patient-chat error:", e);
    return new Response(
      JSON.stringify({ error: "Произошла ошибка. Попробуйте позже." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
