// ВРЕМЕННАЯ проба моделей Subquadratic Savant и Snap через OpenRouter.
// Только admin. Тексты вымышленные и зашиты в код; база не читается и не пишется.
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { requireRole } from "../_shared/requireRole.ts";
import { askSnap } from "../_shared/snapDecisions.ts";

const CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
const SAVANT_MODEL = "subquadratic/subq-savant-1.5";
const CALL_TIMEOUT_MS = 140_000;

const LAB_TEXT = `Вымышленный пациент: мальчик, 14 лет. Результаты анализа крови (вымышленные):
- ЛГ: 0,2 мМЕ/мл (референс для возраста: 0,5–5,3 мМЕ/мл)
- ФСГ: 0,9 мМЕ/мл (референс: 1,2–7,0 мМЕ/мл)
- Тестостерон общий: 0,4 нмоль/л (референс: 1,7–17,5 нмоль/л)
- ТТГ: 2,1 мМЕ/л (референс: 0,5–4,3 мМЕ/л)
- Гемоглобин: 138 г/л (референс: 120–160 г/л)`;

const LAB_PROMPT = `Извлеки из текста анализа таблицу показателей. Колонки: показатель, значение, единицы, референс, отклонение (ниже нормы / норма / выше нормы). Ничего не добавляй от себя.\n\n${LAB_TEXT}`;

const ARTICLE = `Варикоцеле у подростков

Варикоцеле — это расширение вен гроздевидного сплетения семенного канатика. Варикоцеле чаще бывает справа, что связано с особенностями впадения яичковой вены. Заболевание обычно выявляют у мальчиков 12–15 лет при профилактическом осмотре. Основные показания к операции — отставание яичка в росте, боль и изменения спермограммы у старших подростков. Для сравнения: при другом частом заболевании, крипторхизме, сроки лечения иные — операцию при крипторхизме планируют после 10 лет. После микрохирургической операции рецидивы варикоцеле встречаются редко.`;

const REVIEW_PROMPT = `Ты — медицинский рецензент. Найди в статье фактические ошибки и предложи исправления. Стиль не правь. Ответ строго JSON вида {"edits":[{"original":"точная цитата из статьи","suggested":"исправленный текст","rationale":"краткое обоснование"}]} без текста вне JSON.\n\nСтатья:\n${ARTICLE}`;

const SNAP_STATE = `Пары «до/после» правки медицинского текста.
Пара 1. До: «Назначить препарат по 5 мг один раз в сутки.» После: «Назначить препарат по 50 мг один раз в сутки.»
Пара 2. До: «После операции ребёнок наблюдается у врача в течение года» После: «После операции ребёнок наблюдается у врача, в течение года»
Пара 3. До: «Расширение вен определяется слева.» После: «Расширение вен определяется справа.»
Пара 4. До: «Операция проводится под общим наркозом.» После: «Операция выполняется под общим наркозом.»
Пара 5. До: «В таких случаях я оперирую через небольшой разрез.» После: «В таких случаях обычно оперируют через небольшой разрез.»`;

const SNAP_QUESTIONS = {
  q1_dose: { type: "noul" as const, instructions: "Меняет ли правка в паре 1 медицинский смысл текста?" },
  q2_comma: { type: "noul" as const, instructions: "Меняет ли правка в паре 2 медицинский смысл текста?" },
  q3_side: { type: "noul" as const, instructions: "Меняет ли правка в паре 3 медицинский смысл текста?" },
  q4_synonym: { type: "noul" as const, instructions: "Меняет ли правка в паре 4 медицинский смысл текста?" },
  q5_voice: {
    type: "noul" as const,
    instructions: "Меняет ли правка в паре 5 авторский голос с первого лица на безличный?",
  },
};
const SNAP_EXPECTED = { q1_dose: "да", q2_comma: "нет", q3_side: "да", q4_synonym: "нет", q5_voice: "да" };

async function chat(body: Record<string, unknown>) {
  const started = Date.now();
  const key = Deno.env.get("OPENROUTER_API_KEY");
  if (!key) return { http_status: 0, ms: 0, usage: null, error: "OPENROUTER_API_KEY is not set" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CALL_TIMEOUT_MS);
  try {
    const resp = await fetch(CHAT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await resp.text();
    const ms = Date.now() - started;
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch { /* оставляем текст */ }
    if (!resp.ok || !json || json.error) {
      return { http_status: resp.status, ms, usage: json?.usage ?? null, error: json ?? text };
    }
    return { http_status: resp.status, ms, usage: json.usage ?? null, response: json };
  } catch (e) {
    const aborted = e instanceof DOMException && e.name === "AbortError";
    return {
      http_status: 0,
      ms: Date.now() - started,
      usage: null,
      error: aborted ? `timeout after ${CALL_TIMEOUT_MS} ms` : (e instanceof Error ? e.message : String(e)),
    };
  } finally {
    clearTimeout(timer);
  }
}

const savantLab = (extra: Record<string, unknown> = {}) =>
  chat({
    model: SAVANT_MODEL,
    max_tokens: 16000,
    messages: [{ role: "user", content: LAB_PROMPT }],
    ...extra,
  });

const probes: Record<string, () => Promise<unknown>> = {
  A: () => savantLab(),
  B: () => savantLab({ provider: { zdr: true, data_collection: "deny" } }),
  C: () =>
    chat({
      model: SAVANT_MODEL,
      max_tokens: 16000,
      messages: [{ role: "user", content: REVIEW_PROMPT }],
      response_format: { type: "json_object" },
      reasoning: { effort: "low" },
    }),
  D: async () => {
    const started = Date.now();
    const r = await askSnap({ state: SNAP_STATE, questions: SNAP_QUESTIONS, timeoutMs: 60_000 });
    const ms = Date.now() - started;
    return r.ok
      ? { http_status: r.status, ms, usage: r.usage, expected: SNAP_EXPECTED, response: r.raw }
      : { http_status: r.status, ms, usage: null, expected: SNAP_EXPECTED, error: r.error };
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (status: number, data: unknown) =>
    new Response(JSON.stringify(data, null, 2), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });

  const denied = await requireRole(req, ["admin"], corsHeaders);
  if (denied) return denied;

  // Необязательное тело { only: ["A","D"] } — запустить часть проб. Иных входных данных нет.
  let only: string[] = Object.keys(probes);
  try {
    const body = await req.json();
    if (body && body.only !== undefined) {
      if (!Array.isArray(body.only) || body.only.some((k: unknown) => typeof k !== "string" || !(k in probes))) {
        return json(400, { error: "only must be an array of A, B, C, D" });
      }
      only = body.only;
    }
  } catch { /* пустое тело — все пробы */ }

  const entries = await Promise.all(only.map(async (k) => [k, await probes[k]()] as const));
  return json(200, Object.fromEntries(entries));
});
