import { describe, it, expect, vi } from "vitest";
import {
  API2, API3, YANDEX1, YANDEX2, YANDEX1_HOST, YANDEX2_HOST, createCascade, cascadeFetch,
  productionBases, productionBasesWithDirect, productionSupports, isCascadeHost, isPreviewCascadeHost,
} from "@/lib/cascadeRoutes";

const ok = (s = 200) => new Response("{}", { status: s });
const prod = (host = "tarusin.pro", probe: (b: string) => Promise<boolean> = async () => true) =>
  createCascade({ bases: productionBasesWithDirect(host), supports: productionSupports, probe });

describe("боевой каскад Яндекс → Яндекс → api2", () => {
  it("порядок: tarusin.pro и шлюз 1 — Яндекс 1 первым; шлюз 2 — Яндекс 2 первым", () => {
    expect(productionBases("tarusin.pro")).toEqual([YANDEX1, YANDEX2, API2]);
    expect(productionBases("www.tarusin.pro")).toEqual([YANDEX1, YANDEX2, API2]);
    expect(productionBases(YANDEX1_HOST)).toEqual([YANDEX1, YANDEX2, API2]);
    expect(productionBases(YANDEX2_HOST)).toEqual([YANDEX2, YANDEX1, API2]);
  });

  it("оба шлюза — боевые хосты без тестового режима", () => {
    for (const h of [YANDEX1_HOST, YANDEX2_HOST, "tarusin.pro", "www.tarusin.pro"]) {
      expect(isCascadeHost({ hostname: h, port: "" })).toBe(true);
      expect(isPreviewCascadeHost({ hostname: h, port: "" })).toBe(false);
    }
  });

  it("клинические записи и RPC идут прямым api3 (шлюз обрывает ожидание на 12 с), функции — через Яндекс 1", async () => {
    const ops: [string, string, string][] = [
      ["POST", "/rest/v1/patient_visits?select=*", API3], ["PATCH", "/rest/v1/patient_visits?id=eq.x", API3],
      ["POST", "/rest/v1/prescriptions?select=*", API3], ["POST", "/rest/v1/prescription_items", API3],
      ["POST", "/rest/v1/extemporaneous_ingredients", API3], ["POST", "/rest/v1/rpc/remember_assignments", API3],
      ["DELETE", "/storage/v1/object/disease-media", API3], ["POST", "/storage/v1/object/copy", API3],
      ["POST", "/functions/v1/parse-visit-protocol", YANDEX1],
    ];
    for (const [m, p, base] of ops) {
      const f = vi.fn(async (_u: string) => ok(201));
      await cascadeFetch(prod(), f as any, p, { method: m, body: "{}" });
      expect(f).toHaveBeenCalledTimes(1);
      expect(f.mock.calls[0][0]).toBe(base + p);
    }
  });

  it("запись после неизвестного результата не повторяется", async () => {
    for (const m of ["POST", "PATCH", "DELETE"]) {
      const f = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
      const c = prod();
      await expect(cascadeFetch(c, f as any, "/rest/v1/patient_visits", { method: m, body: "{}" })).rejects.toThrow();
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("health перед отправкой: упавшие api3 и Яндекс 1 пропускаются до отправки", async () => {
    const f = vi.fn(async (_u: string) => ok(201));
    await cascadeFetch(prod("tarusin.pro", async (b) => b !== API3 && b !== YANDEX1), f as any, "/rest/v1/prescriptions", { method: "POST", body: "{}" });
    expect(f.mock.calls.map((x) => x[0])).toEqual([`${YANDEX2}/rest/v1/prescriptions`]);
  });

  it("на шлюзе 2 при недоступном api3 запись идёт сначала в Яндекс 2", async () => {
    const f = vi.fn(async (_u: string) => ok(201));
    await cascadeFetch(prod(YANDEX2_HOST, async (b) => b !== API3), f as any, "/rest/v1/patient_visits", { method: "POST", body: "{}" });
    expect(f.mock.calls[0][0]).toBe(`${YANDEX2}/rest/v1/patient_visits`);
  });

  it("хранилище ≤ 2,5 МБ через Яндекс; функции только POST, RPC без PATCH", () => {
    const c = prod();
    expect(c.candidates("POST", "/storage/v1/object/b/x", 10)).toEqual([API3, YANDEX1, YANDEX2, API2]);
    expect(c.candidates("GET", "/storage/v1/object/public/b/x.png", 0)).toEqual([YANDEX1, YANDEX2, API2]);
    expect(c.candidates("GET", "/functions/v1/ai-chat", 0)).toEqual([API3, API2]);
    expect(c.candidates("PATCH", "/rest/v1/rpc/x", 10)).toEqual([API3, API2]);
    expect(c.candidates("GET", "/functions/v1/resolve-yandex-video?key=a", 0)).toEqual([API3, API2]);
    expect(c.candidates("HEAD", "/functions/v1/resolve-yandex-video", 0)).toEqual([API3, API2]);
    expect(c.candidates("PUT", "/functions/v1/ai-chat", 10)).toEqual([API3, API2]);
    expect(c.candidates("GET", "/rest/v1/rpc/x?a=1", 0)).toEqual([YANDEX1, YANDEX2, API2]);
  });

  it("тела > 2,5 МБ и FormData — не через Яндекс, а api2/api3", () => {
    const c = prod();
    expect(c.candidates("POST", "/storage/v1/object/b/x", 3 * 1024 * 1024)).toEqual([API3, API2]);
    expect(c.candidates("POST", "/rest/v1/patient_documents", 3 * 1024 * 1024)).toEqual([API3, API2]);
    expect(c.candidates("POST", "/functions/v1/parse-medical-pdf", Number.POSITIVE_INFINITY)).toEqual([API3, API2]);
    expect(c.candidates("GET", "/rest/v1/medications?limit=1", 0)).toEqual([YANDEX1, YANDEX2, API2]);
  });

  it("4xx Яндекса — ответ приложения, без обхода", async () => {
    const f = vi.fn(async () => ok(403));
    const r = await cascadeFetch(prod(), f as any, "/rest/v1/patient_visits", { method: "GET" });
    expect(r.status).toBe(403);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

import { mediaFallbackUrl, directMediaBase, mediaChain } from "@/lib/cascadeRoutes";
describe("прямые ссылки на файлы", () => {
  it("запасной адрес сохраняет путь, подпись и параметры", () => {
    const u = `${API3}/functions/v1/article-video-signurl?operation=stream&objectKey=a%2Fb.mp4`;
    expect(mediaFallbackUrl(u)).toBe(`${API2}/functions/v1/article-video-signurl?operation=stream&objectKey=a%2Fb.mp4`);
    expect(mediaFallbackUrl(`${API3}/storage/v1/object/sign/b/x.jpg?token=t`)).toBe(`${API2}/storage/v1/object/sign/b/x.jpg?token=t`);
    expect(mediaFallbackUrl(`${API2}/storage/v1/object/public/b/x.jpg`)).toBeNull();
  });
  it("публичная картинка: шлюз → второй шлюз → api3 → api2, query сохраняется, без циклов", () => {
    const p = "/storage/v1/render/image/public/m/a.webp?width=480&q=1";
    const seen = [YANDEX1 + p];
    let cur: string | null = seen[0];
    while ((cur = mediaFallbackUrl(cur!, "tarusin.pro"))) seen.push(cur);
    expect(seen).toEqual([YANDEX1 + p, YANDEX2 + p, API3 + p, API2 + p]);
    expect(mediaFallbackUrl(YANDEX2 + "/storage/v1/object/public/m/a.png", YANDEX2_HOST)).toBe(YANDEX1 + "/storage/v1/object/public/m/a.png");
  });
  it("правила: картинки по расширению; видео, pdf и подписанные — api3 → api2", () => {
    expect(mediaChain("/storage/v1/object/public/m/a.JPEG", "tarusin.pro")[0]).toBe(YANDEX1);
    expect(mediaChain("/storage/v1/object/public/m/a.svg", YANDEX2_HOST)[0]).toBe(YANDEX2);
    for (const x of ["/storage/v1/object/public/m/a.mp4", "/storage/v1/object/public/m/a.pdf", "/storage/v1/object/sign/m/a.png", "/functions/v1/article-video-signurl"])
      expect(mediaChain(x, "tarusin.pro")).toEqual([API3, API2]);
    const signed = `${API3}/storage/v1/object/sign/m/a.png?token=abc.def`;
    expect(mediaFallbackUrl(signed, "tarusin.pro")).toBe(`${API2}/storage/v1/object/sign/m/a.png?token=abc.def`);
    expect(mediaFallbackUrl(`${API2}/storage/v1/object/sign/m/a.png?token=abc.def`, "tarusin.pro")).toBeNull();
  });
  it("вне боевого хоста адрес файлов прежний", () => {
    expect(directMediaBase(API2)).toBe(API2);
  });
});

describe("потоковые ИИ-функции в бою: api3 первым", () => {
  it("POST ai-chat выбирает проверенный api3 первым", async () => {
    const c = prod();
    expect(c.candidates("POST", "/functions/v1/ai-chat?x=1", 10)[0]).toBe(API3);
    const f = vi.fn(async () => ok());
    await cascadeFetch(c, f as any, "/functions/v1/ai-chat", { method: "POST", body: "{}" });
    expect((f.mock.calls[0] as any[])[0]).toBe(API3 + "/functions/v1/ai-chat");
  });
  it("api3 не прошёл свежую проверку — текущий Яндекс-шлюз", async () => {
    // Старая пометка «недоступен» для потоков не учитывается: решает свежая проверка api3.
    const c = prod(YANDEX2_HOST, async (b) => b !== API3);
    c.markDown(API3, "send");
    const f = vi.fn(async () => ok());
    await cascadeFetch(c, f as any, "/functions/v1/ai-council", { method: "POST", body: "{}" });
    expect((f.mock.calls[0] as any[])[0]).toBe(YANDEX2 + "/functions/v1/ai-council");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("непотоковая smart-search и чтения/токен порядок не меняют", () => {
    const c = prod();
    expect(c.candidates("POST", "/functions/v1/smart-search", 10)[0]).toBe(YANDEX1);
    expect(c.candidates("GET", "/rest/v1/x", 0)[0]).toBe(YANDEX1);
    expect(c.candidates("POST", "/auth/v1/token?grant_type=password", 10)[0]).toBe(YANDEX1);
  });
});
