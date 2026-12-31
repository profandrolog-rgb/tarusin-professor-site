// ВРЕМЕННАЯ функция этапа 0 (проверка Yandex Cloud Video). Только admin.
// Создаёт ОДИН тестовый ролик в канале и читает только его; чужие ролики,
// настройки канала и доступы не трогает. Ключ и IAM-токен наружу не отдаёт.
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { requireRole } from '../_shared/requireRole.ts';

const CHANNEL_ID = 'vplc7zlomfrlxtvxbyhs';
const TEST_TITLE = 'ТЕСТ загрузки — можно удалить';
const API = 'https://video.api.cloud.yandex.net/video/v1';
const MAX_BYTES = 8 * 1024 * 1024;

const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('run'), fileName: z.string().regex(/^[\w.-]{1,80}$/), fileBase64: z.string().min(100).max(12_000_000) }),
  z.object({ action: z.literal('status'), videoId: z.string().regex(/^[a-z0-9]{10,50}$/) }),
  z.object({ action: z.literal('manifests'), videoId: z.string().regex(/^[a-z0-9]{10,50}$/) }),
]);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

class StageError extends Error {
  constructor(public step: string, message: string) { super(message); }
}

const b64url = (data: Uint8Array | string) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** IAM-токен по авторизованному ключу: JWT PS256 → обмен в IAM. */
async function iamToken(): Promise<string> {
  const raw = Deno.env.get('YC_VIDEO_SA_KEY');
  if (!raw) throw new StageError('key', 'Секрет YC_VIDEO_SA_KEY не задан');
  let key: { id?: string; service_account_id?: string; private_key?: string };
  try { key = JSON.parse(raw); } catch { throw new StageError('key', 'Значение YC_VIDEO_SA_KEY не разбирается как JSON'); }
  if (!key?.id || !key.service_account_id || !key.private_key) {
    throw new StageError('key', 'В YC_VIDEO_SA_KEY нет полей id, service_account_id или private_key');
  }
  const pem = key.private_key.slice(Math.max(0, key.private_key.indexOf('-----BEGIN')));
  const der = Uint8Array.from(atob(pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey('pkcs8', der, { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['sign']);
  } catch { throw new StageError('key', 'Закрытый ключ в YC_VIDEO_SA_KEY не читается (ожидается PKCS#8 PEM)'); }
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ typ: 'JWT', alg: 'PS256', kid: key.id }));
  const claims = b64url(JSON.stringify({
    iss: key.service_account_id, aud: 'https://iam.api.cloud.yandex.net/iam/v1/tokens', iat: now, exp: now + 600,
  }));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'RSA-PSS', saltLength: 32 }, cryptoKey, new TextEncoder().encode(`${head}.${claims}`)));
  const res = await fetch('https://iam.api.cloud.yandex.net/iam/v1/tokens', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jwt: `${head}.${claims}.${b64url(sig)}` }), signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.iamToken) throw new StageError('iam', `IAM HTTP ${res.status}: ${String(data.message ?? 'нет токена')}`);
  return data.iamToken as string;
}

async function api(token: string, step: string, path: string, init: RequestInit = {}) {
  const res = await fetch(path.startsWith('https://') ? path : `${API}${path}`, {
    ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new StageError(step, `HTTP ${res.status}: ${String(data.message ?? JSON.stringify(data)).slice(0, 500)}`);
  return data;
}

/** Только тестовый ролик этого канала: другие ролики функция не читает. */
async function testVideo(token: string, videoId: string) {
  const v = await api(token, 'get', `/videos/${videoId}`);
  if (v.channelId !== CHANNEL_ID || v.title !== TEST_TITLE) throw new StageError('get', 'Это не тестовый ролик этапа 0');
  return v;
}

/** Адрес без значений подписи: остаются имена параметров и числа (сроки). */
function describeUrl(value: string) {
  const u = new URL(value);
  const params: Record<string, string> = {};
  for (const [k, v] of u.searchParams) params[k] = /^\d{1,13}$/.test(v) ? v : `<${v.length} симв.>`;
  return { host: u.hostname, path: u.pathname.replace(/[A-Za-z0-9_-]{40,}/g, '<…>'), params };
}

async function probeManifest(url: string, type: string) {
  const out: Record<string, unknown> = { type, url: describeUrl(url) };
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  out.http = res.status;
  out.cacheControl = res.headers.get('cache-control');
  out.expiresHeader = res.headers.get('expires');
  const text = await res.text();
  out.bytes = text.length;
  if (type !== 'HLS') { out.looksValid = text.includes('<MPD'); return out; }
  out.looksValid = text.startsWith('#EXTM3U');
  const lines = text.split('\n').map((l) => l.trim());
  out.variants = lines.filter((l) => l.startsWith('#EXT-X-STREAM-INF')).map((l) => ({
    resolution: l.match(/RESOLUTION=([^,]+)/)?.[1] ?? null, bandwidth: Number(l.match(/[^-]BANDWIDTH=(\d+)/)?.[1] ?? 0),
  }));
  const firstVariant = lines.find((l, i) => l && !l.startsWith('#') && lines[i - 1]?.startsWith('#EXT-X-STREAM-INF'));
  if (!firstVariant) return out;
  const variantUrl = new URL(firstVariant, url).href;
  const vr = await fetch(variantUrl, { signal: AbortSignal.timeout(20000) });
  const vt = await vr.text();
  out.variantPlaylist = { http: vr.status, url: describeUrl(variantUrl), segments: (vt.match(/#EXTINF/g) ?? []).length };
  const seg = vt.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  if (seg) {
    const segUrl = new URL(seg, variantUrl).href;
    const sr = await fetch(segUrl, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(20000) });
    await sr.body?.cancel();
    out.firstSegment = { http: sr.status, contentType: sr.headers.get('content-type'), url: describeUrl(segUrl) };
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const denied = await requireRole(req, ['admin'], corsHeaders);
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
  const body = parsed.data;
  try {
    const t0 = Date.now();
    const token = await iamToken();
    const iamMs = Date.now() - t0;

    if (body.action === 'run') {
      const bytes = Uint8Array.from(atob(body.fileBase64), (c) => c.charCodeAt(0));
      if (bytes.length > MAX_BYTES) return json({ error: 'file_too_large' }, 400);
      const created = await api(token, 'create', '/videos', {
        method: 'POST',
        body: JSON.stringify({
          channel_id: CHANNEL_ID, title: TEST_TITLE,
          tusd: { file_size: bytes.length, file_name: body.fileName }, sign_url_access: {},
        }),
      });
      const videoId: string | undefined = created.metadata?.videoId ?? created.response?.id ?? created.videoId;
      if (!videoId) throw new StageError('create', 'В ответе на создание нет идентификатора ролика');
      let uploadUrl: string | undefined = created.response?.tusd?.url ?? created.tusd?.url;
      if (!uploadUrl) uploadUrl = (await api(token, 'get', `/videos/${videoId}`)).tusd?.url;
      if (!uploadUrl || new URL(uploadUrl).hostname !== 'tusd.video.cloud.yandex.net') {
        throw new StageError('create', 'Нет адреса загрузки tus');
      }
      const t1 = Date.now();
      const up = await fetch(uploadUrl, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': '0', 'Tus-Resumable': '1.0.0' },
        body: bytes, signal: AbortSignal.timeout(120000),
      });
      const upText = up.ok ? '' : (await up.text()).slice(0, 300);
      if (!up.ok) throw new StageError('upload', `tus HTTP ${up.status}: ${upText}`);
      return json({
        ok: true, iamTokenReceived: true, iamMs, videoId, bytes: bytes.length, uploadMs: Date.now() - t1,
        uploadOffset: up.headers.get('Upload-Offset'), uploadNeededAuthHeader: false,
      });
    }

    const v = await testVideo(token, body.videoId);
    if (body.action === 'status') {
      return json({
        ok: true, videoId: v.id, status: v.status, visibilityStatus: v.visibilityStatus, duration: v.duration,
        access: v.signUrlAccess ? 'sign_url' : v.publicAccess ? 'public' : 'unknown',
        createdAt: v.createdAt, updatedAt: v.updatedAt, errorMessage: v.errorMessage ?? null,
      });
    }

    const m = await api(token, 'manifests', `/videos/${v.id}:getManifests`);
    const manifests = [];
    for (const item of m.manifests ?? []) {
      try { manifests.push(await probeManifest(String(item.url), String(item.type))); }
      catch (e) { manifests.push({ type: item.type, error: e instanceof Error ? e.message : 'fetch failed' }); }
    }
    let player: unknown = null;
    try {
      const p = await api(token, 'player', `/videos/${v.id}:getPlayerURL`);
      player = describeUrl(String(p.playerUrl));
    } catch (e) { player = { error: e instanceof Error ? e.message : 'failed' }; }
    return json({ ok: true, videoId: v.id, status: v.status, serverTime: Math.floor(Date.now() / 1000), manifests, player });
  } catch (e) {
    if (e instanceof StageError) return json({ ok: false, step: e.step, error: e.message }, 502);
    console.error('yc-video-stage0-test error:', e instanceof Error ? e.name : 'unknown');
    return json({ ok: false, step: 'internal', error: 'internal error' }, 500);
  }
});
