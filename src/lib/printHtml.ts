/**
 * Печать готового HTML-документа через скрытый iframe на текущей странице.
 *
 * Почему не window.open(""): браузеры (в т.ч. Яндекс.Браузер, блокировщики рекламы)
 * блокируют такие окна — пользователь видит about:blank#blocked или пустой лист.
 * iframe живёт внутри страницы, поэтому блокировщик всплывающих окон его не трогает.
 */
export async function printHtmlDocument(html: string, opts: { baseHref?: string } = {}): Promise<void> {
  // Кнопка, с которой запущена печать: после печати фокус возвращается на неё, иначе он остаётся
  // в iframe и клавиши (Esc для закрытия диалога) до страницы не доходят.
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const restoreFocus = () => {
    try {
      window.focus();
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    } catch { /* фокус — удобство, печати не мешает */ }
  };
  document.getElementById("tp-print-frame")?.remove();
  const frame = document.createElement("iframe");
  frame.id = "tp-print-frame";
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  document.body.appendChild(frame);
  const w = frame.contentWindow;
  const d = frame.contentDocument;
  if (!w || !d) {
    frame.remove();
    throw new Error("Не удалось подготовить печать");
  }
  const base = opts.baseHref ?? `${window.location.origin}/`;
  const withBase = /<head[^>]*>/i.test(html)
    ? html.replace(/<head([^>]*)>/i, `<head$1><base href="${base}">`)
    : `<base href="${base}">${html}`;
  d.open();
  d.write(withBase);
  d.close();
  try {
    const imgs = Array.from(d.images || []);
    await Promise.all(
      imgs.map((img) =>
        img.complete && img.naturalWidth > 0
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              img.addEventListener("load", () => resolve(), { once: true });
              img.addEventListener("error", () => resolve(), { once: true });
              setTimeout(resolve, 5000);
            }),
      ),
    );
    const fonts = (d as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
    if (fonts?.ready) {
      try { await fonts.ready; } catch { /* ignore */ }
    }
    await new Promise((r) => setTimeout(r, 100));
    w.addEventListener("afterprint", restoreFocus, { once: true });
    w.focus();
    w.print();
  } finally {
    restoreFocus();
    // Диалог печати в Chromium не блокирует выполнение — убираем iframe с запасом.
    setTimeout(() => frame.remove(), 60000);
  }
}
