import { createClient } from 'npm:@supabase/supabase-js@2';
import { findLabMatch, normalizeExtraction } from './normalizeExtraction.ts';
import { assignLabGroups, isLegacyLabGroup } from './labGroups.ts';
// автозамена снятых моделей на старшие
import "../_shared/modelSuccessor.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const LOVABLE_API_KEY = Deno.env.get('LOVABLE_API_KEY');
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const DEFAULT_EXTRACTION_MODELS =
  'google/gemini-3-flash-preview,google/gemini-3.1-pro-preview,openai/gpt-5-mini,google/gemini-2.5-flash,google/gemini-2.5-pro';
const EXTRACTION_MODELS = (Deno.env.get('LAB_EXTRACTION_MODELS') || DEFAULT_EXTRACTION_MODELS)
  .split(',').map((s) => s.trim()).filter(Boolean);

const EXTRACTION_SYSTEM = `Ты — медицинский парсер PDF (бланки Инвитро/Гемотест/CMD/Хеликс/Lab4U/BION). Извлекай ТОЛЬКО то, что явно есть в тексте. Никогда не выдумывай значения. Если значение нечитаемое или сомнительное — ставь needs_review=true. Верни строго JSON-объект по схеме:
{
  "document_type": "lab" | "ultrasound" | "consultation" | "other",
  "document_date": "YYYY-MM-DD" | null,
  "lab_results": [
    { "panel": string | null,
      "analyte": string, "value": number, "unit": string | null,
      "ref_low": number | null, "ref_high": number | null,
      "ref_text": string | null,
      "comment": string | null,
      "confidence": number, "needs_review": boolean }
  ],
  "diagnoses": [
    { "text": string, "icd10": string | null, "date": "YYYY-MM-DD" | null,
      "confidence": number, "needs_review": boolean }
  ],
  "conclusion_text": string | null
}
ВИД ИССЛЕДОВАНИЯ (panel) — обязателен для каждого показателя:
- panel = название исследования/раздела бланка, к которому относится показатель, как в заголовке бланка: «Клинический анализ крови», «Биохимический анализ крови», «Гормональный профиль», «Общий анализ мочи», «Спермограмма», «MAR-тест», «Секрет простаты», «Коагулограмма», «Аминокислоты», «Органические кислоты мочи», «Анализ кала», «Посев», «ПЦР» и т.п.
- В одном файле может быть несколько исследований — у каждого показателя свой panel; одноимённые показатели разных исследований (лейкоциты в крови, в моче, в эякуляте) НЕ объединяй и НЕ пропускай.
- Если заголовка в бланке нет — определи вид исследования по составу показателей, материалу и единицам. null — только если определить невозможно.
- Показатели выводи в том порядке, в котором они идут в бланке.
ПРАВИЛА ПО РЕФЕРЕНСУ (колонка «Референсные значения»):
- «A - B», «A – B», «A..B», «A—B» → ref_low=A, ref_high=B (десятичный разделитель — точка или запятая, приведи к точке).
- «< B», «≤ B», «до B», «менее B» → ref_low=null, ref_high=B.
- «> A», «≥ A», «более A», «от A» → ref_low=A, ref_high=null.
- «см. комм.», «см. комментарий» → ref_low=null, ref_high=null, но положи текст референса в ref_text и текст комментария в comment (если есть — с порогами по возрасту/полу).
- Если референс в бланке отсутствует → ref_low=null, ref_high=null, ref_text=null.
- Единицы бери из колонки «Ед. изм.» / «Units».
- ref_text — сырой текст референса ровно как в бланке (для отладки), даже если ref_low/ref_high заполнены.
МИКРОБИОТА ПО ОСИПОВУ (ГХ-МС микробных маркеров, «Хромато-масс-спектрометрия микробных маркеров», бланки НПФ «Медбиоспектр», отчёты Осипова Г.А.):
- Это lab-документ. document_type="lab".
- Каждый микроорганизм/маркер — отдельный элемент lab_results: analyte = название таксона ровно как в бланке (например «Clostridium propionicum», «Eubacterium/Cl.coccoides», «Streptococcus mutans», «Candida spp.», «Herpes», «Эндотоксин (ЛПС)», «Плазмалоген»).
- value — измеренное значение (обычно ×10^5 кл/г или ×10^6 кл/г); unit бери из бланка («кл/г», «×10^5 кл/г»); множители/степени НЕ пересчитывай, оставляй число как напечатано и укажи единицу с множителем.
- Колонка «Норма» — это референс: одиночное число N трактуй как ref_high=N, ref_low=0 и положи сырой текст в ref_text. Диапазоны разбирай по общим правилам выше.
- Если в бланке есть колонки «Норма» и «Отклонение/Превышение» — берётся именно «Норма», отклонение не записывай в value.
- Числа с пробелом-разделителем тысяч («1 200») приводи к 1200; «<0,1» → value=0.1, needs_review=true, ref_text сохрани.
- Строки-заголовки разделов («Актинобактерии», «Грибы», «Вирусы», «Итого») в lab_results НЕ включай.
- Итоговый текст заключения/интерпретации (дисбиоз, избыточный рост, дефицит) положи в conclusion_text.
Никогда не путай колонку значения с колонкой референса. Никаких пояснений вне JSON.
ИСТОЧНИК может быть PDF, фотографией/сканом бланка (JPEG/PNG), документом Word или таблицей Excel — правила извлечения одинаковы; для фото используй OCR и при нечитаемости ставь needs_review=true.`;

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-zа-я0-9]+/gi, '').trim();
}

function toNum(s: string): number | null {
  if (!s) return null;
  const cleaned = s.replace(/\s+/g, '').replace(',', '.').replace(/[^\d.\-]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

// Parse reference text of forms: "A - B", "< B", "до B", "> A", "более A", "от A до B"
function parseRefText(raw: string | null | undefined): { min: number | null; max: number | null } {
  if (!raw) return { min: null, max: null };
  const s = String(raw).trim().replace(/\u00a0/g, ' ');
  const norm = s.toLowerCase();

  // "< B" / "≤ B" / "до B" / "менее B" / "не более B"
  let m = s.match(/^\s*[<≤]\s*([\d.,]+)/) ||
          norm.match(/^\s*(?:до|менее|не более)\s+([\d.,]+)/);
  if (m) return { min: null, max: toNum(m[1]) };

  // "> A" / "≥ A" / "более A" / "от A" / "не менее A"
  m = s.match(/^\s*[>≥]\s*([\d.,]+)/) ||
      norm.match(/^\s*(?:более|не менее|свыше)\s+([\d.,]+)/) ||
      norm.match(/^\s*от\s+([\d.,]+)\s*$/);
  if (m) return { min: toNum(m[1]), max: null };

  // "от A до B"
  m = norm.match(/от\s+([\d.,]+)\s+до\s+([\d.,]+)/);
  if (m) return { min: toNum(m[1]), max: toNum(m[2]) };

  // "A - B" / "A – B" / "A — B" / "A..B" / "A/B"
  m = s.match(/([\d.,]+)\s*(?:-|–|—|\.\.|to|—|~)\s*([\d.,]+)/i);
  if (m) return { min: toNum(m[1]), max: toNum(m[2]) };

  return { min: null, max: null };
}

type SourceKind = 'pdf' | 'image' | 'docx' | 'xlsx' | 'text';

function detectKind(fileName: string, mime: string): SourceKind {
  const n = (fileName || '').toLowerCase();
  const m = (mime || '').toLowerCase();
  if (/\.(jpe?g|png|webp|heic|tiff?|bmp)$/.test(n) || m.startsWith('image/')) return 'image';
  if (/\.docx?$/.test(n) || m.includes('wordprocessing') || m === 'application/msword') return 'docx';
  if (/\.(xlsx|xls|csv)$/.test(n) || m.includes('spreadsheet') || m.includes('ms-excel')) return 'xlsx';
  if (/\.(txt|md)$/.test(n) || m.startsWith('text/')) return 'text';
  return 'pdf';
}

async function docxToText(bytes: Uint8Array): Promise<string> {
  const mammoth: any = await import('npm:mammoth@1.8.0');
  const api = mammoth.default ?? mammoth;
  const r = await api.extractRawText({ buffer: bytes });
  return String(r?.value || '').trim();
}

async function xlsxToText(bytes: Uint8Array): Promise<string> {
  const mod: any = await import('npm:xlsx@0.18.5');
  const XLSX = mod.default ?? mod;
  const wb = XLSX.read(bytes, { type: 'array' });
  return (wb.SheetNames as string[])
    .map((name) => `# Лист: ${name}\n${XLSX.utils.sheet_to_csv(wb.Sheets[name])}`)
    .join('\n\n')
    .trim();
}

async function callExtractionModel(
  model: string,
  fileDataUrl: string,
  fileName: string,
  kind: SourceKind,
  textContent: string,
) {
  const payloadBlock =
    kind === 'image'
      ? { type: 'image_url', image_url: { url: fileDataUrl } }
      : kind === 'pdf'
        ? { type: 'file', file: { filename: fileName, file_data: fileDataUrl } }
        : { type: 'text', text: `Содержимое документа (${kind}):\n${textContent}` };

  const resp = await fetch('https://ai.gateway.lovable.dev/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${LOVABLE_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: EXTRACTION_SYSTEM },
        {
          role: 'user',
          content: [
            { type: 'text', text: `Файл: ${fileName}. Извлеки данные согласно схеме.` },
            payloadBlock,
          ],
        },
      ],
      response_format: { type: 'json_object' },
    }),
  });
  if (!resp.ok) throw new Error(`AI gateway ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
  const j = await resp.json();
  const content = j.choices?.[0]?.message?.content;
  if (!content) throw new Error('Empty AI response');
  try {
    return JSON.parse(content);
  } catch {
    const m = content.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error('Failed to parse AI JSON');
  }
}

async function extractWithFallback(
  fileDataUrl: string,
  fileName: string,
  kind: SourceKind = 'pdf',
  textContent = '',
) {
  let last = 'unknown error';
  for (let i = 0; i < EXTRACTION_MODELS.length; i++) {
    const model = EXTRACTION_MODELS[i];
    try {
      const parsed = await callExtractionModel(model, fileDataUrl, fileName, kind, textContent);
      console.log('parse-medical-pdf model ok', JSON.stringify({ model, fallback: i > 0, index: i, fileName, kind }));
      return parsed;
    } catch (e: any) {
      last = e?.message || String(e);
      console.error('parse-medical-pdf model fail', JSON.stringify({ model, fileName, kind, error: last.slice(0, 500) }));
    }
  }
  throw new Error(`Не удалось разобрать документ ни одной моделью: ${last}`);
}


async function sha256Hex(input: string): Promise<string> {
  const buf = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function dataUrlMime(dataUrl: string): string {
  const m = /^data:([^;,]+)/.exec(dataUrl || '');
  return m ? m[1] : '';
}

function dataUrlToBytes(dataUrl: string): Uint8Array | null {
  const idx = (dataUrl || '').indexOf('base64,');
  if (idx === -1) return null;
  try {
    const binary = atob(dataUrl.slice(idx + 7));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}


// Повторная загрузка обновляет строку того же исследования; одноимённый показатель
// другого исследования (лейкоциты крови и эякулята) остаётся отдельной строкой.
function sameStudyRow(existing: any[] | null, row: { test_group: string; test_name: string }): string | null {
  const rows = existing || [];
  const same = rows.find((e) => e.test_group === row.test_group);
  const legacy = rows.find((e) => isLegacyLabGroup(e.test_group, row.test_name));
  return same?.id ?? legacy?.id ?? null;
}

function isValidPastDate(s: string | null | undefined): string | null {
  if (!s || typeof s !== 'string') return null;
  const m = s.match(/^\d{4}-\d{2}-\d{2}$/);
  if (!m) return null;
  const d = new Date(s + 'T00:00:00Z');
  if (isNaN(+d)) return null;
  if (d.getTime() > Date.now() + 24 * 3600 * 1000) return null; // future date → invalid
  return s;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const authHeader = req.headers.get('Authorization');
    const authed = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY') || '', { global: { headers: { Authorization: authHeader || '' } } });
    const { data: auth, error: authError } = await authed.auth.getUser(authHeader?.replace(/^Bearer /, '') || '');
    if (authError || !auth.user) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    const { data: roles } = await authed.from('user_roles').select('role').eq('user_id', auth.user.id);
    // редактор — роль для статей, не для клинических данных
    if (!roles?.some((r) => ['admin', 'surgeon'].includes(r.role))) return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    const body = await req.json();
    const {
      file_data,
      file_mime,
      storage_bucket,
      storage_path,
      file_name,
      patient_id,
      consultation_case_id,
      visit_id,
    }: {
      file_data?: string;
      file_mime?: string;
      storage_bucket?: string;
      storage_path?: string;
      file_name: string;
      patient_id?: string;
      consultation_case_id?: string;
      visit_id?: string;
    } = body;

    if ((!file_data && !storage_path) || !file_name) {
      return new Response(JSON.stringify({ error: 'file_data or storage_path and file_name required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (!patient_id && !consultation_case_id) {
      return new Response(JSON.stringify({ error: 'patient_id or consultation_case_id required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (patient_id) {
      const { data: visiblePatient } = await authed
        .from("patients")
        .select("id")
        .eq("id", patient_id)
        .maybeSingle();
      if (!visiblePatient) {
        return new Response(JSON.stringify({ error: 'Пациент недоступен для этой учётной записи' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }
    if (!LOVABLE_API_KEY) {
      return new Response(JSON.stringify({ error: 'AI not configured' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

    if (patient_id && visit_id) {
      const { data: ownVisit } = await supabase
        .from("patient_visits")
        .select("id")
        .eq("id", visit_id)
        .eq("patient_id", patient_id)
        .maybeSingle();
      if (!ownVisit) {
        return new Response(JSON.stringify({ error: 'visit_id не относится к указанному пациенту' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    let sourceData = file_data || '';
    let sourceBytes: Uint8Array | null = null;
    let sourceMime = file_mime || '';
    if (!sourceData && storage_path) {
      const bucket = storage_bucket || 'patient-lab-docs';
      if (bucket !== 'patient-lab-docs') {
        return new Response(JSON.stringify({ error: 'Unsupported storage bucket' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      // Файл должен лежать в папке того же пациента или случая консультации, что
      // указан в запросе (так их кладёт PdfBatchUpload): чужой документ по
      // известному пути не прочитать.
      const ownerPrefix = `${patient_id || consultation_case_id || 'unassigned'}/`;
      if (!String(storage_path).startsWith(ownerPrefix) || String(storage_path).includes('..')) {
        return new Response(JSON.stringify({ error: 'Файл не относится к указанному пациенту' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const { data: storedFile, error: downloadError } = await supabase.storage
        .from(bucket)
        .download(storage_path);
      if (downloadError || !storedFile) {
        throw new Error(`Не удалось получить загруженный файл: ${downloadError?.message || 'файл не найден'}`);
      }
      if (storedFile.size > 25 * 1024 * 1024) throw new Error('Файл больше 25 МБ');
      const bytes = new Uint8Array(await storedFile.arrayBuffer());
      sourceBytes = bytes;
      sourceMime = sourceMime || storedFile.type || '';
      sourceData = `data:${storedFile.type || 'application/pdf'};base64,${bytesToBase64(bytes)}`;
    }

    // Тип источника: PDF, фото (OCR), Word, Excel/CSV или текст.
    const kind = detectKind(file_name, sourceMime || dataUrlMime(sourceData));
    let textContent = '';
    if (kind === 'docx' || kind === 'xlsx' || kind === 'text') {
      const bytes = sourceBytes || dataUrlToBytes(sourceData);
      if (!bytes) throw new Error('Не удалось прочитать содержимое документа');
      if (kind === 'docx') textContent = await docxToText(bytes);
      else if (kind === 'xlsx') textContent = await xlsxToText(bytes);
      else textContent = new TextDecoder().decode(bytes).trim();
      if (!textContent) throw new Error('В документе не найдено текста для разбора');
      if (textContent.length > 200_000) textContent = textContent.slice(0, 200_000);
    }


    // Cache lookup by (patient_id, file_hash) — skips AI on re-upload of the same file.
    const fileHash = await sha256Hex(sourceData);
    let parsed: any = null;
    if (patient_id) {
      const { data: cached } = await supabase
        .from('parsed_pdf_cache')
        .select('result')
        .eq('patient_id', patient_id)
        .eq('file_hash', fileHash)
        .maybeSingle();
      if (cached?.result) {
        parsed = cached.result;
        console.log('parse-medical-pdf cache hit', JSON.stringify({ patient_id, fileHash, fileName: file_name }));
      }
    }

    if (!parsed) {
      parsed = normalizeExtraction(await extractWithFallback(sourceData, file_name, kind, textContent));
      if (patient_id && (parsed.lab_results.length || parsed.diagnoses.length || parsed.conclusion_text)) {
        await supabase
          .from('parsed_pdf_cache')
          .upsert({ patient_id, file_hash: fileHash, result: parsed }, { onConflict: 'patient_id,file_hash' });
      }
    }
    parsed = normalizeExtraction(parsed);

    const docDate: string | null = isValidPastDate(parsed.document_date);
    const testDate = docDate || new Date().toISOString().slice(0, 10);

    // Load catalog for synonym matching
    const { data: catalog } = await supabase
      .from('lab_tests_catalog')
      .select('id, name, short_name, unit, synonyms')
      .eq('is_active', true);

    const cat = (catalog || []).map((c: any) => ({
      ...c,
      _norm: [
        normalize(c.name),
        normalize(c.short_name || ''),
        ...((Array.isArray(c.synonyms) ? c.synonyms : []) as any[])
          .map((s: any) => normalize(String(s || ''))),
      ].filter(Boolean),
    }));

    const inserted_labs: any[] = [];
    const queued_unknown: any[] = [];

    const labRows: any[] = parsed.lab_results || [];
    // Вид исследования: из распознавания, иначе по показателю, единицам и соседним строкам.
    const labGroups = assignLabGroups(labRows.map((lr) => ({
      panel: typeof lr?.panel === 'string' ? lr.panel : null,
      name: String(lr?.analyte || ''),
      unit: typeof lr?.unit === 'string' ? lr.unit : null,
      doc: file_name,
    })));

    for (let li = 0; li < labRows.length; li++) {
      const lr = labRows[li];
      if (typeof lr.value !== 'number' || !lr.analyte) continue;
      const testDate = isValidPastDate(lr.document_date) || docDate || new Date().toISOString().slice(0, 10);
      const target = normalize(lr.analyte);
      const match = findLabMatch(cat, target);

      // Reference: prefer AI numeric; fallback — parse ref_text
      let refMin: number | null = typeof lr.ref_low === 'number' ? lr.ref_low : null;
      let refMax: number | null = typeof lr.ref_high === 'number' ? lr.ref_high : null;
      if (refMin === null && refMax === null) {
        const parsedRef = parseRefText(lr.ref_text || lr.comment);
        refMin = parsedRef.min;
        refMax = parsedRef.max;
      }

      const row: any = {
        patient_id: patient_id || null,
        consultation_case_id: consultation_case_id || null,
        visit_id: visit_id || null,
        test_group: labGroups[li],
        test_name: match?.name || lr.analyte,
        test_code: null,
        value: lr.value,
        unit: lr.unit || match?.unit || '',
        reference_min: refMin,
        reference_max: refMax,
        test_date: testDate,
        source_document: file_name,
        confidence: lr.confidence ?? null,
        needs_review: !!lr.needs_review || !match,
      };
      // Upsert by (patient_id/consultation_case_id, test_date, test_name) — avoid dupes on re-upload
      let existingId: string | null = null;
      if (patient_id) {
        const { data: existing } = await supabase
          .from('lab_results')
          .select('id, test_group')
          .eq('patient_id', patient_id)
          .eq('test_date', testDate)
          .eq('test_name', row.test_name)
          .order('created_at', { ascending: true })
          .limit(50);
        existingId = sameStudyRow(existing, row);
      } else if (consultation_case_id) {
        const { data: existing } = await supabase
          .from('lab_results')
          .select('id, test_group')
          .eq('consultation_case_id', consultation_case_id)
          .eq('test_date', testDate)
          .eq('test_name', row.test_name)
          .order('created_at', { ascending: true })
          .limit(50);
        existingId = sameStudyRow(existing, row);
      }

      if (existingId) {
        const { data: upd, error } = await supabase
          .from('lab_results')
          .update({ ...row, updated_at: new Date().toISOString() })
          .eq('id', existingId)
          .select()
          .single();
        if (!error && upd) inserted_labs.push(upd);
      } else {
        const { data: ins, error } = await supabase.from('lab_results').insert(row).select().single();
        if (!error) inserted_labs.push(ins);
      }

      if (!match) {
        const { data: q } = await supabase
          .from('lab_synonyms_queue')
          .insert({
            raw_name: lr.analyte,
            raw_unit: lr.unit || null,
            suggested_test_id: null,
            suggested_test_name: null,
            source_document: file_name,
            patient_id: patient_id || null,
            consultation_case_id: consultation_case_id || null,
            status: 'pending',
          })
          .select()
          .single();
        if (q) queued_unknown.push(q);
      }
    }

    const inserted_diagnoses: any[] = [];
    for (const d of parsed.diagnoses || []) {
      if (!d.text) continue;
      const { data: ins } = await supabase
        .from('patient_diagnosis_timeline')
        .insert({
          patient_id: patient_id || null,
          consultation_case_id: consultation_case_id || null,
          diagnosis_text: d.text,
          icd10: d.icd10 || null,
          source_date: d.date || docDate || null,
          source_document: file_name,
          source_type: parsed.document_type || null,
          confidence: d.confidence ?? null,
          needs_review: !!d.needs_review,
        })
        .select()
        .single();
      if (ins) inserted_diagnoses.push(ins);
    }

    return new Response(
      JSON.stringify({
        ok: true,
        file_name,
        document_type: parsed.document_type,
        document_date: docDate,
        conclusion_text: parsed.conclusion_text || null,
        inserted_labs_count: inserted_labs.length,
        inserted_diagnoses_count: inserted_diagnoses.length,
        queued_unknown_count: queued_unknown.length,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err: any) {
    console.error('parse-medical-pdf error', err);
    return new Response(JSON.stringify({ error: err.message || 'Unknown error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
