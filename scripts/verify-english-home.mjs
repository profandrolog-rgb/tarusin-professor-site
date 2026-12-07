import { JSDOM } from "jsdom";

const CYRILLIC = /\p{Script=Cyrillic}/u;

/** Inspect the crawler's HTML without executing scripts or fetching resources. */
export function verifyEnglishHome(html) {
  const dom = new JSDOM(html);
  try {
    const doc = dom.window.document;
    const problems = [];
    for (const [name, value] of [
      ["title", doc.querySelector("title")?.textContent],
      ["description", doc.querySelector('meta[name="description"]')?.getAttribute("content")],
      ...["og:title", "og:description", "twitter:title", "twitter:description"].map(name => [
        name, doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute("content"),
      ]),
    ]) {
      if (!value?.trim()) problems.push(`/en/: missing ${name}`);
      else if (CYRILLIC.test(value)) problems.push(`/en/: Cyrillic in ${name}`);
    }
    // Original patient testimonials are not subject to translation checks.
    doc.querySelectorAll('#reviews, script, style, noscript, template, [hidden], [aria-hidden="true"]').forEach(el => el.remove());
    const walker = doc.createTreeWalker(doc.body, dom.window.NodeFilter.SHOW_TEXT);
    const text = [];
    while (walker.nextNode()) text.push(walker.currentNode.textContent);
    const words = text.join(" ").match(/\p{L}+/gu) || [];
    const cyrillicWords = words.filter(word => CYRILLIC.test(word)).length;
    const ratio = words.length ? cyrillicWords / words.length : 1;
    if (!words.length) problems.push("/en/: empty visible text");
    if (ratio >= 0.05) problems.push(`/en/: Cyrillic words ${(ratio * 100).toFixed(2)}% (must be <5%)`);
    return { problems, words: words.length, cyrillicWords, ratio };
  } finally {
    dom.window.close();
  }
}