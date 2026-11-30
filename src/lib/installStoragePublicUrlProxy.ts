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

/** Рабочий прокси для публичных файлов (Cloudflare Worker вне РФ). */
export const PUBLIC_STORAGE_PROXY =
  (import.meta.env.VITE_PUBLIC_STORAGE_PROXY as string | undefined)?.replace(/\/$/, "") ||
  "https://api3.tarusin.pro";

const PUBLIC_STORAGE_PATH_RE = /^\/storage\/v1\/(?:object|render)\/public\//i;
const PUBLIC_STORAGE_URL_RE = /https?:\/\/[^\s"'<>]+\/storage\/v1\/(?:object|render)\/public\/[^\s"'<>]*/gi;

/**
 * Перевести только публичное чтение Storage на CDN-прокси.
 *
 * Upload/auth/rest/functions намеренно остаются на PRIMARY_BASE (api3): крупные
 * тела запросов не должны проходить через Cloudflare Worker. Ссылки в старом
 * контенте могут указывать как на api3, так и прямо на Supabase, поэтому здесь
 * проверяется путь, а не только исходный hostname.
 */
export function proxyPublicStorageUrl(url: string): string {
  if (!url || !PUBLIC_STORAGE_PROXY) return url;
  try {
    const parsed = new URL(url);
    if (!PUBLIC_STORAGE_PATH_RE.test(parsed.pathname)) return url;
    const proxy = new URL(PUBLIC_STORAGE_PROXY);
    if (parsed.origin === proxy.origin) return url;
    return `${proxy.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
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
    return api;
  };
}
