import { describe, it, expect, vi } from "vitest";
import { API2, YANDEX1, YANDEX2, createCascade, cascadeFetch, yandexSupports, disabledByTest, isCascadeHost, isPreviewCascadeHost } from "@/lib/cascadeRoutes";

const ok = (s = 200) => new Response("{}", { status: s });
const mk = (off: string[] = [], probe: (b: string) => Promise<boolean> = async () => true) => createCascade({ probe, disabled: () => new Set(off) });

describe("каскад api2 → Яндекс 1 → Яндекс 2", () => {
  it("чтение уходит на Яндекс 1 при сетевом отказе api2, затем на Яндекс 2", async () => {
    const f = vi.fn(async (u: string) => {
      if (u.startsWith(API2) || u.startsWith(YANDEX1)) throw new TypeError("Failed to fetch");
      return ok();
    });
    const c = mk();
    const r = await cascadeFetch(c, f as any, "/rest/v1/visits?select=id", { method: "GET" });
    expect(r.status).toBe(200);
    expect(f.mock.calls.map((x) => x[0])).toEqual([`${API2}/rest/v1/visits?select=id`, `${YANDEX1}/rest/v1/visits?select=id`, `${YANDEX2}/rest/v1/visits?select=id`]);
    expect(c.current()).toBe(YANDEX2);
  });

  it("ответы 4xx не вызывают переключения", async () => {
    for (const s of [400, 401, 403, 404]) {
      const f = vi.fn(async () => ok(s));
      const r = await cascadeFetch(mk(), f as any, "/rest/v1/visits", { method: "GET" });
      expect(r.status).toBe(s);
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("502 при чтении переключает на следующий маршрут", async () => {
    const f = vi.fn(async (u: string) => (u.startsWith(API2) ? ok(502) : ok()));
    const r = await cascadeFetch(mk(), f as any, "/rest/v1/x", { method: "GET" });
    expect(r.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("отправленный POST не повторяется после сетевой ошибки", async () => {
    const f = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    const c = mk();
    // Запрос токена — исключение (см. cascadeHangFixes.test.ts); прочие POST не повторяются.
    await expect(cascadeFetch(c, f as any, "/functions/v1/ai-chat", { method: "POST", body: "{}" })).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(1);
    expect(c.isDown(API2)).toBe(true);
  });

  it("POST выбирает маршрут до отправки: непроверенный api2 без ответа пропускается", async () => {
    const probe = vi.fn(async (b: string) => b !== API2);
    const f = vi.fn(async (_u: string) => ok());
    await cascadeFetch(mk([], probe), f as any, "/functions/v1/ai-chat", { method: "POST", body: "{}" });
    expect(f.mock.calls[0][0]).toBe(`${YANDEX1}/functions/v1/ai-chat`);
  });

  it("на Яндекс не уходят хранилище, запись в REST, прочие функции и тела больше 2,5 МБ", () => {
    expect(yandexSupports("POST", "/storage/v1/object/b/x", 10)).toBe(false);
    expect(yandexSupports("POST", "/rest/v1/visits", 10)).toBe(false);
    expect(yandexSupports("POST", "/functions/v1/parse-medical-pdf", 10)).toBe(false);
    expect(yandexSupports("POST", "/functions/v1/ai-chat", 3 * 1024 * 1024)).toBe(false);
    expect(yandexSupports("POST", "/functions/v1/ai-agent", 1000)).toBe(true);
    expect(yandexSupports("POST", "/functions/v1/parse-treatment-recommendations", 1000)).toBe(true);
    expect(yandexSupports("POST", "/functions/v1/ai-transcribe", 1000)).toBe(false);
    expect(yandexSupports("POST", "/functions/v1/parse-visit-protocol", 1000)).toBe(false);
    expect(yandexSupports("POST", "/auth/v1/token?grant_type=password", 100)).toBe(true);
    expect(yandexSupports("GET", "/auth/v1/user", 0)).toBe(true);
  });

  it("при отключённом api2 функция только для api2 не отправляется никуда", async () => {
    const f = vi.fn(async () => ok());
    await expect(cascadeFetch(mk([API2]), f as any, "/functions/v1/parse-medical-pdf", { method: "POST", body: "{}" })).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });

  it("из REST-записей на Яндекс идут только три операции Кабинета ИИ", () => {
    expect(yandexSupports("POST", "/rest/v1/ai_conversations?select=id", 500)).toBe(true);
    expect(yandexSupports("POST", "/rest/v1/ai_messages", 500)).toBe(true);
    expect(yandexSupports("PATCH", "/rest/v1/ai_conversations?id=eq.1", 200)).toBe(true);
    expect(yandexSupports("DELETE", "/rest/v1/ai_conversations?id=eq.1", 0)).toBe(false);
    expect(yandexSupports("PATCH", "/rest/v1/ai_messages?id=eq.1", 200)).toBe(false);
    expect(yandexSupports("POST", "/rest/v1/ai_conversations_x", 200)).toBe(false);
    expect(yandexSupports("POST", "/rest/v1/visits", 200)).toBe(false);
    expect(yandexSupports("PUT", "/rest/v1/ai_conversations", 200)).toBe(false);
    expect(yandexSupports("POST", "/rest/v1/ai_messages", 3 * 1024 * 1024)).toBe(false);
  });

  it("отправленная запись ai_messages не повторяется на другом шлюзе", async () => {
    const f = vi.fn(async (_u: string) => { throw new TypeError("Failed to fetch"); });
    await expect(cascadeFetch(mk([API2]), f as any, "/rest/v1/ai_messages", { method: "POST", body: "{}" })).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("тестовые режимы отключают нужные уровни", () => {
    expect([...disabledByTest("no-api2")]).toEqual([API2]);
    expect([...disabledByTest("no-api2-ya1")]).toEqual([API2, YANDEX1]);
    expect(disabledByTest("").size).toBe(0);
  });

  it("каскад: preview и точные боевые адреса; тестовый режим только в preview", () => {
    expect(isCascadeHost({ hostname: "id-preview--916ade1a.lovable.app", port: "" })).toBe(true);
    expect(isCascadeHost({ hostname: "tarusin.pro", port: "" })).toBe(true);
    expect(isCascadeHost({ hostname: "www.tarusin.pro", port: "" })).toBe(true);
    expect(isPreviewCascadeHost({ hostname: "tarusin.pro", port: "" })).toBe(false);
    expect(isPreviewCascadeHost({ hostname: "www.tarusin.pro", port: "" })).toBe(false);
    expect(isCascadeHost({ hostname: "evil-tarusin.pro", port: "" })).toBe(false);
    expect(isCascadeHost({ hostname: "tarusin-professor-site.lovable.app", port: "" })).toBe(false);
  });
});
