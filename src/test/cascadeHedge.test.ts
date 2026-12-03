import { describe, it, expect, vi, afterEach } from "vitest";
import { API2, YANDEX1, YANDEX2, createCascade, cascadeFetch, CASCADE_HEDGE_DELAY_MS, yandexSupports } from "@/lib/cascadeRoutes";

const ok = (s = 200) => new Response("{}", { status: s });
/** Запрос, который «висит», пока его не отменят. */
const hang = (init?: RequestInit) =>
  new Promise<Response>((_, rej) => {
    init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")), { once: true });
  });
const mk = (now?: () => number, probe: (b: string) => Promise<boolean> = async () => true) =>
  createCascade({ probe, now, disabled: () => new Set() });

afterEach(() => vi.useRealTimers());

describe("резервное чтение с отложенной попыткой", () => {
  it("api2 молчит — через 800 мс ответ даёт Яндекс 1, api2 отменён и не считается упавшим", async () => {
    vi.useFakeTimers();
    const signals: Record<string, AbortSignal> = {};
    const f = vi.fn((u: string, init?: RequestInit) => {
      signals[u] = init!.signal!;
      return u.startsWith(API2) ? hang(init) : Promise.resolve(ok());
    });
    const c = mk();
    const p = cascadeFetch(c, f as any, "/rest/v1/medications?limit=0", { method: "GET" });
    await vi.advanceTimersByTimeAsync(CASCADE_HEDGE_DELAY_MS - 1);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    const r = await p;
    expect(r.status).toBe(200);
    expect(f.mock.calls.map((x) => x[0])).toEqual([`${API2}/rest/v1/medications?limit=0`, `${YANDEX1}/rest/v1/medications?limit=0`]);
    expect(signals[`${API2}/rest/v1/medications?limit=0`].aborted).toBe(true);
    expect(c.isDown(API2, "read")).toBe(false);
  });

  it("транспортный сбой api2 запускает Яндекс 1 сразу, без ожидания", async () => {
    vi.useFakeTimers();
    const f = vi.fn(async (u: string) => {
      if (u.startsWith(API2)) throw new TypeError("Failed to fetch");
      return ok();
    });
    const r = await cascadeFetch(mk(), f as any, "/rest/v1/x", { method: "GET" });
    expect(r.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("4xx от api2 возвращается как есть, без обхода через Яндекс", async () => {
    for (const s of [400, 401, 403, 404, 406]) {
      const f = vi.fn(async () => ok(s));
      const r = await cascadeFetch(mk(), f as any, "/rest/v1/visits", { method: "GET" });
      expect(r.status).toBe(s);
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("отмена вызывающим кодом не помечает маршрут упавшим", async () => {
    const ctrl = new AbortController();
    const f = vi.fn((_u: string, init?: RequestInit) => hang(init));
    const c = mk();
    const p = cascadeFetch(c, f as any, "/rest/v1/x", { method: "GET", signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toBeTruthy();
    expect(c.isDown(API2, "read")).toBe(false);
  });

  it("три проигрыша по скорости подряд — чтение 30 с начинается с Яндекс 1", async () => {
    vi.useFakeTimers();
    const f = vi.fn((u: string, init?: RequestInit) => (u.startsWith(API2) ? hang(init) : Promise.resolve(ok())));
    const c = mk();
    for (let i = 0; i < 3; i++) {
      const p = cascadeFetch(c, f as any, "/rest/v1/x", { method: "GET" });
      await vi.advanceTimersByTimeAsync(CASCADE_HEDGE_DELAY_MS);
      await p;
    }
    expect(c.isDown(API2, "read")).toBe(true);
    f.mockClear();
    await cascadeFetch(c, f as any, "/rest/v1/x", { method: "GET" });
    expect(f.mock.calls[0][0]).toBe(`${YANDEX1}/rest/v1/x`);
  });

  it("ответ api2 сбрасывает счётчик проигрышей", async () => {
    vi.useFakeTimers();
    let slow = true;
    const f = vi.fn((u: string, init?: RequestInit) => (u.startsWith(API2) && slow ? hang(init) : Promise.resolve(ok())));
    const c = mk();
    for (let i = 0; i < 2; i++) {
      const p = cascadeFetch(c, f as any, "/rest/v1/x", { method: "GET" });
      await vi.advanceTimersByTimeAsync(CASCADE_HEDGE_DELAY_MS);
      await p;
    }
    slow = false;
    await cascadeFetch(c, f as any, "/rest/v1/x", { method: "GET" });
    slow = true;
    const p = cascadeFetch(c, f as any, "/rest/v1/x", { method: "GET" });
    await vi.advanceTimersByTimeAsync(CASCADE_HEDGE_DELAY_MS);
    await p;
    expect(c.isDown(API2, "read")).toBe(false);
  });

  it("при молчании api2 и Яндекс 1 через ещё 800 мс стартует Яндекс 2", async () => {
    vi.useFakeTimers();
    const f = vi.fn((u: string, init?: RequestInit) => (u.startsWith(YANDEX2) ? Promise.resolve(ok()) : hang(init)));
    const p = cascadeFetch(mk(), f as any, "/rest/v1/x", { method: "GET" });
    await vi.advanceTimersByTimeAsync(CASCADE_HEDGE_DELAY_MS * 2);
    expect((await p).status).toBe(200);
    expect(f).toHaveBeenCalledTimes(3);
  });
});

describe("раздельное здоровье и устаревшие свидетельства", () => {
  it("сбой отправки не ухудшает выбор для чтения и наоборот", async () => {
    const c = mk();
    c.markDown(API2, "send");
    expect(c.isDown(API2, "read")).toBe(false);
    c.markDown(YANDEX1, "read");
    expect(c.isDown(YANDEX1, "send")).toBe(false);
    const f = vi.fn(async (_u: string) => ok());
    await cascadeFetch(c, f as any, "/rest/v1/x", { method: "GET" });
    expect(f.mock.calls[0][0]).toBe(`${API2}/rest/v1/x`);
  });

  it("запоздавший отказ запроса, начатого раньше успешного, не меняет выбор", () => {
    let t = 1000;
    const c = mk(() => t);
    c.markUp(API2, "read", 5000);
    t = 9000;
    c.markDown(API2, "read", 1000);
    expect(c.isDown(API2, "read")).toBe(false);
    c.markDown(API2, "read", 6000);
    expect(c.isDown(API2, "read")).toBe(true);
    // и долгий успешный запрос, начатый до отказа, не сбрасывает его
    c.markUp(API2, "read", 2000);
    expect(c.isDown(API2, "read")).toBe(true);
  });
});

describe("отправка: один вызов, без синтетического «нет маршрута»", () => {
  it("rx-normalize-items разрешён на Яндексе только по точному пути POST", () => {
    expect(yandexSupports("POST", "/functions/v1/rx-normalize-items", 1000)).toBe(true);
    expect(yandexSupports("POST", "/functions/v1/rx-normalize-items/", 1000)).toBe(true);
    expect(yandexSupports("GET", "/functions/v1/rx-normalize-items", 0)).toBe(false);
    expect(yandexSupports("POST", "/functions/v1/rx-normalize-items-x", 1000)).toBe(false);
    expect(yandexSupports("POST", "/functions/v1/rx-normalize-items/extra", 1000)).toBe(false);
  });

  it("rx-normalize-items: api2 не прошёл проверку — один вызов на Яндекс 1, без повтора", async () => {
    const f = vi.fn(async (_u: string) => { throw new TypeError("Failed to fetch"); });
    const c = mk(undefined, async (b) => b !== API2);
    await expect(cascadeFetch(c, f as any, "/functions/v1/rx-normalize-items", { method: "POST", body: "{}" })).rejects.toThrow();
    expect(f.mock.calls.map((x) => x[0])).toEqual([`${YANDEX1}/functions/v1/rx-normalize-items`]);
  });

  it("функция только для api2 при неудачной проверке отправляется ровно один раз на api2", async () => {
    const f = vi.fn(async (_u: string) => ok());
    const c = mk(undefined, async () => false);
    const r = await cascadeFetch(c, f as any, "/functions/v1/parse-visit-protocol", { method: "POST", body: "{}" });
    expect(r.status).toBe(200);
    expect(f.mock.calls.map((x) => x[0])).toEqual([`${API2}/functions/v1/parse-visit-protocol`]);
  });

  it("глобальный отказ чтения api2 не мешает отправке на api2", async () => {
    const f = vi.fn(async (_u: string) => ok());
    const c = mk();
    c.markDown(API2, "read");
    await cascadeFetch(c, f as any, "/functions/v1/rx-normalize-items", { method: "POST", body: "{}" });
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe(`${API2}/functions/v1/rx-normalize-items`);
  });

  it("отправленная запись не повторяется после сетевой ошибки", async () => {
    const f = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    const c = mk();
    await expect(cascadeFetch(c, f as any, "/rest/v1/patient_visits", { method: "PATCH", body: "{}" })).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("одновременные отправки делят одну health-проверку", async () => {
    const resolvers: ((v: boolean) => void)[] = [];
    const resolveProbe = (v: boolean) => resolvers.forEach((r) => r(v));
    const probe = vi.fn(() => new Promise<boolean>((r) => { resolvers.push(r); }));
    const c = mk(undefined, probe);
    const f = vi.fn(async () => ok());
    const a = cascadeFetch(c, f as any, "/functions/v1/ai-chat", { method: "POST", body: "{}" });
    const b = cascadeFetch(c, f as any, "/functions/v1/ai-chat", { method: "POST", body: "{}" });
    await Promise.resolve();
    resolveProbe(true);
    await Promise.all([a, b]);
    // Маршруты проверяются параллельно, но каждый — одной общей проверкой на обе отправки.
    const perBase = new Set(probe.mock.calls.map((x: any[]) => x[0]));
    expect(probe).toHaveBeenCalledTimes(perBase.size);
    expect(f).toHaveBeenCalledTimes(2);
  });
});
