import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const invoke = vi.fn();
  return { invoke, functions: { invoke } as any, startAiTask: vi.fn() };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: mocks.functions } }));
vi.mock("@/lib/aiActivity", () => ({
  startAiTask: mocks.startAiTask,
  labelForEndpoint: (endpoint: string) => endpoint,
}));

const okResponse = () => ({
  ok: true,
  status: 200,
  statusText: "OK",
  headers: { get: () => "application/json" },
}) as unknown as Response;

let originalFetch: typeof window.fetch;

beforeEach(() => {
  vi.resetModules();
  originalFetch = window.fetch;
  mocks.invoke.mockReset();
  mocks.invoke.mockResolvedValue({ data: { ok: true }, error: null });
  mocks.functions.invoke = mocks.invoke;
  delete mocks.functions.__aiActivityWrapped;
  mocks.startAiTask.mockReset();
  mocks.startAiTask.mockReturnValue({ progress: vi.fn(), success: vi.fn(), fail: vi.fn() });
  window.fetch = vi.fn().mockResolvedValue(okResponse()) as any;
});

afterEach(() => {
  window.fetch = originalFetch;
});

describe("Тихие служебные запросы видеогалереи", () => {
  it("не создаёт задачи для загрузки, статусов и очереди article-video-signurl", async () => {
    const { installAiActivityHooks } = await import("@/lib/installAiActivityHooks");
    installAiActivityHooks();

    await window.fetch("https://example.test/functions/v1/article-video-signurl?operation=stream_status");
    await mocks.functions.invoke("article-video-signurl", { body: { operation: "stream_enqueue" } });

    expect(mocks.startAiTask).not.toHaveBeenCalled();
    expect(mocks.invoke).toHaveBeenCalledWith("article-video-signurl", { body: { operation: "stream_enqueue" } });
  });

  it("настоящий AI-запрос по-прежнему попадает в плашку", async () => {
    const { installAiActivityHooks } = await import("@/lib/installAiActivityHooks");
    installAiActivityHooks();

    await window.fetch("https://example.test/functions/v1/ai-chat");

    expect(mocks.startAiTask).toHaveBeenCalledTimes(1);
  });
});
