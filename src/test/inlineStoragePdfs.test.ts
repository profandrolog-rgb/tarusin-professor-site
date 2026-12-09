import { describe, expect, it, vi } from "vitest";
import {
  inlineStoragePdfs,
  PdfInlineError,
  PROVIDER_TEXT_LIMIT_CHARS,
  signedStoragePath,
} from "../../supabase/functions/_shared/inlineStoragePdfs.ts";

const ORIGIN = "https://backend.example";
const USER = "user-1";
const signed = (path: string, bucket = "chat-attachments") =>
  `https://any-proxy.example/storage/v1/object/sign/${bucket}/${path}?token=expired`;
const filePart = (name: string, url: string) => ({ type: "file", file: { filename: name, file_data: url, fileData: url } });
const mine = (name: string, folder = "c1") => filePart(name, signed(`${USER}/${folder}/${name}`));

/** Хранилище: свои файлы читаются только служебным ключом, старая ссылка даёт 400. */
function storage(sizes: Record<string, number>) {
  const calls: { url: string; method: string; auth: string | null }[] = [];
  const uploads = new Map<string, Uint8Array | string>();
  const impl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || "GET";
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization ?? null;
    calls.push({ url, method, auth });
    const path = new URL(url).pathname;
    const name = path.split("/").pop()!;
    if (path.includes("/_split/") && !path.startsWith("/storage/v1/object/sign/")) {
      if (auth !== "Bearer svc") return new Response("no", { status: 400 });
      if (method === "POST") {
        const body = init!.body as Uint8Array | string;
        uploads.set(path, typeof body === "string" ? body : new Uint8Array(body));
        return Response.json({ Key: path });
      }
      const saved = uploads.get(path);
      return saved === undefined ? new Response("no", { status: 400 }) : new Response(saved as BodyInit);
    }
    const size = path.includes("/_split/") ? (uploads.has(path.replace("/sign/", "/")) ? 1 : undefined) : sizes[name];
    if (path.startsWith("/storage/v1/object/sign/")) {
      if (method !== "POST") return new Response("expired", { status: 400 });
      if (auth !== "Bearer svc" || size === undefined) return new Response("no", { status: 400 });
      return Response.json({ signedURL: path.replace("/storage/v1", "") + "?token=fresh" });
    }
    if (auth !== "Bearer svc" || size === undefined) return new Response("no", { status: 400 });
    return new Response(new Uint8Array(size).fill(37));
  }) as unknown as typeof fetch;
  return { impl, calls, uploads };
}
/** Делитель-заглушка: «страница» = 1 МБ, части по pagesPerPart страниц. */
const fakeSplit = (pagesPerPart = 3) =>
  vi.fn(async (data: Uint8Array, _max: number) => {
    const total = Math.ceil(data.length / 1_000_000);
    const parts = [];
    for (let a = 0; a < total; a += pagesPerPart) {
      const to = Math.min(total, a + pagesPerPart);
      parts.push({ from: a + 1, to, total, data: data.subarray(a * 1_000_000, Math.min(data.length, to * 1_000_000)) });
    }
    return parts;
  });
const run = (messages: unknown[], sizes: Record<string, number>) => {
  const s = storage(sizes);
  return { s, res: inlineStoragePdfs(messages, { origin: ORIGIN + "/", serviceKey: "svc", userId: USER, fetchImpl: s.impl }) };
};
const data = (m: any, i: number, j: number) => m[i].content[j].file?.file_data as string | undefined;
const totalChars = (m: unknown[]) => JSON.stringify(m).length;

describe("PDF из хранилища готовится к отправке модели", () => {
  it("скан 5,8 МБ с просроченной ссылкой читается по пути и вкладывается один раз", async () => {
    const size = 5_791_774;
    const messages = [
      { role: "user", content: [{ type: "text", text: "анализы" }, mine("scan.pdf")] },
      { role: "assistant", content: "ответ" },
      { role: "user", content: [mine("scan.pdf")] },
    ];
    const { s, res } = run(messages, { "scan.pdf": size });
    const r = await res;
    expect(s.calls.every((c) => c.auth === "Bearer svc")).toBe(true);
    expect(s.calls.map((c) => c.url)).toContain(`${ORIGIN}/storage/v1/object/chat-attachments/${USER}/c1/scan.pdf`);
    expect((r.messages[2] as any).content[0].file.fileData).toBeUndefined(); // содержимое не дублируется
    const inlined = data(r.messages, 2, 0)!;
    expect(inlined.startsWith("data:application/pdf;base64,")).toBe(true);
    expect(atob(inlined.split(",")[1]).length).toBe(size);
    expect((r.messages[0] as any).content[1].text).toMatch(/«scan\.pdf» приложен в более позднем/);
    expect(r.inlined).toBe(1);
    expect(totalChars(r.messages)).toBeLessThan(PROVIDER_TEXT_LIMIT_CHARS);
    expect((messages[0].content as any)[1].file.file_data).toContain("token=expired");
  });

  it("сегодняшний случай: большой скан в истории и новые файлы не превышают предел запроса", async () => {
    const messages = [
      { role: "user", content: [mine("big.pdf", "a"), mine("small.pdf", "a")] },
      { role: "assistant", content: "разбор" },
      { role: "user", content: [mine("lab.pdf", "b")] },
      { role: "assistant", content: "ещё" },
      { role: "user", content: [mine("big2.pdf", "c"), mine("lab.pdf", "d")] },
    ];
    const { res } = run(messages, { "big.pdf": 5_791_774, "small.pdf": 182_410, "lab.pdf": 934_831, "big2.pdf": 5_212_649 });
    const r = await res;
    expect(totalChars(r.messages)).toBeLessThan(PROVIDER_TEXT_LIMIT_CHARS);
    expect(data(r.messages, 4, 0)).toMatch(/^data:application\/pdf/); // свежий большой — содержимым
    expect(data(r.messages, 4, 1)).toBe(`${ORIGIN}/storage/v1/object/sign/chat-attachments/${USER}/d/lab.pdf?token=fresh`);
    expect((r.messages[2] as any).content[0].text).toMatch(/более позднем/); // тот же файл под другим путём
    expect((r.messages[0] as any).content[0].text).toMatch(/«big\.pdf» \(5,5 МБ\).*повторно не передаётся/);
    expect(data(r.messages, 0, 1)).toContain("token=fresh");
    expect(r).toMatchObject({ inlined: 1, linked: 2, omitted: ["big.pdf"] });
  });

  it("пропавший файл в истории не срывает запрос, в последнем сообщении — понятная ошибка", async () => {
    const old = [
      { role: "user", content: [mine("gone.pdf")] },
      { role: "user", content: [{ type: "text", text: "вопрос" }] },
    ];
    const r = await run(old, {}).res;
    expect((r.messages[0] as any).content[0].text).toMatch(/«gone\.pdf».*недоступен/);
    const fresh = run([{ role: "user", content: [mine("gone.pdf")] }], {}).res;
    await expect(fresh).rejects.toBeInstanceOf(PdfInlineError);
    await expect(fresh).rejects.toThrow(/«gone\.pdf».*HTTP 400/);
  });

  it("два больших файла в одном сообщении: второй называется в ошибке", async () => {
    const messages = [{ role: "user", content: [mine("a.pdf"), mine("b.pdf")] }];
    await expect(run(messages, { "a.pdf": 5_000_000, "b.pdf": 5_100_000 }).res).rejects.toThrow(/«b\.pdf» \(4,9 МБ\) не удалось разделить/);
  });

  it("большой скан делится на части-ссылки, объём запроса почти не растёт; повторно не делится", async () => {
    const sizes = { "s1.pdf": 30_000_000, "s2.pdf": 28_000_000, "lab.pdf": 900_000 };
    const messages = [
      { role: "user", content: [mine("s1.pdf", "a")] },
      { role: "assistant", content: "разбор" },
      { role: "user", content: [mine("s2.pdf", "b"), mine("lab.pdf", "b")] },
    ];
    const s = storage(sizes);
    const splitPdf = fakeSplit();
    const opts = { origin: ORIGIN, serviceKey: "svc", userId: USER, fetchImpl: s.impl, splitPdf };
    const r = await inlineStoragePdfs(messages, opts);
    expect(r).toMatchObject({ inlined: 0, linked: 1, split: 2, omitted: [] });
    expect(totalChars(r.messages)).toBeLessThan(20_000); // 58 МБ вложений — и почти пустой текст запроса
    const first = (r.messages[0] as any).content;
    expect(first[0].text).toMatch(/«s1\.pdf» \(30 стр\.\) передан частями/);
    expect(first).toHaveLength(11);
    expect(first[1].file.filename).toBe("s1.pdf — стр. 1–3 из 30.pdf");
    expect(first[1].file.file_data).toMatch(new RegExp(`^${ORIGIN}/storage/v1/object/sign/chat-attachments/${USER}/_split/[0-9a-f]{16}/p1-3\\.pdf\\?token=fresh$`));
    expect(first[10].file.filename).toBe("s1.pdf — стр. 28–30 из 30.pdf");
    expect(splitPdf).toHaveBeenCalledTimes(2);

    const before = s.calls.length;
    const again = await inlineStoragePdfs(messages, opts);
    expect(splitPdf).toHaveBeenCalledTimes(2); // части берутся готовые
    expect(again.split).toBe(2);
    const fetched = s.calls.slice(before).map((c) => c.url);
    expect(fetched.some((u) => u.endsWith("/a/s1.pdf") || u.endsWith("/b/s2.pdf"))).toBe(false); // оригинал не перечитывается
  });

  it("если страница не делится или делитель сорвался, файл уходит целиком в пределах объёма", async () => {
    const messages = [{ role: "user", content: [mine("one.pdf")] }];
    const s = storage({ "one.pdf": 5_500_000 });
    const r = await inlineStoragePdfs(messages, {
      origin: ORIGIN, serviceKey: "svc", userId: USER, fetchImpl: s.impl,
      splitPdf: async () => { throw new Error("boom"); },
    });
    expect(r).toMatchObject({ inlined: 1, split: 0 });
    expect(totalChars(r.messages)).toBeLessThan(PROVIDER_TEXT_LIMIT_CHARS);
  });

  it("чужие папки служебным ключом не читаются; готовые вложения, картинки и внешние ссылки не трогаются", async () => {
    const foreign = filePart("x.pdf", signed("other-user/c/x.pdf"));
    const { s, res } = run([{ role: "user", content: [foreign] }], { "x.pdf": 10 });
    await expect(res).rejects.toThrow(/HTTP 400/);
    expect(s.calls).toEqual([{ url: `${ORIGIN}/storage/v1/object/sign/chat-attachments/other-user/c/x.pdf?token=expired`, method: "GET", auth: null }]);

    const messages = [{
      role: "user",
      content: [
        filePart("a.pdf", "data:application/pdf;base64,AAAA"),
        filePart("b.pdf", "https://evil.example/file.pdf"),
        { type: "image_url", image_url: { url: signed(`${USER}/x.png`) } },
      ],
    }];
    const untouched = run(messages, {});
    const r = await untouched.res;
    expect(untouched.s.impl).not.toHaveBeenCalled();
    expect(r.messages[0]).toBe(messages[0]);
    expect(signedStoragePath("https://x.example/storage/v1/object/sign/b/f.pdf")).toBeNull();
  });
});
