// Yandex Cloud Video: IAM-токен по ключу сервисного аккаунта и вызовы API.
// Только для edge-функций. Ключ, токен и подписанные адреса в журналы не пишутся.

export const YC_VIDEO_CHANNEL_ID = 'vplc7zlomfrlxtvxbyhs';
const API = 'https://video.api.cloud.yandex.net/video/v1';
const TUS_HOST = 'tusd.video.cloud.yandex.net';

export class YcVideoError extends Error {
  constructor(public step: string, message: string, public status = 0) {
    super(message);
  }
  /** Повтор бесполезен: неверный ключ, нет прав, ролик не найден. */
  get permanent(): boolean {
    return this.step === 'key' || [400, 401, 403, 404].includes(this.status);
  }
}

const b64url = (data: Uint8Array | string) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

let cachedToken: { value: string; until: number } | null = null;

/** IAM-токен: JWT PS256 → обмен в IAM; в памяти функции держится 50 минут. */
export async function ycIamToken(): Promise<string> {
  if (cachedToken && cachedToken.until > Date.now()) return cachedToken.value;
  const raw = Deno.env.get('YC_VIDEO_SA_KEY');
  if (!raw) throw new YcVideoError('key', 'Секрет YC_VIDEO_SA_KEY не задан');
  let key: { id?: string; service_account_id?: string; private_key?: string };
  try {
    key = JSON.parse(raw);
  } catch {
    throw new YcVideoError('key', 'Значение YC_VIDEO_SA_KEY не разбирается как JSON');
  }
  if (!key?.id || !key.service_account_id || !key.private_key) {
    throw new YcVideoError('key', 'В YC_VIDEO_SA_KEY нет полей id, service_account_id или private_key');
  }
  const pem = key.private_key.slice(Math.max(0, key.private_key.indexOf('-----BEGIN')));
  let cryptoKey: CryptoKey;
  try {
    const der = Uint8Array.from(atob(pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
    cryptoKey = await crypto.subtle.importKey('pkcs8', der, { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['sign']);
  } catch {
    throw new YcVideoError('key', 'Закрытый ключ в YC_VIDEO_SA_KEY не читается');
  }
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ typ: 'JWT', alg: 'PS256', kid: key.id }));
  const claims = b64url(JSON.stringify({
    iss: key.service_account_id, aud: 'https://iam.api.cloud.yandex.net/iam/v1/tokens', iat: now, exp: now + 600,
  }));
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'RSA-PSS', saltLength: 32 }, cryptoKey, new TextEncoder().encode(`${head}.${claims}`)),
  );
  const res = await fetch('https://iam.api.cloud.yandex.net/iam/v1/tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jwt: `${head}.${claims}.${b64url(sig)}` }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.iamToken) throw new YcVideoError('iam', `IAM HTTP ${res.status}`, res.status);
  cachedToken = { value: String(data.iamToken), until: Date.now() + 50 * 60_000 };
  return cachedToken.value;
}

async function api(step: string, path: string, init: RequestInit = {}) {
  const token = await ycIamToken();
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new YcVideoError(step, `Cloud Video HTTP ${res.status}: ${String(data.message ?? '').slice(0, 300)}`, res.status);
  }
  return data;
}

export interface YcVideoInfo {
  id: string;
  channelId: string;
  title: string;
  status: string;
  durationSeconds: number | null;
  tusUrl: string | null;
  errorMessage: string | null;
}

function toInfo(v: Record<string, unknown>): YcVideoInfo {
  const duration = typeof v.duration === 'string' ? Math.round(parseFloat(v.duration)) : null;
  const tus = (v.tusd as { url?: string } | undefined)?.url ?? null;
  return {
    id: String(v.id ?? ''),
    channelId: String(v.channelId ?? ''),
    title: String(v.title ?? ''),
    status: String(v.status ?? ''),
    durationSeconds: Number.isFinite(duration) ? duration : null,
    tusUrl: tus && isTusUrl(tus) ? tus : null,
    errorMessage: v.errorMessage ? String(v.errorMessage).slice(0, 300) : null,
  };
}

export function isTusUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname === TUS_HOST;
  } catch {
    return false;
  }
}

/** Ролик читается только из нашего канала: чужие ролики функции недоступны. */
export async function ycGetVideo(videoId: string): Promise<YcVideoInfo> {
  const info = toInfo(await api('get', `/videos/${encodeURIComponent(videoId)}`));
  if (info.channelId !== YC_VIDEO_CHANNEL_ID) throw new YcVideoError('get', 'Ролик не из канала сайта', 404);
  return info;
}

/** Создаёт ролик с доступом по временной ссылке и возвращает адрес загрузки TUS. */
export async function ycCreateVideo(title: string, fileSize: number, fileName: string): Promise<{ videoId: string; tusUrl: string }> {
  const created = await api('create', '/videos', {
    method: 'POST',
    body: JSON.stringify({
      channel_id: YC_VIDEO_CHANNEL_ID,
      title,
      tusd: { file_size: fileSize, file_name: fileName },
      sign_url_access: {},
    }),
  });
  const videoId: string | undefined = created.metadata?.videoId ?? created.response?.id ?? created.videoId;
  if (!videoId) throw new YcVideoError('create', 'В ответе на создание нет идентификатора ролика');
  let tusUrl: string | undefined = created.response?.tusd?.url ?? created.tusd?.url;
  if (!tusUrl || !isTusUrl(tusUrl)) tusUrl = (await ycGetVideo(videoId)).tusUrl ?? undefined;
  if (!tusUrl) throw new YcVideoError('create', 'Нет адреса загрузки');
  return { videoId, tusUrl };
}

export async function ycUpdateTitle(videoId: string, title: string): Promise<void> {
  await ycGetVideo(videoId);
  await api('update', `/videos/${encodeURIComponent(videoId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ field_mask: 'title', title }),
  });
}

export async function ycDeleteVideo(videoId: string): Promise<void> {
  await ycGetVideo(videoId);
  await api('delete', `/videos/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
}

/** Свежий адрес HLS; хранить его нельзя — запрашивается перед каждым просмотром. */
export async function ycHlsManifest(videoId: string): Promise<string | null> {
  const data = await api('manifests', `/videos/${encodeURIComponent(videoId)}:getManifests`);
  return pickHls(data.manifests);
}

export function pickHls(manifests: unknown): string | null {
  if (!Array.isArray(manifests)) return null;
  for (const m of manifests) {
    const url = String((m as { url?: string })?.url ?? '');
    if (String((m as { type?: string })?.type) !== 'HLS') continue;
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' && /\.video\.cloud\.yandex\.net$/.test(u.hostname)) return url;
    } catch { /* следующий */ }
  }
  return null;
}

/** Сколько байт TUS уже принял (для продолжения после обрыва). */
export async function tusOffset(tusUrl: string): Promise<number> {
  if (!isTusUrl(tusUrl)) throw new YcVideoError('tus', 'Неверный адрес загрузки');
  const res = await fetch(tusUrl, { method: 'HEAD', headers: { 'Tus-Resumable': '1.0.0' }, signal: AbortSignal.timeout(20000) });
  await res.body?.cancel();
  const offset = Number(res.headers.get('Upload-Offset'));
  if (!res.ok || !Number.isFinite(offset)) throw new YcVideoError('tus', `TUS HEAD HTTP ${res.status}`, res.status);
  return offset;
}

/** Передаёт одну часть; возвращает новое смещение, подтверждённое Яндексом. */
export async function tusPatch(tusUrl: string, offset: number, bytes: Uint8Array): Promise<number> {
  if (!isTusUrl(tusUrl)) throw new YcVideoError('tus', 'Неверный адрес загрузки');
  const res = await fetch(tusUrl, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': String(offset), 'Tus-Resumable': '1.0.0' },
    body: bytes as unknown as BodyInit,
    signal: AbortSignal.timeout(90000),
  });
  await res.body?.cancel();
  const next = Number(res.headers.get('Upload-Offset'));
  if (!res.ok || !Number.isFinite(next)) throw new YcVideoError('tus', `TUS PATCH HTTP ${res.status}`, res.status);
  return next;
}

/** Границы следующей части файла; null — файл передан целиком. */
export function nextChunk(offset: number, size: number, chunk: number): { start: number; end: number } | null {
  if (!(size > 0) || offset >= size) return null;
  const start = Math.max(0, offset);
  return { start, end: Math.min(size, start + chunk) - 1 };
}

/** Название ролика в канале: статья + подпись, без служебного имени файла. */
export function streamTitle(articleTitle: string, caption: string, objectKey: string): string {
  const clean = (s: string) => String(s || '').replace(/\s+/g, ' ').trim();
  const parts = [clean(articleTitle), clean(caption)].filter(Boolean);
  if (!parts.length) {
    const file = objectKey.split('/').pop() ?? objectKey;
    parts.push(`Видео статьи (${file.replace(/^[0-9a-f-]{36}-/i, '')})`);
  }
  return parts.join(' — ').slice(0, 300);
}
