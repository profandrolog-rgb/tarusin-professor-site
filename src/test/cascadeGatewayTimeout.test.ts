import { describe, expect, it, vi } from "vitest";
import {
  API2, API3, YANDEX1, YANDEX2, cascadeFetch, createCascade, isDirectFirstWrite, isGatewayRepeatableWrite,
  productionBasesWithDirect, productionSupports,
} from "@/lib/cascadeRoutes";

// Яндекс-шлюз ждёт Supabase 12 с (read: 12) и отвечает 504 (28.12.2026:
// регулярно не сохранялись галереи, видео и статьи).
const prodOn = (host: string, probe: (b: string) => Promise<boolean>) =>
  createCascade({ bases: productionBasesWithDirect(host), supports: productionSupports, probe });
const prod = () => prodOn("tarusin.pro", async () => true);
/** api3 не проходит проверку — запись идёт через шлюз. */
const prodNoApi3 = (host = "tarusin.pro") => prodOn(host, async (b) => b !== API3);

function byBase(map: Record<string, number>) {
  return vi.fn(async (url: string) => {
    const base = Object.keys(map).find((b) => url.startsWith(b));
    return new Response("{}", { status: base ? map[base] : 200 });
  });
}

const bases = (f: ReturnType<typeof byBase>) => f.mock.calls.map((c) => c[0].replace(/\/(rest|storage)\/v1\/.*$/, ""));

describe("запись на боевом сайте идёт прямым api3", () => {
  it("правка статьи, черновик, копия и удаление файла — сразу api3, один запрос", async () => {
    const ops: [string, string][] = [
      ["PATCH", "/rest/v1/disease_articles?id=eq.x&select=id"],
      ["POST", "/rest/v1/disease_article_drafts?on_conflict=user_id,draft_key"],
      ["POST", "/storage/v1/object/copy"],
      ["DELETE", "/storage/v1/object/disease-media"],
    ];
    for (const [m, p] of ops) {
      const f = byBase({});
      await cascadeFetch(prod(), f as any, p, { method: m, body: "{}" });
      expect(f.mock.calls.map((c) => c[0])).toEqual([API3 + p]);
    }
  });

  it("чтение по-прежнему через Яндекс-шлюз", () => {
    expect(prod().candidates("GET", "/rest/v1/disease_articles?select=*", 0)).toEqual([YANDEX1, YANDEX2, API2]);
  });

  it("вход, функции и чтение не считаются прямыми записями", () => {
    expect(isDirectFirstWrite("POST", "/auth/v1/token?grant_type=password")).toBe(false);
    expect(isDirectFirstWrite("POST", "/functions/v1/article-video-signurl")).toBe(false);
    expect(isDirectFirstWrite("GET", "/rest/v1/x")).toBe(false);
    expect(isDirectFirstWrite("PATCH", "/rest/v1/x?id=eq.1")).toBe(true);
    expect(isDirectFirstWrite("POST", "/storage/v1/object/b/x.png")).toBe(true);
  });
});

describe("504 Яндекс-шлюза при записи (api3 не прошёл проверку)", () => {
  it("правка статьи (PATCH) через шлюз, после 504 один раз — api2", async () => {
    const f = byBase({ [YANDEX1]: 504 });
    const r = await cascadeFetch(prodNoApi3(), f as any, "/rest/v1/disease_articles?id=eq.x", { method: "PATCH", body: "{}" });
    expect(r.status).toBe(200);
    expect(bases(f)).toEqual([YANDEX1, API2]);
  });

  it("копирование и удаление файла в хранилище тоже повторяются", async () => {
    for (const [m, p] of [["POST", "/storage/v1/object/copy"], ["DELETE", "/storage/v1/object/disease-media"]]) {
      const f = byBase({ [YANDEX1]: 504 });
      const r = await cascadeFetch(prodNoApi3(), f as any, p, { method: m, body: "{}" });
      expect(r.status).toBe(200);
      expect(bases(f)).toEqual([YANDEX1, API2]);
    }
  });

  it("вставка и RPC после 504 не повторяются", async () => {
    for (const p of ["/rest/v1/patient_visits", "/rest/v1/rpc/remember_assignments"]) {
      const f = byBase({ [YANDEX1]: 504 });
      const r = await cascadeFetch(prodNoApi3(), f as any, p, { method: "POST", body: "{}" });
      expect(r.status).toBe(504);
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("сетевой обрыв записи по-прежнему не повторяется", async () => {
    const f = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    await expect(cascadeFetch(prod(), f as any, "/rest/v1/disease_articles?id=eq.x", { method: "PATCH", body: "{}" })).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("504 от api2 (не шлюз) не повторяется", async () => {
    const c = createCascade({ probe: async () => true });
    const f = byBase({ [API2]: 504 });
    const r = await cascadeFetch(c, f as any, "/rest/v1/disease_articles?id=eq.x", { method: "PATCH", body: "{}" });
    expect(r.status).toBe(504);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("на шлюзе 2 запись при недоступном api3 идёт через Яндекс 2, повтор — api2", async () => {
    const f = byBase({ [YANDEX2]: 504 });
    await cascadeFetch(prodNoApi3(new URL(YANDEX2).hostname), f as any, "/rest/v1/disease_articles?id=eq.x", { method: "PATCH", body: "{}" });
    expect(bases(f)).toEqual([YANDEX2, API2]);
  });

  it("какие записи считаются повторяемыми", () => {
    expect(isGatewayRepeatableWrite("PATCH", "/rest/v1/disease_articles?id=eq.x")).toBe(true);
    expect(isGatewayRepeatableWrite("DELETE", "/rest/v1/x?id=eq.1")).toBe(true);
    expect(isGatewayRepeatableWrite("POST", "/rest/v1/x")).toBe(false);
    expect(isGatewayRepeatableWrite("POST", "/rest/v1/rpc/f")).toBe(false);
    expect(isGatewayRepeatableWrite("PATCH", "/rest/v1/rpc/f")).toBe(false);
    expect(isGatewayRepeatableWrite("POST", "/storage/v1/object/copy")).toBe(true);
    expect(isGatewayRepeatableWrite("POST", "/storage/v1/object/move")).toBe(false);
    expect(isGatewayRepeatableWrite("POST", "/storage/v1/object/disease-media/a.png")).toBe(false);
    expect(isGatewayRepeatableWrite("POST", "/functions/v1/ai-chat")).toBe(false);
  });
});
