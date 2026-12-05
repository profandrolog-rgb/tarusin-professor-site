// Postbuild: каждый URL из dist/sitemap.xml обязан иметь dist/<path>/index.html
// с <link rel="canonical"> ровно на этот URL. Иначе сборка падает со списком.
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function sitemapUrls(xml) {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
}

export function canonicalOf(html) {
  const tags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of tags) {
    if (/rel=["']canonical["']/i.test(tag)) {
      const m = tag.match(/href=["']([^"']+)["']/i);
      if (m) return m[1];
    }
  }
  return null;
}

export async function verifySitemapPrerender(distDir) {
  const sitemapPath = join(distDir, "sitemap.xml");
  if (!existsSync(sitemapPath)) return { total: 0, problems: [`нет файла ${sitemapPath}`] };
  const urls = sitemapUrls(await readFile(sitemapPath, "utf8"));
  const problems = [];
  for (const url of urls) {
    const path = new URL(url).pathname;
    const file = join(distDir, decodeURIComponent(path), "index.html");
    if (!existsSync(file)) {
      problems.push(`${url} — нет ${file}`);
      continue;
    }
    const canonical = canonicalOf(await readFile(file, "utf8"));
    if (canonical !== url) problems.push(`${url} — canonical ${canonical ?? "отсутствует"}`);
  }
  return { total: urls.length, problems };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const dist = resolve(process.argv[2] || "dist");
  const { total, problems } = await verifySitemapPrerender(dist);
  if (problems.length || total === 0) {
    console.error(`sitemap-prerender: ошибок ${problems.length} из ${total} URL:`);
    for (const p of problems) console.error("  - " + p);
    if (total === 0) console.error("  - sitemap пуст");
    process.exit(1);
  }
  console.log(`sitemap-prerender: OK, ${total}/${total} URL имеют собственный HTML с совпадающим canonical`);
}
