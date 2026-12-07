import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-ignore JavaScript postbuild script without type declarations
import { verifySitemapPrerender, canonicalOf } from "../../scripts/verify-sitemap-prerender.mjs";

let dir = "";
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

const page = (canonical: string) => `<html><head><link rel="canonical" href="${canonical}"></head><body></body></html>`;

async function dist(urls: string[], files: Record<string, string>) {
  dir = await mkdtemp(join(tmpdir(), "sitemap-"));
  await writeFile(join(dir, "sitemap.xml"), `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`);
  await writeFile(join(dir, "video-sitemap.xml"), '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"/>');
  for (const [path, html] of Object.entries(files)) {
    await mkdir(join(dir, path), { recursive: true });
    await writeFile(join(dir, path, "index.html"), html);
  }
  return dir;
}

describe("verifySitemapPrerender", () => {
  it("passes when every sitemap URL has its own HTML with matching canonical", async () => {
    const d = await dist(["https://tarusin.pro/", "https://tarusin.pro/blog/"], {
      "": page("https://tarusin.pro/"),
      blog: page("https://tarusin.pro/blog/"),
    });
    expect(await verifySitemapPrerender(d)).toEqual({ total: 2, problems: [] });
  });

  it("reports a missing HTML file", async () => {
    const d = await dist(["https://tarusin.pro/", "https://tarusin.pro/self-check/ams/"], { "": page("https://tarusin.pro/") });
    const r = await verifySitemapPrerender(d);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain("/self-check/ams/");
  });

  it("reports HTML that is a copy of the home page (canonical mismatch)", async () => {
    const d = await dist(["https://tarusin.pro/en/team/"], { "en/team": page("https://tarusin.pro/") });
    const r = await verifySitemapPrerender(d);
    expect(r.problems).toEqual(["https://tarusin.pro/en/team/ — canonical https://tarusin.pro/"]);
  });

  it("reads canonical regardless of attribute order", () => {
    expect(canonicalOf('<link href="https://x/" rel="canonical">')).toBe("https://x/");
    expect(canonicalOf('<link rel="alternate" href="https://y/">')).toBeNull();
  });

  it("runs the English language guard on the sitemap's /en/ home", async () => {
    const d = await dist(["https://tarusin.pro/en/"], {
      en: page("https://tarusin.pro/en/").replace("<head>", '<head><title>Русская главная</title><meta name="description" content="Приём в Москве">'),
    });
    const r = await verifySitemapPrerender(d);
    expect(r.problems).toContain("/en/: Cyrillic in title");
    expect(r.problems).toContain("/en/: Cyrillic in description");
  });
});
