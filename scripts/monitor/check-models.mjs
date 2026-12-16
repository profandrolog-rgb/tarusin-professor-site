#!/usr/bin/env node
// Проверка моделей ИИ против живого каталога OpenRouter (публичный, без ключа).
// Модель, которую поставщик снял, ломает функцию молча (так 10.12 пропала латынь
// в рецептах). Скрипт находит такие модели заранее.
//
//   node scripts/monitor/check-models.mjs            — отчёт, код 1 если есть снятые
//   CATALOG_OUT=catalog.json node ...                — сохранить каталог целиком
//
// Проверяются только файлы, которые обращаются к OpenRouter: у шлюза Lovable и
// прямого Anthropic свои каталоги.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src", "supabase/functions"];
const ID_RE = /["'`]((?:openai|google|anthropic|x-ai|deepseek|meta-llama|mistralai|qwen|perplexity|moonshotai|z-ai|cohere|minimax|nvidia|amazon|microsoft)\/[a-zA-Z0-9._:-]+)["'`]/g;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === "node_modules" || name === "test" || name === "__tests__") continue;
      yield* walk(p);
    } else if (/\.(ts|tsx|js|mjs)$/.test(name) && !/\.test\./.test(name)) {
      yield p;
    }
  }
}

const usage = new Map(); // id -> Set(files)
for (const root of ROOTS) {
  for (const file of walk(root)) {
    const text = readFileSync(file, "utf8");
    if (!/openrouter/i.test(text)) continue;
    for (const m of text.matchAll(ID_RE)) {
      // Ключ таблицы запасных моделей ("старая": [...]) — не вызов модели, а переадресация.
      if (/^\s*:/.test(text.slice(m.index + m[0].length))) continue;
      const lineStart = text.lastIndexOf("\n", m.index) + 1;
      const lineEnd = text.indexOf("\n", m.index);
      const line = text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
      // Комментарии, сравнения со старым id и модели шлюза Lovable (свой каталог) не проверяем.
      if (/^\s*(\/\/|\*)/.test(line) || line.includes("@gateway-lovable") || /===\s*$/.test(text.slice(lineStart, m.index))) continue;
      if (!usage.has(m[1])) usage.set(m[1], new Set());
      usage.get(m[1]).add(file);
    }
  }
}

let catalog;
if (process.env.CATALOG_FILE) {
  // Офлайн-проверка по сохранённому снимку (поля как в CATALOG_OUT).
  catalog = JSON.parse(readFileSync(process.env.CATALOG_FILE, "utf8")).map((m) => ({ ...m, expiration_date: m.expiration_date }));
} else {
  const res = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(20000) });
  if (!res.ok) {
    console.log(`CATALOG_UNAVAILABLE HTTP ${res.status}`);
    process.exit(2);
  }
  catalog = (await res.json()).data ?? [];
}
if (process.env.CATALOG_OUT) {
  writeFileSync(
    process.env.CATALOG_OUT,
    JSON.stringify(
      catalog.map((m) => ({
        id: m.id,
        name: m.name,
        created: m.created,
        context_length: m.context_length,
        prompt: m.pricing?.prompt,
        completion: m.pricing?.completion,
        input: m.architecture?.input_modalities,
        output: m.architecture?.output_modalities,
        expiration_date: m.expiration_date ?? null,
      })),
      null,
      1,
    ),
  );
}
const live = new Map(catalog.map((m) => [m.id, m]));
const missing = [];
const expiring = [];
const expiringLater = [];
const EXPIRY_HORIZON_MS = 7 * 24 * 60 * 60 * 1000;
for (const [id, files] of usage) {
  const base = id.replace(/:(free|nitro|floor|online|thinking)$/, "");
  const m = live.get(id) ?? live.get(base);
  if (!m) missing.push({ id, files: [...files] });
  else if (m.expiration_date) {
    const entry = { id, date: m.expiration_date, files: [...files] };
    if (Date.parse(m.expiration_date) - Date.now() > EXPIRY_HORIZON_MS) expiringLater.push(entry);
    else expiring.push(entry);
  }
}

// Та же логика преемника, что у Edge-функций (node ≥ 22.6 с --experimental-strip-types).
let pickSuccessor = null;
try {
  ({ pickSuccessor } = await import("../../supabase/functions/_shared/modelSuccessor.ts"));
} catch {
  pickSuccessor = null;
}
const asCatalog = catalog.map((m) => ({
  id: m.id,
  created: m.created,
  expiration: m.expiration_date ? Math.floor(Date.parse(m.expiration_date) / 1000) : null,
  price: (m.pricing?.prompt ?? m.prompt) != null ? Number(m.pricing?.prompt ?? m.prompt) : null,
  textOut: (m.architecture?.output_modalities ?? m.output)?.includes?.("text"),
}));
const succ = (id) => (pickSuccessor ? pickSuccessor(id, asCatalog)?.to ?? null : null);

let unresolved = 0;
console.log(`CHECKED ${usage.size} MISSING ${missing.length} EXPIRING ${expiring.length + expiringLater.length}`);
for (const m of missing) {
  const to = succ(m.id);
  if (!to) unresolved++;
  console.log(`MISSING ${m.id} ${to ? `AUTO→ ${to}` : "NO-SUCCESSOR"} :: ${m.files.join(", ")}`);
}
for (const m of expiring) {
  const to = succ(m.id);
  if (!to) unresolved++;
  console.log(`EXPIRING ${m.id} ${m.date} ${to ? `AUTO→ ${to}` : "NO-SUCCESSOR"} :: ${m.files.join(", ")}`);
}
for (const m of expiringLater) {
  console.log(`EXPIRING ${m.id} ${m.date} LATER :: ${m.files.join(", ")}`);
}
console.log(`UNRESOLVED ${unresolved}${pickSuccessor ? "" : " (логика автозамены не загрузилась)"}`);
process.exit(unresolved || (!pickSuccessor && (missing.length || expiring.length)) ? 1 : 0);
