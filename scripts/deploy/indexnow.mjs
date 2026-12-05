// Notifies IndexNow (Yandex, Bing) about public pages changed by this deploy.
// Never fails the deployment: every problem is a warning.
import { readFile, readdir } from 'node:fs/promises';
import { buildIndexNowUrls, indexNowPayload } from './indexNowLib.mjs';

const ENDPOINTS = ['https://yandex.com/indexnow', 'https://api.indexnow.org/indexnow'];

async function main() {
  const dist = process.argv[2] || 'dist';
  const listFile = process.argv[3] || 'changed-html.txt';
  const keyFile = (await readdir('public')).find((n) => /^[0-9a-f]{32}\.txt$/.test(n));
  if (!keyFile) return console.warn('::warning::IndexNow: key file not found; skipped');
  const key = (await readFile(`public/${keyFile}`, 'utf8')).trim();
  let changed = [];
  try { changed = (await readFile(listFile, 'utf8')).split('\n').filter(Boolean); }
  catch { return console.warn('::warning::IndexNow: changed list missing; skipped'); }
  const urls = buildIndexNowUrls(changed, await readFile(`${dist}/sitemap.xml`, 'utf8'));
  if (!urls.length) return console.log('IndexNow: no changed sitemap pages');
  const body = JSON.stringify(indexNowPayload(urls, key));
  for (const endpoint of ENDPOINTS) {
    try {
      const r = await fetch(endpoint, {
        method: 'POST', body, signal: AbortSignal.timeout(30000),
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
      await r.body?.cancel();
      if (r.ok) console.log(`IndexNow ${endpoint}: HTTP ${r.status}, ${urls.length} URL`);
      else console.warn(`::warning::IndexNow ${endpoint}: HTTP ${r.status}`);
    } catch {
      console.warn(`::warning::IndexNow ${endpoint}: transport failure`);
    }
  }
}

main().catch(() => console.warn('::warning::IndexNow: unexpected failure; deploy unaffected'));
