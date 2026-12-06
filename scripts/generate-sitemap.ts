// Runs after `vite-react-ssg build` (postbuild hook); writes dist/sitemap.xml.
// Also writes public/sitemap.xml so the dev server serves a fresh copy.
import { writeFileSync, mkdirSync, existsSync } from "fs";
import { resolve } from "path";
import { createClient } from "@supabase/supabase-js";
import { hasEnglishTranslation } from "../src/lib/englishSeo";
import { cloudMetadata, cloudPlayer, generateVideoSitemap, type SitemapVideo } from "./video-sitemap";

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
  { path: "/urolog-androlog-moskva/", changefreq: "monthly", priority: "0.9" },
  { path: "/detskiy-urolog-androlog-moskva/", changefreq: "monthly", priority: "0.9" },
  { path: "/detskiy-khirurg-moskva/", changefreq: "monthly", priority: "0.9" },
  { path: "/uzi-moshonki-moskva/", changefreq: "monthly", priority: "0.9" },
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


/** Query only anonymous/public data; fail visibly rather than publish an empty file on DB errors. */
async function writeVideoSitemap(sitemap: string) {
  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
  const [videos, cases, articles] = await Promise.all([
    supabase.from("videos").select("slug, title, summary_short, summary_plain, poster_url, video_url, duration_sec, published_at").eq("is_published", true).eq("access_level", "public"),
    supabase.from("video_cases").select("title, description, video_path, thumbnail_path, created_at, category").eq("is_published", true),
    supabase.from("disease_articles").select("slug, title, description, video_path, thumbnail_path, created_at").eq("is_published", true).not("video_path", "is", null).neq("video_path", ""),
  ]);
  for (const [name, result] of [["videos", videos], ["video_cases", cases], ["disease_articles", articles]] as const) {
    if (result.error) throw new Error(`video-sitemap: ${name}: ${result.error.message}`);
  }
  // Same visible case categories as the public page; legacy categories are not rendered there.
  const visibleCategories = new Set(["hydrocele", "cryptorchidism", "hypospadias", "varicocele", "phimosis", "hernia", "spermatocele", "spermatic_cord_cyst", "short_frenulum", "hydatids", "penile_curvature", "nevi", "papillomas", "scars", "meatostenosis", "testicular_torsion", "preputial_synechiae", "paraphimosis", "buried_penis", "lymphocele", "scrotal_atheroma", "micro_tese", "orchiectomy", "rarities", "other"]);
  const candidates: SitemapVideo[] = [
    ...(videos.data ?? []).map(v => ({ source: `videos:${v.slug}`, page: `/video/${v.slug}/`, title: v.title, description: v.summary_plain || v.summary_short, thumbnail: v.poster_url, media: v.video_url, duration: v.duration_sec, publicationDate: v.published_at, published: true, public: true })),
    ...(cases.data ?? []).map(v => ({ source: `video_cases:${v.title}`, page: "/video-cases/", title: v.title, description: v.description, thumbnail: v.thumbnail_path, media: v.video_path, publicationDate: v.created_at, published: true, public: visibleCategories.has(v.category) })),
    ...(articles.data ?? []).map(v => ({ source: `disease_articles:${v.slug}`, page: `/for-parents/${v.slug}/`, title: v.title, description: v.description, thumbnail: v.thumbnail_path?.startsWith("https://") ? v.thumbnail_path : v.thumbnail_path ? `${SUPABASE_URL}/storage/v1/object/public/disease-media/${v.thumbnail_path}` : null, media: v.video_path, publicationDate: v.created_at, published: true, public: true })),
  ];
  const urls = new Set([...sitemap.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1]));
  const metadata = new Map<string, Promise<Awaited<ReturnType<typeof cloudMetadata>>>>();
  for (const video of candidates) {
    const player = cloudPlayer(video.media);
    if (!player || !video.public || !urls.has(`${BASE_URL}${video.page}`)) continue;
    try {
      let pending = metadata.get(player);
      if (!pending) { pending = cloudMetadata(player); metadata.set(player, pending); }
      const info = await pending;
      video.thumbnail = info.thumbnail;
      video.duration = video.duration ?? info.duration;
      video.media = player;
    } catch {
      video.thumbnail = null;
      console.warn(`video-sitemap: Cloud Video preview unavailable for ${video.source}`);
    }
  }
  const result = generateVideoSitemap(candidates, urls);
  writeFileSync(resolve("public/video-sitemap.xml"), result.xml);
  if (existsSync(resolve("dist"))) writeFileSync(resolve("dist/video-sitemap.xml"), result.xml);
  console.log(`video-sitemap.xml: ${result.included.length} videos; skipped ${result.skipped.length}`);
  for (const item of result.included) console.log(`  included: ${item.source} — ${item.page}`);
  for (const item of result.skipped) console.log(`  skipped: ${item.source} — ${item.reason}`);
  console.log("video-sitemap: /videos/ uses authentication and signed Storage URLs; never exported. Empty videos table means rubric/detail pages have no candidates.");
}

(async () => {
  const dynamic = await fetchDynamicEntries();
  const all = [...staticEntries, ...dynamic];
  const xml = generateSitemap(all);
  await writeVideoSitemap(xml);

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
