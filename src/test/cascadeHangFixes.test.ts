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
