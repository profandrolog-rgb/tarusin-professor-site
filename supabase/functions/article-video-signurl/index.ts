// Presigned URL для видео статей в Яндекс Object Storage.
// Чтение (get) доступно всем: опубликованные видео — публичный контент.
// Запись и удаление — только admin/editor. Ключи YC_* остаются на сервере.

import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { presignYcUrl, ycConfig } from '../_shared/ycStorage.ts';
import { isCronRequest } from '../_shared/cronAuth.ts';
import {
  dropStream, enqueueStreams, playbackStream, retryStream, runTickInBackground, setStreamEnabled,
  StreamInputError, streamStatuses,
} from './streams.ts';

const PREFIX = 'article-videos';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

async function requireEditor(req: Request): Promise<string | null> {
  const auth = req.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) return 'unauthorized';
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const sb = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: auth } } });
  const { data: userData } = await sb.auth.getUser();
  const uid = userData?.user?.id;
  if (!uid) return 'unauthorized';
  const sbAdmin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: roles } = await sbAdmin.from('user_roles').select('role').eq('user_id', uid);
  const ok = (roles || []).some((r: { role?: string }) => r.role === 'admin' || r.role === 'editor');
  return ok ? null : 'forbidden';
}

/** Ключ объекта должен лежать в папке видео статей и не содержать «..». */
function normalizeKey(raw: string): string {
  const key = String(raw || '').trim().replace(/^\/+/, '');
  if (!key) throw new Error('objectKey required');
  if (key.includes('..')) throw new Error('invalid objectKey');
  if (!key.startsWith(`${PREFIX}/`)) throw new Error(`objectKey must start with ${PREFIX}/`);
  return key;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    // Постоянный адрес плеера: подпись Яндекса создаётся заново для каждого запроса.
    if (req.method === 'GET' || req.method === 'HEAD') {
      const params = new URL(req.url).searchParams;
      if (params.get('operation') !== 'stream') return json({ error: 'invalid operation' }, 400);
      const objectKey = normalizeKey(params.get('objectKey') || '');
      const range = req.headers.get('Range');
      if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) {
        return json({ error: 'invalid range' }, 400);
      }
      const { bucket, accessKey, secretKey } = ycConfig();
      const url = await presignYcUrl('GET', bucket, objectKey, accessKey, secretKey, 900);
      const upstream = await fetch(url, {
        headers: range ? { Range: range } : {},
        signal: AbortSignal.timeout(15000),
      });
      if (![200, 206, 404, 416].includes(upstream.status)) {
        await upstream.body?.cancel();
        return json({ error: 'video_unavailable' }, 502);
      }
      const headers = new Headers(corsHeaders);
      for (const name of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges']) {
        const value = upstream.headers.get(name);
        if (value) headers.set(name, value);
      }
      headers.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
      headers.set('Cache-Control', 'no-store');
      headers.set('X-Content-Type-Options', 'nosniff');
      if (req.method === 'HEAD' || ![200, 206].includes(upstream.status)) {
        await upstream.body?.cancel();
        return new Response(null, { status: upstream.status, headers });
      }
      return new Response(upstream.body, { status: upstream.status, headers });
    }
    const body = await req.json().catch(() => ({}));
    const operation = String(body.operation || '').toLowerCase();

    // Потоковые копии в Yandex Cloud Video (таблица article_video_streams).
    if (operation === 'play') {
      // Доступно без входа, как get: готовая включённая копия → адрес потока, иначе прежняя ссылка на файл.
      const key = normalizeKey(String(body.objectKey || ''));
      let stream: string | null = null;
      try {
        stream = await playbackStream(key);
      } catch (e) {
        console.error('article-video-signurl play:', e instanceof Error ? e.name : 'error');
      }
      if (stream) return json({ ok: true, kind: 'hls', url: stream, objectKey: key });
      const cfg = ycConfig();
      const url = await presignYcUrl('GET', cfg.bucket, key, cfg.accessKey, cfg.secretKey, 3600);
      return json({ ok: true, kind: 'file', url, objectKey: key, expiresIn: 3600 });
    }
    if (operation === 'stream_tick') {
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      const service = !!token && token === Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
      if (!service && !(await isCronRequest(req))) return json({ error: 'forbidden' }, 403);
      runTickInBackground(body.objectKey ? normalizeKey(String(body.objectKey)) : undefined);
      return json({ ok: true }, 202);
    }
    if (operation.startsWith('stream_')) {
      const denied = await requireEditor(req);
      if (denied) return json({ error: denied }, denied === 'forbidden' ? 403 : 401);
      try {
        if (operation === 'stream_status') {
          const keys = Array.isArray(body.objectKeys) ? body.objectKeys.slice(0, 100).map((k: unknown) => normalizeKey(String(k))) : [];
          return json({ ok: true, streams: await streamStatuses(keys) });
        }
        if (operation === 'stream_enqueue') {
          const raw = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
          const items = raw.map((i: { objectKey?: unknown; caption?: unknown }) => ({
            objectKey: normalizeKey(String(i?.objectKey || '')),
            caption: String(i?.caption ?? '').slice(0, 200),
          }));
          const article = { id: String(body.articleId ?? '').slice(0, 36), slug: String(body.ownerSlug ?? '').slice(0, 200) };
          return json({ ok: true, streams: await enqueueStreams(article, items, body.create === true) });
        }
        if (operation === 'stream_toggle') {
          if (typeof body.enabled !== 'boolean') return json({ error: 'enabled required' }, 400);
          const stream = await setStreamEnabled(normalizeKey(String(body.objectKey || '')), body.enabled);
          return stream ? json({ ok: true, stream }) : json({ error: 'not_found' }, 404);
        }
        if (operation === 'stream_retry') {
          const stream = await retryStream(normalizeKey(String(body.objectKey || '')));
          return stream ? json({ ok: true, stream }) : json({ error: 'not_found' }, 404);
        }
      } catch (e) {
        if (e instanceof StreamInputError) return json({ error: e.message }, 400);
        throw e;
      }
      return json({ error: 'invalid operation' }, 400);
    }
    if (!['put', 'get', 'delete'].includes(operation)) {
      return json({ error: 'invalid operation' }, 400);
    }

    let objectKey = '';
    if (operation === 'put') {
      const denied = await requireEditor(req);
      if (denied) return json({ error: denied }, denied === 'forbidden' ? 403 : 401);
      const filename = String(body.filename || 'video').trim();
      const sanitized = filename.replace(/[^\w.\-]+/g, '_').slice(0, 200);
      objectKey = `${PREFIX}/${crypto.randomUUID()}-${sanitized}`;
    } else {
      objectKey = normalizeKey(String(body.objectKey || ''));
      // get доступен без входа (видео открыты читателям), delete — только редактору.
      if (operation === 'delete') {
        const denied = await requireEditor(req);
        if (denied) return json({ error: denied }, denied === 'forbidden' ? 403 : 401);
        // Копия в Cloud Video без исходного файла не нужна; сбой здесь удалению файла не мешает.
        await dropStream(objectKey).catch(() => {});
      }
    }

    const { bucket, accessKey, secretKey } = ycConfig();
    const ttl = operation === 'get' ? 3600 : 900;
    const method = operation === 'put' ? 'PUT' : operation === 'delete' ? 'DELETE' : 'GET';
    const url = await presignYcUrl(method, bucket, objectKey, accessKey, secretKey, ttl);

    return json({ ok: true, url, objectKey, bucket, method, expiresIn: ttl });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'internal error';
    console.error('article-video-signurl error:', msg);
    const status = msg.includes('required') || msg.includes('invalid') || msg.includes('must start') ? 400 : 500;
    return json({ error: msg }, status);
  }
});
