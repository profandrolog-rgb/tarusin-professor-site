import { describe, expect, it, vi } from "vitest";
import {
  inlineStoragePdfs,
  MAX_INLINE_PDF_BYTES,
  PdfInlineError,
  signedStoragePath,
} from "../../supabase/functions/_shared/inlineStoragePdfs.ts";

const ORIGIN = "https://backend.example";
const signed = (name: string) => `https://any-proxy.example/storage/v1/object/sign/chat-attachments/u/${name}?token=abc`;
const filePart = (name: string, url: string) => ({ type: "file", file: { filename: name, file_data: url, fileData: url } });
const storage = (sizes: Record<string, number>) =>
  vi.fn(async (url: string | URL | Request) => {
    const name = String(url).split("/").pop()!.split("?")[0];
    const size = sizes[name];
    if (size === undefined) return new Response("no", { status: 400 });
    return new Response(new Uint8Array(size).fill(37));
  }) as unknown as typeof fetch;

describe("PDF из хранилища вкладывается в запрос к модели", () => {
  it("скан 5,8 МБ из истории чата уходит модели содержимым, а не ссылкой", async () => {
    const size = 5_791_774;
    const fetchMock = storage({ "scan.pdf": size });
    const messages = [
      { role: "user", content: [{ type: "text", text: "анализы" }, filePart("scan.pdf", signed("scan.pdf"))] },
      { role: "assistant", content: "ответ" },
      { role: "user", content: [filePart("scan.pdf", signed("scan.pdf"))] },
    ];
    const res = await inlineStoragePdfs(messages, ORIGIN + "/", fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock as any).mock.calls[0][0])).toBe(
      `${ORIGIN}/storage/v1/object/sign/chat-attachments/u/scan.pdf?token=abc`,
    );
    const part = (res.messages[0] as any).content[1];
    expect(part.file.file_data.startsWith("data:application/pdf;base64,")).toBe(true);
    expect(part.file.fileData).toBe(part.file.file_data);
    const decoded = atob(part.file.file_data.split(",")[1]);
    expect(decoded.length).toBe(size);
    expect(decoded.charCodeAt(size - 1)).toBe(37);
    expect(res.inlined).toBe(2);
    expect(res.messages[1]).toBe(messages[1]);
    expect((messages[0].content as any)[1].file.file_data).toBe(signed("scan.pdf"));
  });

  it("не трогает уже вложенные PDF, картинки и чужие ссылки", async () => {
    const fetchMock = storage({});
    const messages = [{
      role: "user",
      content: [
        filePart("a.pdf", "data:application/pdf;base64,AAAA"),
        filePart("b.pdf", "https://evil.example/file.pdf"),
        { type: "image_url", image_url: { url: signed("x.png") } },
      ],
    }];
    const res = await inlineStoragePdfs(messages, ORIGIN, fetchMock);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.messages[0]).toBe(messages[0]);
    expect(signedStoragePath("https://x.example/storage/v1/object/sign/b/f.pdf")).toBeNull();
  });

  it("слишком большой объём и нечитаемый файл дают понятную ошибку", async () => {
    const big = storage({ "a.pdf": MAX_INLINE_PDF_BYTES - 10, "b.pdf": 100 });
    const messages = [{ role: "user", content: [filePart("a.pdf", signed("a.pdf")), filePart("b.pdf", signed("b.pdf"))] }];
    await expect(inlineStoragePdfs(messages, ORIGIN, big)).rejects.toThrow(/больше 12,0 МБ.*«b\.pdf»/);
    const gone = inlineStoragePdfs([{ role: "user", content: [filePart("old.pdf", signed("old.pdf"))] }], ORIGIN, storage({}));
    await expect(gone).rejects.toBeInstanceOf(PdfInlineError);
    await expect(gone).rejects.toThrow(/«old\.pdf».*HTTP 400/);
  });
});
