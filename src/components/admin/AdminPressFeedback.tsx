import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

/**
 * Мгновенная визуальная реакция на нажатия в разделах /admin:
 * нажатый элемент сразу полупрозрачный (курсор «ожидание»), вверху бежит полоска.
 * Снимается при смене маршрута, изменении содержимого страницы или через 8 с.
 * Только визуально: не блокирует клики и не меняет логику кнопок.
 */
const SELECTOR = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"]';
const MAX_MS = 8000;
const MIN_MS = 250;

export default function AdminPressFeedback() {
  const { pathname } = useLocation();
  const isAdmin = pathname.startsWith("/admin");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    let el: HTMLElement | null = null;
    let timer: number | undefined;
    let observer: MutationObserver | null = null;
    let startedAt = 0;

    const clear = () => {
      if (el) el.removeAttribute("data-press-busy");
      el = null;
      observer?.disconnect();
      observer = null;
      window.clearTimeout(timer);
      setBusy(false);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button > 0) return;
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(SELECTOR);
      if (!target || target.closest("[data-no-press-feedback]")) return;
      if ((target as HTMLButtonElement).disabled || target.getAttribute("aria-disabled") === "true") return;
      clear();
      el = target;
      startedAt = performance.now();
      target.setAttribute("data-press-busy", "");
      setBusy(true);
      timer = window.setTimeout(clear, MAX_MS);
      // Ждём изменения содержимого страницы (пришёл ответ / открылось окно), не считая сам индикатор.
      requestAnimationFrame(() => {
        if (!el) return;
        observer = new MutationObserver((records) => {
          const relevant = records.some((r) => {
            const n = r.target as HTMLElement;
            return !(n === el && r.type === "attributes") && !n.closest?.("[data-press-bar]");
          });
          if (!relevant) return;
          const wait = Math.max(0, MIN_MS - (performance.now() - startedAt));
          window.setTimeout(clear, wait);
          observer?.disconnect();
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      });
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      clear();
    };
  }, [isAdmin]);

  // Смена маршрута — снимаем индикатор.
  useEffect(() => {
    document.querySelectorAll("[data-press-busy]").forEach((n) => n.removeAttribute("data-press-busy"));
    setBusy(false);
  }, [pathname]);

  if (!isAdmin) return null;
  return (
    <>
      <style>{`
        [data-press-busy]{opacity:.6!important;cursor:progress!important;transition:opacity 60ms}
        @keyframes press-bar{0%{transform:translateX(-100%)}100%{transform:translateX(400%)}}
      `}</style>
      {busy && (
        <div data-press-bar className="fixed top-0 left-0 right-0 z-[61] h-0.5 overflow-hidden pointer-events-none">
          <div className="h-full w-1/3 bg-primary animate-[press-bar_1.2s_ease-in-out_infinite]" />
        </div>
      )}
    </>
  );
}
