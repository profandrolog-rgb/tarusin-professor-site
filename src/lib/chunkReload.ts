/**
 * Автовосстановление после деплоя.
 *
 * После публикации имена чанков меняются, а открытая вкладка держит старый
 * index.html и просит `/assets/DiseaseDetailPage-<oldhash>.js` — файла больше
 * нет, lazy-import падает с "Failed to fetch dynamically imported module"
 * и получается белый экран. Лечение — один принудительный reload,
 * чтобы браузер забрал свежий манифест.
 */
const FLAG = "chunk-reload-at";
const COOLDOWN_MS = 30_000;

const isChunkLoadError = (value: unknown): boolean => {
  const msg =
    typeof value === "string"
      ? value
      : value && typeof (value as any).message === "string"
        ? (value as any).message
        : "";
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError/i.test(
    msg,
  );
};

/** Рабочие разделы врача: тут может быть несохранённый черновик протокола. */
export function isClinicalPath(pathname: string): boolean {
  return /^\/(admin|cabinet)(\/|$)/.test(pathname);
}

/** Вместо принудительной перезагрузки — плашка, перезагрузка только по кнопке. */
function showReloadBanner() {
  if (document.querySelector("[data-chunk-reload-banner]")) return;
  const el = document.createElement("div");
  el.setAttribute("data-chunk-reload-banner", "");
  el.setAttribute("role", "alert");
  el.style.cssText =
    "position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:2147483646;max-width:92vw;" +
    "padding:10px 14px;border-radius:8px;background:#b91c1c;color:#fff;font:14px/1.35 system-ui,sans-serif;" +
    "box-shadow:0 4px 16px rgba(0,0,0,.25);display:flex;gap:10px;align-items:center";
  const text = document.createElement("span");
  text.textContent = "Раздел не загрузился (сайт обновился или оборвалась связь). Сохраните данные, затем обновите страницу.";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "Обновить";
  btn.style.cssText = "background:#fff;color:#b91c1c;border:0;border-radius:6px;padding:4px 10px;font-weight:600;cursor:pointer";
  btn.onclick = () => window.location.reload();
  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label", "Закрыть");
  close.textContent = "×";
  close.style.cssText = "background:transparent;color:#fff;border:0;font-size:18px;cursor:pointer";
  close.onclick = () => el.remove();
  el.append(text, btn, close);
  document.body?.appendChild(el);
}

function reloadOnce() {
  if (isClinicalPath(window.location.pathname)) {
    showReloadBanner();
    return;
  }
  try {
    const last = Number(sessionStorage.getItem(FLAG) || 0);
    if (Date.now() - last < COOLDOWN_MS) return; // не зацикливаемся
    sessionStorage.setItem(FLAG, String(Date.now()));
  } catch {
    /* приватный режим — просто перезагружаемся */
  }
  window.location.reload();
}

export function installChunkReload() {
  if (typeof window === "undefined") return;

  window.addEventListener("unhandledrejection", (e) => {
    if (isChunkLoadError(e.reason)) reloadOnce();
  });

  window.addEventListener("error", (e) => {
    if (isChunkLoadError(e.error) || isChunkLoadError(e.message)) reloadOnce();
  });
}
