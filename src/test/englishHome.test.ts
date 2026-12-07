import { describe, expect, it } from "vitest";
import { localizePublicLink } from "@/lib/englishSeo";
// @ts-ignore JavaScript postbuild script without declarations
import { verifyEnglishHome } from "../../scripts/verify-english-home.mjs";

const englishHtml = (body: string, title = "Professor Tarusin", description = "Urology consultations in Moscow") => `
  <html lang="en"><head><title>${title}</title>
  <meta name="description" content="${description}">
  <meta property="og:title" content="${title}"><meta property="og:description" content="${description}">
  <meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${description}">
  </head><body>${body}</body></html>`;

describe("English homepage public destinations", () => {
  it.each(["for-doctors", "media", "reviews", "contacts", "publications", "methodologies", "masterclasses"])(
    "uses the existing English %s page", path => {
      expect(localizePublicLink(`/${path}`, "en")).toBe(`/en/${path}/`);
    },
  );
  it("keeps untranslated pages in Russian", () => {
    expect(localizePublicLink("/for-parents/varikotsele/", "en")).toBe("/for-parents/varikotsele/");
    expect(localizePublicLink("/results", "en")).toBe("/results");
    expect(localizePublicLink("/team", "en")).toBe("/team");
  });
  it("preserves Russian destinations", () => {
    expect(localizePublicLink("/contacts", "ru")).toBe("/contacts");
    expect(localizePublicLink("/#about", "ru")).toBe("/#about");
  });
  it("keeps homepage anchors and query strings on the English home", () => {
    expect(localizePublicLink("/#about", "en")).toBe("/en/#about");
    expect(localizePublicLink("/?smart=restore#smart-search", "en")).toBe("/en/?smart=restore#smart-search");
    expect(localizePublicLink("/en/contacts/?source=home#form", "en")).toBe("/en/contacts/?source=home#form");
  });
  it("does not rewrite external or contact links", () => {
    for (const href of ["https://example.org/contacts", "//example.org/", "tel:+74953030000", "#contact"]) {
      expect(localizePublicLink(href, "en")).toBe(href);
    }
  });
});

describe("English prerender language guard", () => {
  it("excludes original reviews and non-visible script text", () => {
    const r = verifyEnglishHome(englishHtml('<main>Book a consultation</main><section id="reviews">Подлинный отзыв пациента</section><script>Русские данные</script><div hidden>Скрытый текст</div>'));
    expect(r.problems).toEqual([]);
    expect(r.cyrillicWords).toBe(0);
    expect(r.words).toBe(3);
  });
  it("rejects Cyrillic title and description even with English body text", () => {
    const r = verifyEnglishHome(englishHtml("English consultation information", "Профессор Тарусин", "Приём в Москве"));
    expect(r.problems).toContain("/en/: Cyrillic in title");
    expect(r.problems).toContain("/en/: Cyrillic in description");
    expect(r.problems).toContain("/en/: Cyrillic in og:title");
    expect(r.problems).toContain("/en/: Cyrillic in twitter:description");
  });
  it("rejects exactly 5% Cyrillic words outside reviews", () => {
    const r = verifyEnglishHome(englishHtml(`${"English ".repeat(19)}Навигация`));
    expect(r.ratio).toBe(0.05);
    expect(r.problems).toContain("/en/: Cyrillic words 5.00% (must be <5%)");
  });
  it("accepts less than 5% Cyrillic words", () => {
    const r = verifyEnglishHome(englishHtml(`${"English ".repeat(20)}Яндекс`));
    expect(r.ratio).toBeLessThan(0.05);
    expect(r.problems).toEqual([]);
  });
  it("rejects empty pages and missing metadata", () => {
    const r = verifyEnglishHome("<html><body></body></html>");
    expect(r.problems).toContain("/en/: missing title");
    expect(r.problems).toContain("/en/: missing description");
    expect(r.problems).toContain("/en/: empty visible text");
  });
});