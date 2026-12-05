// Pure helpers for IndexNow submission after bucket sync.
export const INDEXNOW_HOST = 'tarusin.pro';
export const INDEXNOW_LIMIT = 10000;

/** dist-relative HTML file → public URL ("index.html" → "/", "blog/index.html" → "/blog/"). */
export function fileToUrl(file, host = INDEXNOW_HOST) {
  const f = file.replace(/\\/g, '/').replace(/^\/+/, '');
  if (f === 'index.html') return `https://${host}/`;
  if (f.endsWith('/index.html')) return `https://${host}/${f.slice(0, -'index.html'.length)}`;
  return null;
}

export function sitemapLocs(xml) {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
}

/** Changed HTML files of this deploy, limited to URLs listed in the sitemap. */
export function buildIndexNowUrls(changedFiles, sitemapXml, host = INDEXNOW_HOST) {
  const allowed = new Set(sitemapLocs(sitemapXml));
  const out = [];
  for (const file of changedFiles) {
    const url = fileToUrl(file, host);
    if (url && allowed.has(url) && !out.includes(url)) out.push(url);
  }
  return out.slice(0, INDEXNOW_LIMIT);
}

export function indexNowPayload(urls, key, host = INDEXNOW_HOST) {
  return { host, key, keyLocation: `https://${host}/${key}.txt`, urlList: urls };
}
