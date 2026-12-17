// Печать рецепта из УЖЕ отрисованного (в т.ч. отредактированного) DOM через скрытый
// iframe текущей страницы (printHtmlDocument): без всплывающего окна, которое браузеры
// блокируют (about:blank#blocked). При сбое промис отклоняется — вызывающий код
// показывает ошибку врачу, а не молча ничего не делает.
import { printHtmlDocument } from "@/lib/printHtml";

export function buildPrintDocument(title: string, bodyHtml: string, css: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>${css}</style></head><body>${bodyHtml}</body></html>`;
}

export function printHtml(
  title: string,
  bodyHtml: string,
  css: string,
  deps: { print?: (html: string) => Promise<void> } = {},
): Promise<void> {
  return (deps.print ?? printHtmlDocument)(buildPrintDocument(title, bodyHtml, css));
}

/** Печать нескольких бланков: каждый — на своём листе А4, в правом верхнем углу. */
export const RX_SHEETS_CSS =
  "@page{size:A4 portrait;margin:0}body{margin:0;padding:0}*{box-sizing:border-box}" +
  ".rx-sheet{display:flex;justify-content:flex-end;break-after:page;page-break-after:always}" +
  ".rx-sheet:last-child{break-after:auto;page-break-after:auto}";

/** HTML всех бланков из контейнера листания — в том виде, как их отредактировал врач. */
export function collectRxBlanksHtml(container: ParentNode | null): string[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll("[data-rx-blank]")).map((el) => el.innerHTML);
}

/** В печать идут только отмеченные галочкой бланки, в исходном порядке. */
export function buildRxSheetsHtml(blanksHtml: string[], checked: boolean[]): string {
  return blanksHtml
    .filter((_, i) => checked[i] !== false)
    .map((html) => `<div class="rx-sheet">${html}</div>`)
    .join("");
}

/**
 * Открыть вкладку выписки рецептов. В отличие от window.open(…, "noopener"),
 * который всегда возвращает null, здесь видно, заблокировал ли браузер окно.
 * Текущая вкладка (с возможным черновиком протокола) не уходит со страницы.
 */
export function openRxTab(url: string, open: typeof window.open = window.open.bind(window)): boolean {
  let w: Window | null = null;
  try {
    w = open(url, "_blank");
  } catch {
    w = null;
  }
  if (!w) return false;
  try { w.opener = null; } catch { /* недоступно — не критично */ }
  return true;
}
