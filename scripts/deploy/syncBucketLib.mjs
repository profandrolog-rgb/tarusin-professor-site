// Pure deployment rules; no filesystem, credentials, or network access.
const TYPES = {
  html: 'text/html; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  mjs: 'application/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
  txt: 'text/plain; charset=utf-8', xml: 'application/xml; charset=utf-8',
  webmanifest: 'application/manifest+json; charset=utf-8',
  map: 'application/json; charset=utf-8',
};

export function contentType(key) {
  return TYPES[key.split('.').pop().toLowerCase()] || 'application/octet-stream';
}

export function cacheControl(key) {
  if (key.startsWith('assets/')) return 'public, max-age=31536000, immutable';
  const name = key.split('/').pop();
  if (/\.html$/i.test(key) || /^sitemap.*\.xml$/i.test(name) || name === 'robots.txt' ||
      /^(?:manifest(?:\.[^/]+)?|.*\.webmanifest)$/i.test(name)) return 'no-cache';
  return 'public, max-age=3600';
}

export function keysForFile(relativePath) {
  const key = relativePath.replace(/\\/g, '/');
  if (key !== 'index.html' && key.endsWith('/index.html')) {
    const directory = key.slice(0, -'/index.html'.length);
    return [key, `${directory}/`, directory];
  }
  return [key];
}

// Retirement ledger: when each hashed asset stopped being part of the build.
// An asset's own LastModified is its upload time; unchanged assets are never
// re-uploaded, so it says nothing about when the asset left the build.
export const RETIRED_ASSETS_KEY = '.deploy/retired-assets.json';
export const ASSET_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

export function parseRetiredAssets(text) {
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([key, at]) =>
      key.startsWith('assets/') && typeof at === 'string' && Number.isFinite(Date.parse(at))));
  } catch {
    return {};
  }
}

/** Assets absent from this build, each with the time it was first seen absent. */
export function updateRetiredAssets(remote, currentKeys, previous = {}, now = Date.now()) {
  const current = new Set(currentKeys);
  const next = {};
  for (const key of remote.keys()) {
    if (!key.startsWith('assets/') || current.has(key)) continue;
    const at = Date.parse(previous[key]);
    next[key] = new Date(Number.isFinite(at) && at <= now ? at : now).toISOString();
  }
  return next;
}

export function planCleanup(remote, currentKeys, hasIndexHtml, now = Date.now(), retired = {}) {
  const current = new Set(currentKeys);
  if (!hasIndexHtml || current.size === 0 || !current.has('index.html')) return [];
  const cutoff = now - ASSET_GRACE_MS;
  return [...remote.entries()].filter(([key, object]) => {
    if (current.has(key) || key === RETIRED_ASSETS_KEY) return false;
    if (!key.startsWith('assets/')) return true;
    // Keep an asset for three days after it left the build (open tabs, cached HTML).
    const retiredAt = Date.parse(retired[key]);
    return Number.isFinite(retiredAt) && retiredAt < cutoff && Date.parse(object.lastModified) < cutoff;
  }).map(([key]) => key);
}

function decodeXml(value) {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity) => {
      if (entity.startsWith('#')) {
        return String.fromCodePoint(entity[1].toLowerCase() === 'x'
          ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10));
      }
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity.toLowerCase()];
    });
}

export function parseListObjectsXml(xml) {
  if (!/<ListBucketResult(?:\s[^>]*)?>[\s\S]*<\/ListBucketResult>/.test(xml)) {
    throw new Error('Invalid ListObjectsV2 XML');
  }
  const field = (source, name) => {
    const match = source.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`));
    return match ? decodeXml(match[1]) : null;
  };
  const objects = new Map();
  for (const match of xml.matchAll(/<Contents(?:\s[^>]*)?>([\s\S]*?)<\/Contents>/g)) {
    const key = field(match[1], 'Key');
    const etag = field(match[1], 'ETag');
    const lastModified = field(match[1], 'LastModified');
    if (!key || etag === null || !lastModified || !Number.isFinite(Date.parse(lastModified))) {
      throw new Error('Invalid ListObjectsV2 object');
    }
    objects.set(key, { etag: etag.replace(/^"|"$/g, ''), lastModified });
  }
  const truncated = field(xml, 'IsTruncated')?.trim();
  if (truncated !== 'true' && truncated !== 'false') throw new Error('Missing ListObjectsV2 pagination flag');
  const nextToken = field(xml, 'NextContinuationToken');
  if (truncated === 'true' && !nextToken) throw new Error('Missing ListObjectsV2 continuation token');
  return { objects, nextToken: truncated === 'true' ? nextToken : null };
}