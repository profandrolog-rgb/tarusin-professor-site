import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const A2 = "https://api2.tarusin.pro";
const A3 = "https://api3.tarusin.pro";

/**
 * Перехват fetch тестируем на «живом» модуле с подменёнными env,
 * поэтому импорт динамический и модульный кэш сбрасывается перед каждым тестом.
 */
async function installWithEnv() {
  vi.resetModules();
  vi.stubEnv("VITE_SUPABASE_PROXY_URL", A2);
  vi.stubEnv("VITE_SUPABASE_URL", A3);
  vi.stubEnv("VITE_BACKEND_WRITE_URL", A2);
  vi.stubEnv("VITE_BACKEND_ALT_URL", A3);
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "anon-key");
  delete (window as any).__backendFailoverInstalled;
  const mod = await import("@/lib/backendFailover");
  const rm = await import("@/lib/backendRouteManager");
  mod.installBackendFailover();
  return rm.routeManager;
}

let original: typeof window.fetch;

beforeEach(() => {
  original = window.fetch;
});

afterEach(() => {
  window.fetch = original;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

function res(status: number, body = "{}") {
  return new Response(body, { status, headers: { "content-type": "application/json" } });
}

describe("backend failover fetch", () => {
  it("один повтор GET при сетевой ошибке и переключение на запасной маршрут", async () => {
    const calls: string[] = [];
    window.fetch = vi.fn(async (input: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (!url.includes('/auth/v1/health')) calls.push(url);
      if (url.startsWith(A2)) throw new TypeError("Failed to fetch");
      return res(200, "[]");
    }) as any;

    const rm = await installWithEnv();
    const r = await window.fetch(`${A2}/rest/v1/videos`);
    expect(r.status).toBe(200);
    expect(calls).toEqual([`${A2}/rest/v1/videos`, `${A3}/rest/v1/videos`]);
    expect(rm.getActive()).toBe(A3);
  });

  it("один повтор GET при 502 (и не больше)", async () => {
    const calls: string[] = [];
    window.fetch = vi.fn(async (input: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (!url.includes('/auth/v1/health')) calls.push(url);
      return res(502);
    }) as any;

    await installWithEnv();
    const r = await window.fetch(`${A2}/rest/v1/videos`);
    expect(r.status).toBe(502);
    expect(calls).toHaveLength(2);
  });

  it("направляет запись (POST) через api2 и не повторяет её", async () => {
    const calls: string[] = [];
    window.fetch = vi.fn(async (input: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (!url.includes('/auth/v1/health')) calls.push(url);
      throw new TypeError("Failed to fetch");
    }) as any;

    await installWithEnv();
    await expect(
      window.fetch(`${A3}/rest/v1/patient_visits`, { method: "POST", body: "{}" }),
    ).rejects.toThrow();
    expect(calls).toEqual([`${A2}/rest/v1/patient_visits`]);
  });

  it("после сетевого отказа api2 следующая запись идёт на резерв, без повтора и дублей", async () => {
    const calls: string[] = [];
    window.fetch = vi.fn(async (input: any, init?: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes('/auth/v1/health')) return res(200);
      calls.push(`${init?.method || "GET"} ${url}`);
      if (url.startsWith(A2)) throw new TypeError("Failed to fetch");
      return res(201);
    }) as any;

    const rm = await installWithEnv();
    await rm.probeNow();
    await expect(window.fetch(`${A2}/rest/v1/patient_visits`, { method: "POST", body: "{}" })).rejects.toThrow();
    expect(rm.getActive()).toBe(A3);
    const r = await window.fetch(`${A2}/storage/v1/object/disease-media/x.jpg`, { method: "POST", body: "img" });
    expect(r.status).toBe(201);
    expect(calls).toEqual([
      `POST ${A2}/rest/v1/patient_visits`,
      `POST ${A3}/storage/v1/object/disease-media/x.jpg`,
    ]);
  });

  it("4xx на чтении не переключает на резерв", async () => {
    const calls: string[] = [];
    window.fetch = vi.fn(async (input: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (!url.includes('/auth/v1/health')) calls.push(url);
      return res(404);
    }) as any;
    const rm = await installWithEnv();
    const r = await window.fetch(`${A2}/storage/v1/object/public/disease-media/a.jpg`);
    expect(r.status).toBe(404);
    expect(calls).toHaveLength(1);
    expect(rm.getActive()).toBe(A2);
  });

  it("чтение по таймауту 8 с api2 повторяется через резерв", async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    window.fetch = vi.fn((input: any, init?: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes('/auth/v1/health')) return Promise.resolve(res(200));
      calls.push(url);
      if (url.startsWith(A2)) {
        return new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("timeout", "AbortError")));
        });
      }
      return Promise.resolve(res(200, "[]"));
    }) as any;
    const rm = await installWithEnv();
    const p = window.fetch(`${A2}/rest/v1/videos`);
    await vi.advanceTimersByTimeAsync(8000);
    const r = await p;
    vi.useRealTimers();
    expect(r.status).toBe(200);
    expect(calls).toEqual([`${A2}/rest/v1/videos`, `${A3}/rest/v1/videos`]);
    expect(rm.getActive()).toBe(A3);
  });

  it("направляет вызов Edge Function через api2", async () => {
    const calls: string[] = [];
    window.fetch = vi.fn(async (input: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (!url.includes("/auth/v1/health")) calls.push(url);
      return res(200, '{"ok":true}');
    }) as any;

    await installWithEnv();
    const r = await window.fetch(`${A3}/functions/v1/ai-chat`, {
      method: "POST",
      body: "{}",
    });

    expect(r.status).toBe(200);
    expect(calls).toEqual([`${A2}/functions/v1/ai-chat`]);
  });

  it("направляет авторизацию через api2, а не напрямую на api3", async () => {
    const calls: string[] = [];
    window.fetch = vi.fn(async (input: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (!url.includes("/auth/v1/health")) calls.push(url);
      return res(400, '{"error_code":"invalid_credentials"}');
    }) as any;

    await installWithEnv();
    const r = await window.fetch(`${A3}/auth/v1/token?grant_type=password`, {
      method: "POST",
      body: "{}",
    });

    expect(r.status).toBe(400);
    expect(calls).toEqual([`${A2}/auth/v1/token?grant_type=password`]);
  });

  it("направляет загрузку файлов через api2, а не напрямую на api3", async () => {
    const calls: string[] = [];
    window.fetch = vi.fn(async (input: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (!url.includes("/auth/v1/health")) calls.push(url);
      return res(200, '{"Key":"team-photos/photo.jpg"}');
    }) as any;

    await installWithEnv();
    const r = await window.fetch(`${A3}/storage/v1/object/team-photos/photo.jpg`, {
      method: "POST",
      body: new Blob(["image"]),
    });

    expect(r.status).toBe(200);
    expect(calls).toEqual([`${A2}/storage/v1/object/team-photos/photo.jpg`]);
  });

  it("401 не считается отказом маршрута и не вызывает повтор", async () => {
    const calls: string[] = [];
    window.fetch = vi.fn(async (input: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (!url.includes('/auth/v1/health')) calls.push(url);
      return res(401, '{"message":"unauthorized"}');
    }) as any;

    const rm = await installWithEnv();
    const r = await window.fetch(`${A2}/rest/v1/videos`);
    expect(r.status).toBe(401);
    expect(calls).toHaveLength(1);
    expect(rm.getActive()).toBe(A2);
  });

  it("переписывает прямой *.supabase.co на активный маршрут", async () => {
    const calls: string[] = [];
    window.fetch = vi.fn(async (input: any) => {
      const u = typeof input === "string" ? input : input.url;
      if (!u.includes('/auth/v1/health')) calls.push(u);
      return res(200, "[]");
    }) as any;

    vi.stubEnv("VITE_SUPABASE_PROJECT_ID", "bpbwkizvvythqotcyfii");
    await installWithEnv();
    await window.fetch("https://bpbwkizvvythqotcyfii.supabase.co/rest/v1/videos");
    expect(calls[0]).toBe(`${A2}/rest/v1/videos`);
  });
});
