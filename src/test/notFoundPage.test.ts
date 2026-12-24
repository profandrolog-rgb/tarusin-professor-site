import { describe, expect, it } from "vitest";
// @ts-ignore JavaScript postbuild script without type declarations
import { buildNotFoundHtml, NOT_FOUND_TITLE } from "../../scripts/write-not-found-page.mjs";

const index = `<!doctype html><html lang="ru"><head>
<title>Проф. Тарусин Д.И. — главная</title>
<meta name="description" content="Главная">
<link rel="canonical" href="https://tarusin.pro/">
<link rel="alternate" hreflang="en" href="https://tarusin.pro/en/">
<meta property="og:title" content="Главная">
<script type="application/ld+json">{"@type":"Physician"}</script>
<script>window.__TARUSIN_ANALYTICS_CLOSED__=false</script>
<script type="module" src="/assets/app-x.js"></script>
</head><body><div id="root"><h1>Тарусин Дмитрий Игоревич</h1></div></body></html>`;

describe("404.html", () => {
  const html = buildNotFoundHtml(index);

  it("не повторяет главную для поисковиков", () => {
    expect(html).not.toContain("canonical");
    expect(html).not.toContain("hreflang");
    expect(html).not.toContain("og:title");
    expect(html).not.toContain("application/ld+json");
    expect(html).not.toContain("Тарусин Дмитрий Игоревич");
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain(`<title>${NOT_FOUND_TITLE}</title>`);
    expect(html).toContain("Страница не найдена");
  });

  it("сохраняет запуск приложения и счётчиков", () => {
    expect(html).toContain('src="/assets/app-x.js"');
    expect(html).toContain("__TARUSIN_ANALYTICS_CLOSED__");
    expect(html).toContain('id="root"');
  });

  it("требует #root", () => {
    expect(() => buildNotFoundHtml("<html><head></head><body></body></html>")).toThrow();
  });
});
