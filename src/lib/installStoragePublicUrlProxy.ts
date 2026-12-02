// Единая точка проксирования ПУБЛИЧНЫХ ссылок Supabase Storage.
//
// Проблема: <img src>/<video src> не проходят через глобальный fetch-перехват
// (src/lib/backendFailover.ts), поэтому если клиент собран с прямым адресом
// *.supabase.co (dev/превью Lovable), картинки в РФ не грузятся — домен
// блокируется на уровне TLS. На production адрес уже прокси, и подмена не нужна.
//
// Решение: один раз оборачиваем storage.getPublicUrl, чтобы ЛЮБОЙ вызов в проекте
// (34+ мест) получал ссылку через рабочий прокси.

import { supabase } from "@/integrations/supabase/client";
import { directMediaBase, installMediaFallback, isProductionCascade, mediaChain } from "@/lib/cascadeRoutes";

/** Рабочий прокси для публичных файлов (Cloudflare Worker вне РФ). */
export const PUBLIC_STORAGE_PROXY =
  (import.meta.env.VITE_PUBLIC_STORAGE_PROXY as string | undefined)?.replace(/\/$/, "") ||
  "https://api2.tarusin.pro";

const PUBLIC_STORAGE_PATH_RE = /^\/storage\/v1\/(?:object|render\/image|render)\/public\//i;
const PUBLIC_STORAGE_URL_RE = /https?:\/\/[^\s"'<>]+\/storage\/v1\/(?:object|render\/image|render)\/public\/[^\s"'<>]*/gi;

/**
 * Перевести только публичное чтение Storage на CDN-прокси.
 *
 * Upload/auth/rest/functions также идут через PRIMARY_BASE (api2), а Worker
 * направляет изменяющие запросы только на основной Минск. Ссылки в старом
 * контенте могут указывать как на api3, так и прямо на Supabase, поэтому здесь
 * проверяется путь, а не только исходный hostname.
 */
export function proxyPublicStorageUrl(url: string): string {
  if (!url || !PUBLIC_STORAGE_PROXY) return url;
  try {
    const parsed = new URL(url);
    if (!PUBLIC_STORAGE_PATH_RE.test(parsed.pathname)) return url;
    // Бой: публичные файлы — прямой api3 (запасной api2 — installMediaFallback).
    // Публичные картинки — первым текущий Яндекс-шлюз, прочие файлы — api3.
    const proxy = new URL(isProductionCascade() ? mediaChain(parsed.pathname, window.location.hostname)[0] : directMediaBase(PUBLIC_STORAGE_PROXY));
    if (parsed.origin === proxy.origin) return url;
    return `${proxy.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return url;
  }
}

/** Бой: подписанная ссылка Storage переносится на api3 без изменения пути, токена и параметров. */
export function proxySignedStorageUrl(url: string): string {
  if (!url || !isProductionCascade()) return url;
  try {
    const parsed = new URL(url);
    if (!/^\/storage\/v1\/(?:object|render\/image|render)\/sign\//i.test(parsed.pathname)) return url;
    const base = new URL(directMediaBase(""));
    return `${base.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return url;
  }
}

/** Переписать публичные Storage-ссылки внутри HTML или Markdown статьи. */
export function proxyPublicStorageReferences(content: string): string {
  if (!content || !PUBLIC_STORAGE_PROXY) return content;
  return content.replace(PUBLIC_STORAGE_URL_RE, (url) => proxyPublicStorageUrl(url));
}

let installed = false;

/** Однократно оборачивает getPublicUrl у всех бакетов. */
export function installStoragePublicUrlProxy() {
  if (installed) return;
  installed = true;
  if (typeof document !== "undefined" && isProductionCascade()) installMediaFallback();

  const storage = supabase.storage as unknown as {
    from: (bucket: string) => { getPublicUrl: (...args: unknown[]) => { data: { publicUrl: string } } };
  };
  const originalFrom = storage.from.bind(storage);

  storage.from = (bucket: string) => {
    const api = originalFrom(bucket);
    const originalGetPublicUrl = api.getPublicUrl.bind(api);
    api.getPublicUrl = (...args: unknown[]) => {
      const res = originalGetPublicUrl(...args);
      const publicUrl = proxyPublicStorageUrl(res?.data?.publicUrl ?? "");
      return { ...res, data: { ...res.data, publicUrl } };
    };
    // Бой: подписанные ссылки — тот же путь и подпись, но на api3.
    const toDirect = (u: unknown) => (typeof u === "string" ? proxySignedStorageUrl(u) : u);
    const a = api as any;
    if (typeof a.createSignedUrl === "function") {
      const orig = a.createSignedUrl.bind(api);
      a.createSignedUrl = async (...args: unknown[]) => {
        const r = await orig(...args);
        return r?.data?.signedUrl ? { ...r, data: { ...r.data, signedUrl: toDirect(r.data.signedUrl) } } : r;
      };
    }
    if (typeof a.createSignedUrls === "function") {
      const orig = a.createSignedUrls.bind(api);
      a.createSignedUrls = async (...args: unknown[]) => {
        const r = await orig(...args);
        return Array.isArray(r?.data) ? { ...r, data: r.data.map((x: any) => (x?.signedUrl ? { ...x, signedUrl: toDirect(x.signedUrl) } : x)) } : r;
      };
    }
    return api;
  };
}
