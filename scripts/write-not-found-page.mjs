// Postbuild: dist/404.html — оболочка приложения для несуществующих адресов.
// Яндекс-шлюз отдаёт её с кодом 404 вместо главной с кодом 200 (мягкая 404).
// Поисковик без JavaScript видит «Страница не найдена» и noindex, без
// canonical и разметки главной. В браузере main.tsx очищает #root и рисует
// маршрут сам: настоящая страница, ещё не попавшая в сборку, откроется,
// а неизвестный адрес покажет NotFound.
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

export const NOT_FOUND_TITLE = "404 — страница не найдена | проф. Тарусин Д.И.";

const HOME_ONLY_HEAD = [
  'link[rel="canonical"]',
  'link[rel="alternate"]',
  'meta[name="description"]',
  'meta[name="robots"]',
  'meta[property^="og:"]',
  'meta[name^="twitter:"]',
  'script[type="application/ld+json"]',
];

export function buildNotFoundHtml(indexHtml) {
  const dom = new JSDOM(indexHtml);
  const doc = dom.window.document;
  for (const selector of HOME_ONLY_HEAD) doc.querySelectorAll(selector).forEach((el) => el.remove());

  let title = doc.querySelector("title");
  if (!title) {
    title = doc.createElement("title");
    doc.head.appendChild(title);
  }
  title.textContent = NOT_FOUND_TITLE;

  const robots = doc.createElement("meta");
  robots.setAttribute("name", "robots");
  robots.setAttribute("content", "noindex");
  doc.head.appendChild(robots);

  const root = doc.getElementById("root");
  if (!root) throw new Error("404.html: в index.html нет #root");
  root.innerHTML =
    '<main style="min-height:100vh;display:flex;align-items:center;justify-content:center;text-align:center;font-family:system-ui,sans-serif">' +
    '<div><h1 style="font-size:2.5rem;margin:0 0 1rem">404</h1>' +
    '<p style="margin:0 0 1rem">Страница не найдена</p>' +
    '<p style="margin:0"><a href="/">На главную</a> · <a href="/for-parents/">Родителям</a> · <a href="/contacts/">Контакты</a></p>' +
    "</div></main>";

  return dom.serialize();
}

export async function writeNotFoundPage(distDir) {
  const html = await readFile(join(distDir, "index.html"), "utf8");
  await writeFile(join(distDir, "404.html"), buildNotFoundHtml(html));
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const dist = resolve(process.argv[2] || "dist");
  await writeNotFoundPage(dist);
  console.log("404.html: записана оболочка для несуществующих адресов");
}
