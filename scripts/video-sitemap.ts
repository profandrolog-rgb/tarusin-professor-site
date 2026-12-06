/** Pure video sitemap generator: no authentication, signed links or invented metadata. */
export interface SitemapVideo {
  source: string;
  page: string;
  title?: string | null;
  description?: string | null;
  thumbnail?: string | null;
  media?: string | null;
  duration?: number | null;
  publicationDate?: string | null;
  published: boolean;
  public: boolean;
}

const BASE = 'https://tarusin.pro';
const CLOSED = /^\/(?:en\/)?(?:admin|cabinet|p|portal|parent|s|auth|\.lovable)(?:\/|$)/;
const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
export function plainText(value: string | null | undefined) {
  return (value ?? '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]*>/g, ' ').replace(/&(?:amp|lt|gt|quot|apos|nbsp);|&#(?:x[0-9a-f]+|\d+);/gi, (entity) => {
      const named: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ' };
      if (entity.toLowerCase() in named) return named[entity.toLowerCase()];
      const hex = entity.startsWith('&#x');
      const n = parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/\s+/g, ' ').trim();
}

/** Only permanent HTTPS URLs: query strings are rejected unless stripped safe player controls. */
export function permanentUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || /\/object\/sign\/|\/authenticated\/|\/private\//i.test(u.pathname)) return null;
    return u.href;
  } catch { return null; }
}

export function cloudPlayer(value: string | null | undefined): string | null {
  if (!value) return null;
  const src = value.trim().startsWith('<') ? value.match(/\bsrc=["']([^"']+)["']/i)?.[1] : value;
  if (!src) return null;
  try {
    const u = new URL(src.replace(/&amp;/g, '&'));
    if (u.hostname !== 'runtime.video.cloud.yandex.net' || !/^\/player\/video\/[a-z0-9-]+\/?$/i.test(u.pathname)) return null;
    for (const key of [...u.searchParams.keys()]) {
      if (!['autoplay', 'mute', 'loop', 'controls', 't'].includes(key)) return null;
    }
    u.search = '';
    return permanentUrl(u.href);
  } catch { return null; }
}

export async function cloudMetadata(player: string, fetcher: typeof fetch = fetch) {
  const url = new URL(player);
  url.searchParams.set('format', 'json');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let response: Response;
  try {
    response = await fetcher(url.href, { headers: { accept: 'application/json' }, signal: controller.signal });
  } finally { clearTimeout(timer); }
  if (!response.ok) throw new Error(`Cloud Video metadata: HTTP ${response.status}`);
  const payload = await response.json();
  const content = payload?.content;
  const thumbnail = permanentUrl(content?.thumbnail) ?? permanentUrl(content?.first_frame_url);
  return {
    thumbnail: thumbnail && new URL(thumbnail).hostname === 'resizer.video.cloud.yandex.net' ? thumbnail : null,
    duration: typeof content?.duration === 'number' ? content.duration : null,
  };
}

export function generateVideoSitemap(videos: SitemapVideo[], sitemapUrls: Set<string>) {
  const blocks: string[] = [];
  const included: Array<{ source: string; page: string }> = [];
  const skipped: Array<{ source: string; reason: string }> = [];
  const seen = new Set<string>();
  for (const video of videos) {
    const skip = (reason: string) => skipped.push({ source: video.source, reason });
    if (!video.published || !video.public) { skip('not_public'); continue; }
    const page = permanentUrl(video.page.startsWith('/') ? BASE + video.page : video.page);
    if (!page || new URL(page).origin !== BASE || CLOSED.test(new URL(page).pathname)) { skip('private_or_invalid_page'); continue; }
    if (!sitemapUrls.has(page)) { skip('page_not_in_sitemap'); continue; }
    const title = plainText(video.title);
    if (!title) { skip('missing_title'); continue; }
    const thumbnail = permanentUrl(video.thumbnail);
    if (!thumbnail) { skip('missing_or_temporary_thumbnail'); continue; }
    const description = plainText(video.description).slice(0, 2048);
    if (!description) { skip('missing_description'); continue; }
    const player = cloudPlayer(video.media);
    const content = player ? null : permanentUrl(video.media);
    if (!player && (!content || !/\.(mp4|webm|mov|m4v|m3u8)$/i.test(new URL(content).pathname))) { skip('missing_or_nonpublic_media'); continue; }
    if (player && new URL(thumbnail).hostname !== 'resizer.video.cloud.yandex.net') { skip('missing_cloud_thumbnail'); continue; }
    const identity = `${page}\n${player ?? content}`;
    if (seen.has(identity)) { skip('duplicate'); continue; }
    seen.add(identity);
    const duration = Math.floor(video.duration ?? 0);
    const date = video.publicationDate && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(video.publicationDate) && Number.isFinite(Date.parse(video.publicationDate)) ? video.publicationDate : null;
    blocks.push([
      '  <url>', `    <loc>${escapeXml(page)}</loc>`, '    <video:video>',
      `      <video:thumbnail_loc>${escapeXml(thumbnail)}</video:thumbnail_loc>`,
      `      <video:title>${escapeXml(title.slice(0, 100))}</video:title>`,
      `      <video:description>${escapeXml(description)}</video:description>`,
      `      <video:${player ? 'player_loc' : 'content_loc'}>${escapeXml(player ?? content ?? '')}</video:${player ? 'player_loc' : 'content_loc'}>`,
      duration > 0 && duration <= 28800 ? `      <video:duration>${duration}</video:duration>` : null,
      date ? `      <video:publication_date>${escapeXml(date)}</video:publication_date>` : null,
      '    </video:video>', '  </url>',
    ].filter(Boolean).join('\n'));
    included.push({ source: video.source, page });
  }
  return {
    xml: ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">', ...blocks, '</urlset>'].join('\n'),
    included, skipped,
  };
}