// Postbuild: каждый URL из dist/sitemap.xml обязан иметь dist/<path>/index.html
// с <link rel="canonical"> ровно на этот URL. Иначе сборка падает со списком.
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { verifyEnglishHome } from "./verify-english-home.mjs";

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

export function verifyVideoSitemap(xml, mainUrls) {
  let dom;
  try {
    dom = new JSDOM(xml, { contentType: "application/xml" });
    const doc = dom.window.document;
    const ns = "http://www.sitemaps.org/schemas/sitemap/0.9";
    const videoNs = "http://www.google.com/schemas/sitemap-video/1.1";
    if (doc.documentElement.localName !== "urlset" || doc.documentElement.namespaceURI !== ns) return ["video-sitemap: неверный корневой элемент/namespace"];
    const problems = [];
    for (const entry of doc.getElementsByTagNameNS(ns, "url")) {
      const loc = entry.getElementsByTagNameNS(ns, "loc")[0]?.textContent?.trim();
      if (!loc || !mainUrls.has(loc)) problems.push(`video-sitemap: ${loc ?? "loc отсутствует"} — нет в sitemap.xml`);
      const videos = entry.getElementsByTagNameNS(videoNs, "video");
      if (!videos.length) problems.push(`video-sitemap: ${loc} — нет video:video`);
      for (const video of videos) {
        for (const field of ["thumbnail_loc", "title", "description"]) {
          if (!video.getElementsByTagNameNS(videoNs, field)[0]?.textContent?.trim()) problems.push(`video-sitemap: ${loc} — нет video:${field}`);
        }
        if (!["player_loc", "content_loc"].some(f => video.getElementsByTagNameNS(videoNs, f)[0]?.textContent?.trim())) problems.push(`video-sitemap: ${loc} — нет плеера/файла`);
      }
    }
    return problems;
  } catch (error) {
    return [`video-sitemap: невалидный XML — ${error.message}`];
  } finally { dom?.window.close(); }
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
    const html = await readFile(file, "utf8");
    const canonical = canonicalOf(html);
    if (canonical !== url) problems.push(`${url} — canonical ${canonical ?? "отсутствует"}`);
    if (path === "/en/") problems.push(...verifyEnglishHome(html).problems);
  }
  const videoPath = join(distDir, "video-sitemap.xml");
  if (!existsSync(videoPath)) problems.push(`video-sitemap: нет файла ${videoPath}`);
  else problems.push(...verifyVideoSitemap(await readFile(videoPath, "utf8"), new Set(urls)));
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
