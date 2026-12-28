import { describe, expect, it, vi } from "vitest";
import {
  API2, API3, YANDEX1, YANDEX2, cascadeFetch, createCascade, isGatewayRepeatableWrite,
  productionBasesWithDirect, productionSupports,
} from "@/lib/cascadeRoutes";

// Яндекс-шлюз ждёт Supabase 12 с (read: 12) и отвечает 504 (28.12.2026:
// периодически не сохранялись галереи и статьи).
const prod = () =>
  createCascade({ bases: productionBasesWithDirect("tarusin.pro"), supports: productionSupports, probe: async () => true });

function byBase(map: Record<string, number>) {
  return vi.fn(async (url: string) => {
    const base = Object.keys(map).find((b) => url.startsWith(b));
    return new Response("{}", { status: base ? map[base] : 200 });
  });
}

describe("504 Яндекс-шлюза при записи", () => {
  it("правка статьи (PATCH) после 504 один раз уходит прямым api3", async () => {
    const f = byBase({ [YANDEX1]: 504, [API3]: 200 });
    const path = "/rest/v1/disease_articles?id=eq.x&select=id";
    const r = await cascadeFetch(prod(), f as any, path, { method: "PATCH", body: "{}" });
    expect(r.status).toBe(200);
    expect(f.mock.calls.map((c) => c[0])).toEqual([YANDEX1 + path, API3 + path]);
  });

  it("копирование и удаление файла в хранилище повторяются через api3", async () => {
    for (const [m, p] of [["POST", "/storage/v1/object/copy"], ["DELETE", "/storage/v1/object/disease-media"]]) {
      const f = byBase({ [YANDEX1]: 504 });
      const r = await cascadeFetch(prod(), f as any, p, { method: m, body: "{}" });
      expect(r.status).toBe(200);
      expect(f.mock.calls.map((c) => c[0])).toEqual([YANDEX1 + p, API3 + p]);
    }
  });

  it("если api3 недоступен, повтор идёт через api2", async () => {
    const c = prod();
    c.markDown(API3, "send");
    const f = byBase({ [YANDEX1]: 504 });
    await cascadeFetch(c, f as any, "/rest/v1/disease_articles?id=eq.x", { method: "PATCH", body: "{}" });
    expect(f.mock.calls.map((x) => x[0].split("/rest")[0])).toEqual([YANDEX1, API2]);
  });

  it("вставка и RPC после 504 не повторяются", async () => {
    for (const p of ["/rest/v1/patient_visits", "/rest/v1/rpc/remember_assignments"]) {
      const f = byBase({ [YANDEX1]: 504 });
      const r = await cascadeFetch(prod(), f as any, p, { method: "POST", body: "{}" });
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

  it("на шлюзе 2 повтор тоже идёт прямым маршрутом", async () => {
    const c = createCascade({ bases: productionBasesWithDirect(new URL(YANDEX2).hostname), supports: productionSupports, probe: async () => true });
    const f = byBase({ [YANDEX2]: 504 });
    await cascadeFetch(c, f as any, "/rest/v1/disease_articles?id=eq.x", { method: "PATCH", body: "{}" });
    expect(f.mock.calls.map((x) => x[0].split("/rest")[0])).toEqual([YANDEX2, API3]);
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
