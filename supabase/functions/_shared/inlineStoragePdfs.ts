// Готовит PDF-вложения чата к отправке модели.
// Провайдер сам скачивает файл по ссылке только до 5 МБ, а весь текст запроса
// (вместе с вложенным base64) принимает до 8 МБ — превышение любого из пределов
// отклоняет запрос целиком у всех моделей сразу. Поэтому:
//  • свои файлы читаем служебным ключом по пути (ссылки из истории живут час);
//  • небольшие файлы отдаём свежей ссылкой; большие делим на части по страницам
//    (части хранятся рядом и тоже уходят ссылками), и лишь неделимое вкладываем содержимым;
//  • повтор того же файла и то, что не помещается, в старых сообщениях
//    заменяем пометкой; ошибку даём только для файла последнего сообщения.

/** Файл не больше этого провайдер скачивает сам по ссылке (его предел — 5 МБ). */
export const PROVIDER_LINK_MAX_BYTES = 4_500_000;
/** Предел текста запроса у провайдера — 8 МБ; держим запас. */
export const PROVIDER_TEXT_LIMIT_CHARS = 7_950_000;
/** Запас под системные указания, добавляемые после подготовки вложений. */
const RESERVE_CHARS = 60_000;
/** Больше этого за один запрос из хранилища не читаем. */
const MAX_DOWNLOAD_BYTES = 80 * 1024 * 1024;
/** Файл крупнее этого на части не делим: не хватит памяти функции. */
const MAX_SPLIT_BYTES = 40 * 1024 * 1024;
const OWN_BUCKET = "chat-attachments";

export class PdfInlineError extends Error {}

import type { PdfSplitter } from "./splitPdf.ts";

interface SplitManifest { size: number; total: number; parts: { path: string; from: number; to: number; size: number }[] }

function hashKey(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

export interface InlineOptions {
  origin: string;
  /** Служебный ключ и владелец: свои файлы читаются по пути, без оглядки на срок ссылки. */
  serviceKey?: string;
  userId?: string;
  fetchImpl?: typeof fetch;
  /** Делитель PDF на части; без него большие файлы вкладываются содержимым. */
  splitPdf?: PdfSplitter;
}

interface StorageRef { bucket: string; objectPath: string; signedPath: string; key: string }

function storageRef(url: unknown): StorageRef | null {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return null;
  try {
    const u = new URL(url);
    const prefix = "/storage/v1/object/sign/";
    if (!u.pathname.startsWith(prefix)) return null;
    if (!u.searchParams.get("token")) return null;
    const rest = u.pathname.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash <= 0 || slash === rest.length - 1) return null;
    const bucket = rest.slice(0, slash);
    const objectPath = rest.slice(slash + 1);
    if (objectPath.split("/").some((s) => s === ".." || s === ".")) return null;
    return { bucket, objectPath, signedPath: u.pathname + u.search, key: `${bucket}/${objectPath}` };
  } catch {
    return null;
  }
}

/** Путь подписанной ссылки хранилища; чужие адреса не трогаем и не скачиваем. */
export function signedStoragePath(url: unknown): string | null {
  return storageRef(url)?.signedPath ?? null;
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
const note = (text: string) => ({ type: "text", text: `[${text}]` });

export async function inlineStoragePdfs(
  messages: unknown[],
  options: InlineOptions,
): Promise<{ messages: unknown[]; inlined: number; linked: number; split: number; omitted: string[]; bytes: number }> {
  const origin = options.origin.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const { serviceKey, userId } = options;
  const auth = serviceKey ? { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey } : null;

  const isOwn = (ref: StorageRef) => {
    if (!auth || !userId || ref.bucket !== OWN_BUCKET) return false;
    try { return decodeURIComponent(ref.objectPath.split("/")[0]) === userId; } catch { return false; }
  };

  const download = async (ref: StorageRef): Promise<{ data?: Uint8Array; status: number }> => {
    try {
      const resp = isOwn(ref)
        ? await fetchImpl(`${origin}/storage/v1/object/${ref.bucket}/${ref.objectPath}`, { headers: auth! })
        : await fetchImpl(origin + ref.signedPath);
      if (!resp.ok) {
        await resp.body?.cancel().catch(() => null);
        return { status: resp.status };
      }
      return { data: new Uint8Array(await resp.arrayBuffer()), status: 200 };
    } catch {
      return { status: 0 };
    }
  };

  const signPath = async (bucketPath: string): Promise<string | null> => {
    try {
      const resp = await fetchImpl(`${origin}/storage/v1/object/sign/${bucketPath}`, {
        method: "POST",
        headers: { ...auth!, "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: 3600 }),
      });
      if (!resp.ok) { await resp.body?.cancel().catch(() => null); return null; }
      const json = await resp.json().catch(() => null) as { signedURL?: string; signedUrl?: string } | null;
      const signed = json?.signedURL ?? json?.signedUrl;
      if (typeof signed !== "string" || !signed.includes("token=")) return null;
      return `${origin}/storage/v1${signed.startsWith("/") ? "" : "/"}${signed}`;
    } catch {
      return null;
    }
  };
  /** Свежая ссылка на час: провайдер скачивает файл сам, в текст запроса он не входит. */
  const freshLink = (ref: StorageRef): Promise<string | null> =>
    isOwn(ref)
      ? signPath(`${ref.bucket}/${ref.objectPath}`)
      : Promise.resolve(origin + ref.signedPath); // ссылка только что прочиталась — она действует

  // Части большого файла лежат в папке владельца; делим один раз, дальше берём готовые.
  const splitDir = (ref: StorageRef) => `${encodeURIComponent(userId!)}/_split/${hashKey(ref.key)}`;
  const readManifest = async (ref: StorageRef): Promise<SplitManifest | null> => {
    try {
      const resp = await fetchImpl(`${origin}/storage/v1/object/${OWN_BUCKET}/${splitDir(ref)}/manifest.json`, { headers: auth! });
      if (!resp.ok) { await resp.body?.cancel().catch(() => null); return null; }
      const m = await resp.json().catch(() => null) as SplitManifest | null;
      return m && Array.isArray(m.parts) && m.parts.length ? m : null;
    } catch {
      return null;
    }
  };
  const put = async (path: string, body: Uint8Array | string, type: string): Promise<boolean> => {
    try {
      const resp = await fetchImpl(`${origin}/storage/v1/object/${OWN_BUCKET}/${path}`, {
        method: "POST",
        headers: { ...auth!, "Content-Type": type, "x-upsert": "true" },
        body: body as BodyInit,
      });
      await resp.body?.cancel().catch(() => null);
      return resp.ok;
    } catch {
      return false;
    }
  };
  const makeManifest = async (ref: StorageRef, data: Uint8Array): Promise<SplitManifest | null> => {
    if (!options.splitPdf || data.length > MAX_SPLIT_BYTES) return null;
    let pieces;
    try { pieces = await options.splitPdf(data, PROVIDER_LINK_MAX_BYTES); } catch { return null; }
    if (!pieces || pieces.length < 2) return null;
    // Страница-скан больше предела ссылки не делится — такой файл оставляем целым.
    if (pieces.some((p) => p.data.length > PROVIDER_LINK_MAX_BYTES)) return null;
    const manifest: SplitManifest = { size: data.length, total: pieces[0].total, parts: [] };
    for (const p of pieces) {
      const path = `${splitDir(ref)}/p${p.from}-${p.to}.pdf`;
      if (!(await put(path, p.data, "application/pdf"))) return null;
      manifest.parts.push({ path, from: p.from, to: p.to, size: p.data.length });
    }
    await put(`${splitDir(ref)}/manifest.json`, JSON.stringify(manifest), "application/json");
    return manifest;
  };
  const partLinks = async (m: SplitManifest): Promise<string[] | null> => {
    const links = await Promise.all(m.parts.map((p) => signPath(`${OWN_BUCKET}/${p.path}`)));
    return links.every(Boolean) ? links as string[] : null;
  };

  let lastUser = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if ((messages[i] as { role?: string })?.role === "user") { lastUser = i; break; }
  }

  let budget = PROVIDER_TEXT_LIMIT_CHARS - RESERVE_CHARS - JSON.stringify(messages).length;
  let bytes = 0;
  let inlined = 0;
  let linked = 0;
  let split = 0;
  const omitted: string[] = [];
  const placedKeys = new Set<string>();
  const placedContent = new Set<string>();

  const out: unknown[] = new Array(messages.length);
  // С конца: свежие файлы важнее, их и передаём в первую очередь.
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    const content = (msg as { content?: unknown })?.content;
    if (!Array.isArray(content)) { out[i] = msg; continue; }
    const latest = i === lastUser;
    const parts: unknown[] = [];
    let changed = false;
    for (const part of content) {
      const file = (part as { type?: string; file?: Record<string, unknown> })?.file;
      const ref = (part as { type?: string })?.type === "file"
        ? storageRef(file?.file_data ?? file?.fileData)
        : null;
      if (!ref || !file) { parts.push(part); continue; }
      changed = true;
      const name = String(file.filename || "PDF");
      const withData = (value: string) => ({ ...(part as object), file: { ...file, file_data: value, fileData: value } });
      // Содержимое кладём в одно поле: два одинаковых поля удваивали объём запроса.
      const withInline = (value: string) => {
        const { fileData: _dup, ...rest } = file;
        return { ...(part as object), file: { ...rest, file_data: value } };
      };
      const pushParts = (m: SplitManifest, links: string[]) => {
        parts.push(note(`Файл «${name}» (${m.total} стр.) передан частями по порядку страниц; это один документ.`));
        m.parts.forEach((p, k) => {
          const partName = `${name} — стр. ${p.from}–${p.to} из ${m.total}.pdf`;
          parts.push({ ...(part as object), file: { ...file, filename: partName, file_data: links[k], fileData: links[k] } });
        });
        placedKeys.add(ref.key); placedContent.add(`${name}|${m.size}`);
        split++;
      };
      const later = () => { parts.push(note(`Файл «${name}» приложен в более позднем сообщении этого диалога.`)); };

      if (placedKeys.has(ref.key)) { later(); continue; }

      if (isOwn(ref)) {
        const ready = await readManifest(ref);
        if (ready && placedContent.has(`${name}|${ready.size}`)) { later(); continue; }
        const links = ready ? await partLinks(ready) : null;
        if (ready && links) { pushParts(ready, links); continue; }
      }

      if (bytes > MAX_DOWNLOAD_BYTES && !latest) {
        omitted.push(name);
        parts.push(note(`Файл «${name}» был приложен ранее; повторно не передаётся из-за предела объёма запроса.`));
        continue;
      }
      const got = await download(ref);
      if (!got.data) {
        if (latest) {
          throw new PdfInlineError(
            `Файл «${name}» не удалось прочитать из хранилища (HTTP ${got.status}). Прикрепите его заново.`,
          );
        }
        omitted.push(name);
        parts.push(note(`Файл «${name}» был приложен ранее, сейчас он недоступен в хранилище.`));
        continue;
      }
      const data = got.data;
      bytes += data.length;
      const contentKey = `${name}|${data.length}`;
      if (placedContent.has(contentKey)) { later(); continue; }

      if (data.length <= PROVIDER_LINK_MAX_BYTES) {
        const link = await freshLink(ref);
        if (link) {
          parts.push(withData(link));
          placedKeys.add(ref.key); placedContent.add(contentKey);
          linked++;
          continue;
        }
      }
      if (data.length > PROVIDER_LINK_MAX_BYTES && isOwn(ref)) {
        const made = await makeManifest(ref, data);
        const links = made ? await partLinks(made) : null;
        if (made && links) { pushParts(made, links); continue; }
      }
      const chars = 28 + Math.ceil(data.length / 3) * 4;
      if (chars <= budget) {
        budget -= chars;
        const dataUrl = `data:application/pdf;base64,${toBase64(data)}`;
        parts.push(withInline(dataUrl));
        placedKeys.add(ref.key); placedContent.add(contentKey);
        inlined++;
        continue;
      }
      if (latest) {
        throw new PdfInlineError(
          `Файл «${name}» (${mb(data.length)} МБ) не удалось разделить на части, а целиком он не помещается в запрос к моделям. ` +
            "Пересохраните скан с меньшим разрешением или приложите его страницы отдельными файлами.",
        );
      }
      omitted.push(name);
      parts.push(note(`Файл «${name}» (${mb(data.length)} МБ) был приложен ранее; повторно не передаётся из-за предела объёма запроса.`));
    }
    out[i] = changed ? { ...(msg as object), content: parts } : msg;
  }
  return { messages: out, inlined, linked, split, omitted, bytes };
}
