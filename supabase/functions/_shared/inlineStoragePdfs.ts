// PDF из собственного хранилища вкладываем в запрос к модели целиком.
// Провайдер сам скачивает файлы по ссылке только до 5 МБ и отклоняет запрос
// целиком, поэтому один большой скан в истории чата ломал все модели сразу.

/** Суммарный объём PDF одного запроса (в консилиуме тело уходит шести моделям сразу). */
export const MAX_INLINE_PDF_BYTES = 12 * 1024 * 1024;

export class PdfInlineError extends Error {}

/** Путь подписанной ссылки хранилища; чужие адреса не трогаем и не скачиваем. */
export function signedStoragePath(url: unknown): string | null {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return null;
  try {
    const u = new URL(url);
    if (!u.pathname.startsWith("/storage/v1/object/sign/")) return null;
    if (!u.searchParams.get("token")) return null;
    return u.pathname + u.search;
  } catch {
    return null;
  }
}

function toBase64(bytes: Uint8Array): string {
  const CHUNK = 3 * 0x8000; // кратно 3 — куски склеиваются без «=» в середине
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out.push(btoa(String.fromCharCode(...bytes.subarray(i, i + CHUNK))));
  }
  return out.join("");
}

const mb = (n: number) => (n / 1024 / 1024).toFixed(1).replace(".", ",");

export async function inlineStoragePdfs(
  messages: unknown[],
  storageOrigin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ messages: unknown[]; inlined: number; bytes: number }> {
  const origin = storageOrigin.replace(/\/+$/, "");
  const cache = new Map<string, string>();
  let bytes = 0;
  let inlined = 0;

  const load = async (path: string, name: string): Promise<string> => {
    const cached = cache.get(path);
    if (cached) return cached;
    const resp = await fetchImpl(origin + path);
    if (!resp.ok) {
      await resp.body?.cancel().catch(() => null);
      throw new PdfInlineError(
        `Файл «${name}» не удалось прочитать из хранилища (HTTP ${resp.status}). Прикрепите его заново.`,
      );
    }
    const data = new Uint8Array(await resp.arrayBuffer());
    bytes += data.length;
    if (bytes > MAX_INLINE_PDF_BYTES) {
      throw new PdfInlineError(
        `PDF-вложения этого чата занимают больше ${mb(MAX_INLINE_PDF_BYTES)} МБ (последний — «${name}»). ` +
          "Начните новый чат или приложите файл меньшего размера.",
      );
    }
    const dataUrl = `data:application/pdf;base64,${toBase64(data)}`;
    cache.set(path, dataUrl);
    return dataUrl;
  };

  const out: unknown[] = [];
  for (const msg of messages) {
    const content = (msg as { content?: unknown })?.content;
    if (!Array.isArray(content)) { out.push(msg); continue; }
    const parts: unknown[] = [];
    let changed = false;
    for (const part of content) {
      const file = (part as { type?: string; file?: Record<string, unknown> })?.file;
      const path = (part as { type?: string })?.type === "file"
        ? signedStoragePath(file?.file_data ?? file?.fileData)
        : null;
      if (!path || !file) { parts.push(part); continue; }
      const dataUrl = await load(path, String(file.filename || "PDF"));
      parts.push({ ...(part as object), file: { ...file, file_data: dataUrl, fileData: dataUrl } });
      inlined++;
      changed = true;
    }
    out.push(changed ? { ...(msg as object), content: parts } : msg);
  }
  return { messages: out, inlined, bytes };
}
