// Делит большой PDF на части по страницам, каждая не больше maxPartBytes:
// части уходят модели ссылками, и объём запроса перестаёт зависеть от размера скана.
// Библиотека передаётся снаружи, чтобы логику можно было проверить отдельно.

export interface PdfPart { from: number; to: number; total: number; data: Uint8Array }
export type PdfSplitter = (data: Uint8Array, maxPartBytes: number) => Promise<PdfPart[] | null>;

// deno-lint-ignore no-explicit-any
export function makePdfSplitter(PDFDocument: any): PdfSplitter {
  return async (data, maxPartBytes) => {
    let src;
    try {
      src = await PDFDocument.load(data, { updateMetadata: false });
    } catch {
      return null; // защищённый или повреждённый файл — отправим как есть
    }
    const total: number = src.getPageCount();
    if (total < 2) return null;
    const target = Math.floor(maxPartBytes * 0.75);
    let per = Math.max(1, Math.min(total, Math.floor(target / (data.length / total))));
    const parts: PdfPart[] = [];
    let a = 0;
    while (a < total) {
      let count = Math.min(per, total - a);
      for (;;) {
        const doc = await PDFDocument.create();
        const pages = await doc.copyPages(src, Array.from({ length: count }, (_, k) => a + k));
        for (const p of pages) doc.addPage(p);
        const bytes: Uint8Array = await doc.save();
        if (bytes.length > maxPartBytes && count > 1) {
          count = Math.ceil(count / 2);
          per = count;
          continue;
        }
        parts.push({ from: a + 1, to: a + count, total, data: bytes });
        break;
      }
      a += count;
    }
    return parts;
  };
}
