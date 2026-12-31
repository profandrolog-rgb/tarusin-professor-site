// Потоковые копии видео статей в Yandex Cloud Video: очередь передачи из
// Object Storage (частями, с продолжением после обрыва), статусы, переключатель.
// Таблица article_video_streams доступна только здесь (service_role).
// Исходные файлы в Object Storage только читаются.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { presignYcUrl, ycConfig } from '../_shared/ycStorage.ts';
import {
  nextChunk, streamTitle, tusOffset, tusPatch, ycCreateVideo, ycDeleteVideo, ycGetVideo,
  ycHlsManifest, ycUpdateTitle, YcVideoError,
} from '../_shared/ycVideo.ts';

const TABLE = 'article_video_streams';
const CHUNK_BYTES = 8 * 1024 * 1024;
/** Сколько один запуск занимается роликом, прежде чем передать работу следующему запуску. */
const TICK_BUDGET_MS = 90_000;
const LOCK_MS = 150_000;
const MAX_ATTEMPTS = 600;
const MAX_FAILURES = 5;
const PENDING = ['queued', 'uploading', 'processing'];

interface StreamRow {
  id: string;
  object_key: string;
  title: string;
  video_id: string | null;
  upload_url: string | null;
  status: string;
  enabled: boolean;
  /** Врач выключил показ вручную: автоматически снова не включаем. */
  manual_off?: boolean;
  file_size: number | null;
  bytes_sent: number;
  duration_seconds: number | null;
  error: string | null;
  attempts: number;
  failures: number;
  locked_until: string | null;
  updated_at: string;
}

export interface StreamView {
  objectKey: string;
  status: string;
  enabled: boolean;
  percent: number;
  durationSeconds: number | null;
  error: string | null;
}

export class StreamInputError extends Error {}

const db = (): SupabaseClient =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

const nowIso = () => new Date().toISOString();
const lockFree = () => `locked_until.is.null,locked_until.lt.${nowIso()}`;

function view(row: StreamRow): StreamView {
  const size = Number(row.file_size) || 0;
  const percent = row.status === 'ready' || row.status === 'processing'
    ? 100
    : size > 0 ? Math.min(100, Math.floor((Number(row.bytes_sent) / size) * 100)) : 0;
  return {
    objectKey: row.object_key,
    status: row.status,
    enabled: row.enabled,
    percent,
    durationSeconds: row.duration_seconds,
    error: row.error,
  };
}

function background(work: Promise<unknown>): void {
  const safe = work.catch((e) => console.error('article-video-stream background:', e instanceof Error ? e.name : 'error'));
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(safe);
}

/** Запускает следующий шаг отдельным вызовом функции (каждый шаг — свой лимит времени). */
function kick(objectKey: string, delayMs = 0): void {
  background((async () => {
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    // Служебный ключ в Authorization шлюз функций отклоняет (401, замер 31.12.2026),
    // поэтому самозапуск идёт тем же ключом расписания, что и плановый запуск.
    const cronKey = Deno.env.get('CRON_INVOKE_KEY') ?? '';
    if (!cronKey) {
      console.error('article-video-stream kick: нет ключа расписания');
      return;
    }
    const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/article-video-signurl`, {
      method: 'POST',
      headers: {
        'x-cron-key': cronKey,
        apikey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ operation: 'stream_tick', objectKey }),
      signal: AbortSignal.timeout(20000),
    });
    await res.body?.cancel();
    if (!res.ok) console.error(`article-video-stream kick: HTTP ${res.status}`);
  })());
}

async function objectUrl(objectKey: string): Promise<string> {
  const { bucket, accessKey, secretKey } = ycConfig();
  return presignYcUrl('GET', bucket, objectKey, accessKey, secretKey, 900);
}

/** Размер исходного файла; файл только читается. */
async function objectSize(objectKey: string): Promise<number> {
  const res = await fetch(await objectUrl(objectKey), { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(20000) });
  await res.body?.cancel();
  const total = Number((res.headers.get('Content-Range') ?? '').split('/')[1]);
  if (res.status === 404) throw new StreamInputError('Исходный файл не найден в хранилище');
  if (!res.ok || !(total > 0)) throw new Error(`object storage HTTP ${res.status}`);
  return total;
}

async function readRange(objectKey: string, start: number, end: number): Promise<Uint8Array> {
  const res = await fetch(await objectUrl(objectKey), { headers: { Range: `bytes=${start}-${end}` }, signal: AbortSignal.timeout(60000) });
  if (res.status !== 206 && !(res.status === 200 && start === 0)) {
    await res.body?.cancel();
    throw new Error(`object storage HTTP ${res.status}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length !== end - start + 1) throw new Error('object storage: неполная часть файла');
  return bytes;
}

/** Адрес потока для зрителя или null: копии нет, она выключена или не готова. */
export async function playbackStream(objectKey: string): Promise<string | null> {
  const { data } = await db().from(TABLE).select('video_id,status,enabled').eq('object_key', objectKey).maybeSingle();
  if (!data || data.status !== 'ready' || !data.enabled || !data.video_id) return null;
  return ycHlsManifest(String(data.video_id));
}

export async function streamStatuses(objectKeys: string[]): Promise<StreamView[]> {
  if (!objectKeys.length) return [];
  const { data, error } = await db().from(TABLE).select('*').in('object_key', objectKeys);
  if (error) throw new Error('db');
  const rows = (data ?? []) as StreamRow[];
  // Работа, оставшаяся без исполнителя (обрыв, перезапуск), продолжается при открытом редакторе.
  for (const row of rows) {
    const idle = !row.locked_until || Date.parse(row.locked_until) < Date.now();
    if (PENDING.includes(row.status) && idle && Date.now() - Date.parse(row.updated_at) > 20_000) kick(row.object_key);
  }
  return rows.map(view);
}

/**
 * Обновляет названия роликов; при create=true ставит в очередь ролики, которых ещё нет.
 * Без create старые ролики не переносятся — только название уже существующей копии.
 */
export async function enqueueStreams(
  article: { id: string; slug: string },
  items: Array<{ objectKey: string; caption: string }>,
  create: boolean,
): Promise<StreamView[]> {
  const sb = db();
  let articleTitle = '';
  // Название статьи — по её идентификатору, иначе по адресу; служебное имя черновика в название не идёт.
  if (/^[0-9a-f-]{36}$/i.test(article.id)) {
    const { data } = await sb.from('disease_articles').select('title').eq('id', article.id).maybeSingle();
    articleTitle = String(data?.title ?? '');
  }
  if (!articleTitle && article.slug) {
    const { data } = await sb.from('disease_articles').select('title').eq('slug', article.slug).limit(1).maybeSingle();
    articleTitle = String(data?.title ?? '');
  }
  const out: StreamView[] = [];
  for (const item of items) {
    const title = streamTitle(articleTitle, item.caption, item.objectKey);
    const { data: found } = await sb.from(TABLE).select('*').eq('object_key', item.objectKey).maybeSingle();
    let row = found as StreamRow | null;
    if (row) {
      if (row.title !== title) {
        await sb.from(TABLE).update({ title, updated_at: nowIso() }).eq('id', row.id);
        if (row.video_id) await ycUpdateTitle(row.video_id, title).catch(() => { /* название — не причина отказа */ });
        row = { ...row, title };
      }
    } else if (create) {
      const fileSize = await objectSize(item.objectKey);
      const { data: inserted, error } = await sb.from(TABLE)
        .insert({ object_key: item.objectKey, title, file_size: fileSize, status: 'queued' })
        .select('*').single();
      if (error) {
        const { data: again } = await sb.from(TABLE).select('*').eq('object_key', item.objectKey).maybeSingle();
        if (!again) throw new Error('db');
        row = again as StreamRow;
      } else {
        row = inserted as StreamRow;
        kick(row.object_key);
      }
    }
    if (row) out.push(view(row));
  }
  return out;
}

export async function setStreamEnabled(objectKey: string, enabled: boolean): Promise<StreamView | null> {
  // Ручное выключение запоминается и имеет приоритет над автоматическим включением.
  const { data } = await db().from(TABLE).update({ enabled, manual_off: !enabled, updated_at: nowIso() }).eq('object_key', objectKey).select('*').maybeSingle();
  return data ? view(data as StreamRow) : null;
}

export async function retryStream(objectKey: string): Promise<StreamView | null> {
  const sb = db();
  const { data: old } = await sb.from(TABLE).select('video_id,file_size,bytes_sent').eq('object_key', objectKey).eq('status', 'error').maybeSingle();
  if (!old) return null;
  // Файл уже передан целиком: повторяем только проверку готовности, без новой передачи.
  const sent = !!old.video_id && Number(old.file_size) > 0 && Number(old.bytes_sent) >= Number(old.file_size);
  const { data } = await sb.from(TABLE)
    .update({ status: sent ? 'processing' : 'queued', error: null, failures: 0, attempts: 0, locked_until: null, updated_at: nowIso() })
    .eq('object_key', objectKey).eq('status', 'error').select('*').maybeSingle();
  if (!data) return null;
  kick(objectKey);
  return view(data as StreamRow);
}

/** Исходный файл удаляют: убираем его копию в Cloud Video (только созданную этой таблицей). */
export async function dropStream(objectKey: string): Promise<void> {
  const sb = db();
  const { data } = await sb.from(TABLE).select('id,video_id').eq('object_key', objectKey).maybeSingle();
  if (!data) return;
  if (data.video_id) await ycDeleteVideo(String(data.video_id)).catch(() => { /* копия останется в канале */ });
  await sb.from(TABLE).delete().eq('id', data.id);
}

async function probeManifest(url: string): Promise<number> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  await res.body?.cancel();
  return res.status;
}

/**
 * Проверка перед показом зрителям: длительность больше 0 и поток действительно открывается.
 * Иначе — понятная ошибка, зрители остаются на исходном файле.
 */
export async function verifyStream(
  durationSeconds: number | null,
  manifest: () => Promise<string | null>,
  probe: (url: string) => Promise<number> = probeManifest,
): Promise<void> {
  if (!(Number(durationSeconds) > 0)) throw new YcVideoError('verify', 'Яндекс не определил длительность ролика', 400);
  const url = await manifest();
  const status = url ? await probe(url).catch(() => 0) : 0;
  // Код 502: сразу после обработки поток может открыться не с первой попытки — проверка повторяется.
  if (status !== 200) throw new YcVideoError('verify', 'Быстрая версия не открылась при проверке', 502);
}

/** Включает показ один раз, при готовности; выключенный врачом ролик не трогает. */
export async function autoEnable(sb: SupabaseClient, id: string): Promise<void> {
  await sb.from(TABLE).update({ enabled: true, updated_at: nowIso() }).eq('id', id).eq('status', 'ready').eq('manual_off', false);
}

/** Один шаг очереди. true — работа по ролику не закончена. */
async function work(sb: SupabaseClient, row: StreamRow, started: number): Promise<{ more: boolean; delayMs: number }> {
  const save = async (patch: Partial<StreamRow>) => {
    Object.assign(row, patch);
    await sb.from(TABLE).update({ ...patch, updated_at: nowIso(), locked_until: new Date(Date.now() + LOCK_MS).toISOString() }).eq('id', row.id);
  };
  const timeLeft = () => Date.now() - started < TICK_BUDGET_MS;

  if (!row.file_size) await save({ file_size: await objectSize(row.object_key) });
  const size = Number(row.file_size);

  if (!row.video_id || !row.upload_url) {
    const fileName = (row.object_key.split('/').pop() ?? 'video.mp4').replace(/[^\w.-]+/g, '_').slice(-80);
    const created = await ycCreateVideo(row.title || streamTitle('', '', row.object_key), size, fileName);
    await save({ video_id: created.videoId, upload_url: created.tusUrl, status: 'uploading', bytes_sent: 0 });
  }

  if (row.status === 'queued' || row.status === 'uploading') {
    // Смещение спрашиваем у Яндекса: после обрыва продолжаем с подтверждённого места.
    let offset = await tusOffset(row.upload_url as string);
    if (row.status !== 'uploading' || offset !== Number(row.bytes_sent)) await save({ status: 'uploading', bytes_sent: offset });
    while (timeLeft()) {
      const part = nextChunk(offset, size, CHUNK_BYTES);
      if (!part) break;
      const bytes = await readRange(row.object_key, part.start, part.end);
      offset = await tusPatch(row.upload_url as string, part.start, bytes);
      await save({ bytes_sent: offset });
    }
    if (offset < size) return { more: true, delayMs: 0 };
    await save({ status: 'processing', bytes_sent: size });
  }

  while (timeLeft()) {
    const info = await ycGetVideo(row.video_id as string);
    if (info.status === 'READY') {
      await verifyStream(info.durationSeconds, () => ycHlsManifest(row.video_id as string));
      await save({ status: 'ready', duration_seconds: info.durationSeconds, error: null });
      await autoEnable(sb, row.id);
      return { more: false, delayMs: 0 };
    }
    if (info.status === 'ERROR') throw new YcVideoError('processing', info.errorMessage || 'Яндекс не смог обработать файл', 400);
    await save({});
    await new Promise((r) => setTimeout(r, 8000));
  }
  return { more: true, delayMs: 2000 };
}

export async function tickStreams(objectKey?: string): Promise<void> {
  const started = Date.now();
  const sb = db();
  let query = sb.from(TABLE).select('*').in('status', PENDING).or(lockFree()).order('created_at').limit(1);
  if (objectKey) query = query.eq('object_key', objectKey);
  const { data: found } = await query;
  const candidate = (found ?? [])[0] as StreamRow | undefined;
  if (!candidate) return;
  // Захват одним запросом: два запуска не работают с одним роликом одновременно.
  const { data: claimed } = await sb.from(TABLE)
    .update({ locked_until: new Date(Date.now() + LOCK_MS).toISOString(), attempts: candidate.attempts + 1, updated_at: nowIso() })
    .eq('id', candidate.id).in('status', PENDING).or(lockFree()).select('*');
  const row = (claimed ?? [])[0] as StreamRow | undefined;
  if (!row) return;

  let next: { more: boolean; delayMs: number } = { more: false, delayMs: 0 };
  try {
    if (row.attempts > MAX_ATTEMPTS) throw new YcVideoError('processing', 'Подготовка заняла слишком много времени', 400);
    next = await work(sb, row, started);
    await sb.from(TABLE).update({ failures: 0, locked_until: null, updated_at: nowIso() }).eq('id', row.id);
  } catch (e) {
    const failures = row.failures + 1;
    const permanent = e instanceof StreamInputError || (e instanceof YcVideoError && e.permanent) || failures >= MAX_FAILURES;
    const message = e instanceof YcVideoError || e instanceof StreamInputError ? e.message : 'Сбой связи при передаче файла';
    console.error('article-video-stream tick:', e instanceof YcVideoError ? `${e.step} ${e.status}` : e instanceof Error ? e.name : 'error');
    await sb.from(TABLE).update({
      failures, locked_until: null, updated_at: nowIso(),
      ...(permanent ? { status: 'error', error: message.slice(0, 300) } : {}),
    }).eq('id', row.id);
    next = { more: !permanent, delayMs: 5000 * failures };
  }
  if (next.more) kick(row.object_key, next.delayMs);
}

export function runTickInBackground(objectKey?: string): void {
  background(tickStreams(objectKey));
}
