// Надёжное открытие печати рецепта из УЖЕ отрисованного (в т.ч. отредактированного)
// DOM. Сначала новое окно; если браузер его заблокировал — скрытый iframe в
// текущей странице. При невозможности печати бросает понятную ошибку, чтобы
// вызывающий код показал её врачу, а не молча ничего не делал.

export type PrintChannel = "window" | "iframe";

export function buildPrintDocument(title: string, bodyHtml: string, css: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>${css}</style></head><body>${bodyHtml}</body></html>`;
}

export function printHtml(
  title: string,
  bodyHtml: string,
  css: string,
  deps: { open?: typeof window.open; doc?: Document } = {},
): PrintChannel {
  const html = buildPrintDocument(title, bodyHtml, css);
  const open = deps.open ?? window.open.bind(window);
  const doc = deps.doc ?? document;

  let w: Window | null = null;
  try {
    w = open("", "_blank");
  } catch {
    w = null;
  }
  if (w) {
    try {
      w.document.open();
      w.document.write(html);
      w.document.close();
      w.focus();
      w.print();
      return "window";
    } catch {
      try { w.close(); } catch { /* окно уже закрыто */ }
    }
  }

  // Окно заблокировано — печать через скрытый iframe текущей страницы.
  const frame = doc.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("data-testid", "rx-print-frame");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  doc.body.appendChild(frame);
  const fw = frame.contentWindow;
  const fd = frame.contentDocument ?? fw?.document;
  if (!fw || !fd) {
    frame.remove();
    throw new Error("Браузер не дал открыть печать. Разрешите всплывающие окна для tarusin.pro и нажмите «Печать» ещё раз.");
  }
  fd.open();
  fd.write(html);
  fd.close();
  const cleanup = () => setTimeout(() => frame.remove(), 1000);
  fw.addEventListener?.("afterprint", cleanup, { once: true });
  fw.focus();
  fw.print();
  // На случай, если afterprint не придёт — убрать iframe через минуту.
  setTimeout(() => frame.isConnected && frame.remove(), 60000);
  return "iframe";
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
