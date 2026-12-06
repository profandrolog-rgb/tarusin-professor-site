import { afterEach, describe, expect, it, vi } from "vitest";
import { API2, YANDEX1, YANDEX2, CascadeTimeoutError, cascadeFetch, createCascade } from "@/lib/cascadeRoutes";

afterEach(() => vi.useRealTimers());

function delayed(delay: number, status = 200) {
  return vi.fn<typeof fetch>((_input, init) => new Promise<Response>((resolve, reject) => {
    const signal = init?.signal;
    const abort = () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(new Response("{}", { status })); }, delay);
    if (signal?.aborted) abort(); else signal?.addEventListener("abort", abort, { once: true });
  }));
}

describe("долгие серверные функции", () => {
  it("функция, ответившая через 60 с, не обрывается и отправляется один раз", async () => {
    vi.useFakeTimers();
    const f = delayed(60_000);
    const r = cascadeFetch(createCascade({ probe: async () => true }), f, "/functions/v1/parse-visit-protocol", { method: "POST", body: "{}" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await r).status).toBe(200);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("собственный таймаут не помечает маршрут упавшим", async () => {
    vi.useFakeTimers();
    const c = createCascade({ probe: async () => true });
    const r = cascadeFetch(c, delayed(31_000), "/rest/v1/patient_visits", { method: "PATCH", body: "{}" });
    const rejected = expect(r).rejects.toBeInstanceOf(CascadeTimeoutError);
    await vi.advanceTimersByTimeAsync(30_000);
    await rejected;
    expect(c.isDown(API2, "send")).toBe(false);
  });

  it("сетевой сбой по-прежнему помечает маршрут упавшим", async () => {
    const c = createCascade({ probe: async () => true });
    const f = vi.fn<typeof fetch>(async () => { throw new TypeError("Failed to fetch"); });
    await expect(cascadeFetch(c, f, "/rest/v1/patients", { method: "POST", body: "{}" })).rejects.toThrow();
    expect(c.isDown(API2, "send")).toBe(true);
  });
});

describe("выбор маршрута перед записью", () => {
  it("обновление токена не ждёт проверок маршрутов", async () => {
    const probe = vi.fn(async () => true);
    const f = vi.fn<typeof fetch>(async () => new Response("{}"));
    await cascadeFetch(createCascade({ probe }), f, "/auth/v1/token?grant_type=refresh_token", { method: "POST", body: "{}" });
    expect(probe).not.toHaveBeenCalled();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("если первый маршрут прошёл проверку, медленные проверки остальных не ждём", async () => {
    vi.useFakeTimers();
    const probe = vi.fn((b: string) => new Promise<boolean>((res) => setTimeout(() => res(true), b === API2 ? 50 : 2_500)));
    const f = vi.fn<typeof fetch>(async () => new Response("{}"));
    const r = cascadeFetch(createCascade({ probe }), f, "/rest/v1/ai_messages", { method: "POST", body: "{}" });
    await vi.advanceTimersByTimeAsync(60);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0][0])).toContain(API2);
    await r;
  });

  it("если первый маршрут не прошёл проверку — берётся следующий по приоритету", async () => {
    const probe = vi.fn(async (b: string) => b !== API2);
    const f = vi.fn<typeof fetch>(async () => new Response("{}"));
    await cascadeFetch(createCascade({ probe }), f, "/rest/v1/ai_messages", { method: "POST", body: "{}" });
    expect(String(f.mock.calls[0][0])).toContain(YANDEX1);
    expect(String(f.mock.calls[0][0])).not.toContain(YANDEX2);
  });
});

describe("вход и обновление сессии при недоступном первом маршруте", () => {
  it("быстрый сетевой отказ первого маршрута — одна повторная отправка на следующий", async () => {
    const probe = vi.fn(async () => true);
    const f = vi.fn<typeof fetch>(async (input) => {
      if (String(input).startsWith(API2)) throw new TypeError("Failed to fetch");
      return new Response("{}");
    });
    const c = createCascade({ probe });
    const r = await cascadeFetch(c, f, "/auth/v1/token?grant_type=password", { method: "POST", body: "{}" });
    expect(r.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
    expect(String(f.mock.calls[1][0])).toContain(YANDEX1);
    expect(probe).not.toHaveBeenCalled();
    expect(c.isDown(API2, "send")).toBe(true);
  });

  it("медленный отказ запроса токена не повторяется", async () => {
    let t = 0;
    const f = vi.fn<typeof fetch>(async () => { t += 5_000; throw new TypeError("Failed to fetch"); });
    const c = createCascade({ probe: async () => true, now: () => t });
    await expect(cascadeFetch(c, f, "/auth/v1/token?grant_type=refresh_token", { method: "POST", body: "{}" })).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("обычная запись при сетевом отказе по-прежнему не повторяется", async () => {
    const f = vi.fn<typeof fetch>(async () => { throw new TypeError("Failed to fetch"); });
    await expect(cascadeFetch(createCascade({ probe: async () => true }), f, "/rest/v1/patient_visits", { method: "PATCH", body: "{}" })).rejects.toThrow();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("ответ 400 (неверный пароль) не повторяется", async () => {
    const f = vi.fn<typeof fetch>(async () => new Response("{}", { status: 400 }));
    const r = await cascadeFetch(createCascade({ probe: async () => true }), f, "/auth/v1/token?grant_type=password", { method: "POST", body: "{}" });
    expect(r.status).toBe(400);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("потоковые ИИ-функции на боевом сайте", () => {
  it("api3 проверяется заново и выбирается, даже если был помечен недоступным", async () => {
    const { API3, productionSupports } = await import("@/lib/cascadeRoutes");
    const probe = vi.fn(async () => true);
    const c = createCascade({ bases: [YANDEX1, YANDEX2, API3, API2], supports: productionSupports, probe });
    c.markDown(API3, "send");
    const f = vi.fn<typeof fetch>(async () => new Response("{}"));
    await cascadeFetch(c, f, "/functions/v1/orchestrate-article", { method: "POST", body: "{}" });
    expect(String(f.mock.calls[0][0])).toContain(API3);
    expect(probe).toHaveBeenCalledWith(API3);
  });

  it("если api3 не прошёл свежую проверку — запасной маршрут", async () => {
    const { API3, productionSupports } = await import("@/lib/cascadeRoutes");
    const probe = vi.fn(async (b: string) => b !== API3);
    const c = createCascade({ bases: [YANDEX1, YANDEX2, API3, API2], supports: productionSupports, probe });
    const f = vi.fn<typeof fetch>(async () => new Response("{}"));
    await cascadeFetch(c, f, "/functions/v1/clean-dictation", { method: "POST", body: "{}" });
    expect(String(f.mock.calls[0][0])).toContain(YANDEX1);
  });
});
