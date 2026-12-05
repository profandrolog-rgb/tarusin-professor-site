// Runs after `vite-react-ssg build` (postbuild hook); writes dist/sitemap.xml.
// Also writes public/sitemap.xml so the dev server serves a fresh copy.
import { writeFileSync, mkdirSync, existsSync } from "fs";
import { resolve } from "path";
import { createClient } from "@supabase/supabase-js";
import { hasEnglishTranslation } from "../src/lib/englishSeo";

const BASE_URL = "https://tarusin.pro";
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || "https://bpbwkizvvythqotcyfii.supabase.co";
const SUPABASE_KEY =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJwYndraXp2dnl0aHFvdGN5ZmlpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njk1Njc2MTQsImV4cCI6MjA4NTE0MzYxNH0.iv_pLSj27wOMUmfY0HOJ91bPm1u-b4wjiScYrP03bww";

interface SitemapEntry {
  /** «Голый» путь без префикса /en, например "/" или "/for-parents/". */
  path: string;
  lastmod?: string;
  changefreq?: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";
  priority?: string;
}

const staticEntries: SitemapEntry[] = [
  { path: "/", changefreq: "weekly", priority: "1.0" },
  { path: "/for-parents/", changefreq: "weekly", priority: "0.9" },
  { path: "/for-doctors/", changefreq: "weekly", priority: "0.8" },
  { path: "/team/", changefreq: "monthly", priority: "0.7" },
  { path: "/media/", changefreq: "weekly", priority: "0.7" },
  { path: "/videos/", changefreq: "weekly", priority: "0.7" },
  { path: "/video-cases/", changefreq: "weekly", priority: "0.7" },
  { path: "/reviews/", changefreq: "weekly", priority: "0.7" },
  { path: "/contacts/", changefreq: "monthly", priority: "0.7" },
  { path: "/publications/", changefreq: "monthly", priority: "0.7" },
  { path: "/methodologies/", changefreq: "monthly", priority: "0.7" },
  { path: "/travel-notes/", changefreq: "monthly", priority: "0.6" },
  { path: "/masterclasses/", changefreq: "monthly", priority: "0.6" },
  { path: "/clinical-cases/", changefreq: "weekly", priority: "0.7" },
  { path: "/blog/", changefreq: "weekly", priority: "0.8" },
  { path: "/research/", changefreq: "weekly", priority: "0.8" },
  { path: "/qa/", changefreq: "weekly", priority: "0.7" },
  { path: "/results/", changefreq: "monthly", priority: "0.7" },
  { path: "/self-check/", changefreq: "weekly", priority: "0.8" },
  { path: "/privacy-policy/", changefreq: "yearly", priority: "0.3" },
  { path: "/consent/", changefreq: "yearly", priority: "0.3" },
];

async function fetchDynamicEntries(): Promise<SitemapEntry[]> {
  const entries: SitemapEntry[] = [];
  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

    const { data: diseases } = await supabase
      .from("disease_articles")
      .select("slug, updated_at")
      .eq("is_published", true);
    if (diseases) {
      for (const d of diseases) {
        if (d.slug) {
          entries.push({
            path: `/for-parents/${d.slug}/`,
            lastmod: d.updated_at?.slice(0, 10),
            changefreq: "monthly",
            priority: "0.6",
          });
        }
      }
    }

    const { data: handouts } = await supabase
      .from("parents_materials")
      .select("slug, updated_at")
      .eq("kind", "handout")
      .eq("is_published", true);
    if (handouts) {
      for (const h of handouts as Array<{ slug: string | null; updated_at: string | null }>) {
        if (h.slug) {
          entries.push({
            path: `/for-parents/materials/${h.slug}/`,
            lastmod: h.updated_at?.slice(0, 10),
            changefreq: "monthly",
            priority: "0.7",
          });
        }
      }
    }


    // Литературные обзоры для врачей — /for-doctors/research/{slug}/
    const { data: researchReviews } = await supabase
      .from("research_reviews")
      .select("slug, updated_at")
      .eq("status", "published");
    if (researchReviews) {
      for (const rr of researchReviews as Array<{ slug: string | null; updated_at: string | null }>) {
        if (rr.slug) {
          entries.push({
            path: `/for-doctors/research/${rr.slug}/`,
            lastmod: rr.updated_at?.slice(0, 10),
            changefreq: "monthly",
            priority: "0.7",
          });
        }
      }
    }

    try {
      const { allChecklists } = await import("../src/data/checklists/index");
      for (const c of allChecklists) {
        entries.push({
          path: `/self-check/${c.slug}/`,
          changefreq: "monthly",
          priority: "0.6",
        });
      }
    } catch {
      // ignore if module unavailable
    }
  } catch (err) {
    console.warn("sitemap: failed to fetch dynamic entries:", err);
  }
  return entries;
}

function ruUrl(p: string) {
  return `${BASE_URL}${p}`;
}
function enUrl(p: string) {
  return p === "/" ? `${BASE_URL}/en/` : `${BASE_URL}/en${p}`;
}

const blocks_count = (all: SitemapEntry[]) =>
  all.length + all.filter((e) => hasEnglishTranslation(e.path)).length;

const TODAY = new Date().toISOString().split("T")[0];

function urlBlock(loc: string, e: SitemapEntry, alts: { ru: string; en: string | null }) {
  return [
    `  <url>`,
    `    <loc>${loc}</loc>`,
    `    <lastmod>${e.lastmod || TODAY}</lastmod>`,
    e.changefreq ? `    <changefreq>${e.changefreq}</changefreq>` : null,
    e.priority ? `    <priority>${e.priority}</priority>` : null,
    `    <xhtml:link rel="alternate" hreflang="ru" href="${alts.ru}"/>`,
    alts.en ? `    <xhtml:link rel="alternate" hreflang="en" href="${alts.en}"/>` : null,
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${alts.ru}"/>`,
    `  </url>`,
  ]
    .filter(Boolean)
    .join("\n");
}

function generateSitemap(entries: SitemapEntry[]) {
  const blocks: string[] = [];
  for (const e of entries) {
    // EN-версия входит в sitemap и hreflang только при наличии перевода.
    const translated = hasEnglishTranslation(e.path);
    const alts = { ru: ruUrl(e.path), en: translated ? enUrl(e.path) : null };
    blocks.push(urlBlock(alts.ru, e, alts));
    if (alts.en) blocks.push(urlBlock(alts.en, e, alts));
  }
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">`,
    ...blocks,
    `</urlset>`,
  ].join("\n");
}


/** Отдельный video-sitemap.xml с расширением Google Video для опубликованных видео. */
async function writeVideoSitemap() {
  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
    const { data } = await supabase
      .from("videos")
      .select("slug, title, summary_short, poster_url, video_url, duration_sec, published_at, updated_at")
      .eq("is_published", true)
      .eq("access_level", "public");
    const rows = (data ?? []) as Array<Record<string, any>>;
    const esc = (v: string) =>
      v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const blocks = rows
      .filter((v) => v.slug)
      .map((v) => {
        const loc = `${BASE_URL}/video/${v.slug}/`;
        const lines = [
          `  <url>`,
          `    <loc>${loc}</loc>`,
          v.updated_at ? `    <lastmod>${String(v.updated_at).slice(0, 10)}</lastmod>` : null,
          `    <changefreq>monthly</changefreq>`,
          `    <video:video>`,
          v.poster_url ? `      <video:thumbnail_loc>${esc(v.poster_url)}</video:thumbnail_loc>` : null,
          `      <video:title>${esc(v.title || "")}</video:title>`,
          `      <video:description>${esc(v.summary_short || v.title || "")}</video:description>`,
          v.video_url ? `      <video:content_loc>${esc(v.video_url)}</video:content_loc>` : null,
          `      <video:player_loc>${loc}</video:player_loc>`,
          v.duration_sec ? `      <video:duration>${v.duration_sec}</video:duration>` : null,
          v.published_at ? `      <video:publication_date>${String(v.published_at).slice(0, 10)}</video:publication_date>` : null,
          `      <video:family_friendly>yes</video:family_friendly>`,
          `      <video:live>no</video:live>`,
          `    </video:video>`,
          `  </url>`,
        ];
        return lines.filter(Boolean).join("\n");
      });
    const xml = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">`,
      ...blocks,
      `</urlset>`,
    ].join("\n");
    writeFileSync(resolve("public/video-sitemap.xml"), xml);
    if (existsSync(resolve("dist"))) writeFileSync(resolve("dist/video-sitemap.xml"), xml);
    console.log(`video-sitemap.xml written (${blocks.length} videos)`);
  } catch (err) {
    console.warn("video-sitemap: failed:", err);
  }
}

(async () => {
  const dynamic = await fetchDynamicEntries();
  await writeVideoSitemap();
  const all = [...staticEntries, ...dynamic];
  const xml = generateSitemap(all);

  // Always write to public/ (source of truth, served by dev server).
  writeFileSync(resolve("public/sitemap.xml"), xml);

  // If dist/ exists (post-build), also write the final artifact.
  const distDir = resolve("dist");
  if (existsSync(distDir)) {
    if (!existsSync(distDir)) mkdirSync(distDir, { recursive: true });
    writeFileSync(resolve("dist/sitemap.xml"), xml);
    console.log(`sitemap.xml written to public/ and dist/ (${blocks_count(all)} URLs)`);
  } else {
    console.log(`sitemap.xml written to public/ (${blocks_count(all)} URLs)`);
  }
})();
