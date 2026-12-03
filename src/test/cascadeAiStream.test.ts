import { afterEach, describe, expect, it, vi } from "vitest";
import { cascadeFetch, createCascade } from "@/lib/cascadeRoutes";

const makeCascade = () => createCascade({ probe: async () => true, disabled: () => new Set() });

function delayedResponse(delay: number) {
  return vi.fn<typeof fetch>((_input, init) => new Promise<Response>((resolve, reject) => {
    const signal = init?.signal;
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve(new Response("data: test\n\n", { headers: { "Content-Type": "text/event-stream" } }));
    }, delay);
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  }));
}

afterEach(() => vi.useRealTimers());

describe("ожидание ИИ-потока без повторной отправки", () => {
  it.each(["ai-chat", "ai-council"])("%s принимает ответ после 30 секунд ровно одной отправкой", async (name) => {
    vi.useFakeTimers();
    const fetcher = delayedResponse(31_000);
    const response = cascadeFetch(makeCascade(), fetcher, `/functions/v1/${name}`, { method: "POST", body: "{}" });
    await vi.advanceTimersByTimeAsync(31_000);
    expect((await response).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("явная остановка отменяет ИИ-запрос без повтора", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetcher = delayedResponse(31_000);
    const response = cascadeFetch(makeCascade(), fetcher, "/functions/v1/ai-chat", { method: "POST", body: "{}", signal: controller.signal });
    const rejected = expect(response).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    await rejected;
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["/rest/v1/ai_messages", "/functions/v1/ai-chat-extra"])("%s сохраняет ограничение 30 секунд и одну отправку", async (path) => {
    vi.useFakeTimers();
    const fetcher = delayedResponse(31_000);
    const response = cascadeFetch(makeCascade(), fetcher, path, { method: "POST", body: "{}" });
    const rejected = expect(response).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(30_000);
    await rejected;
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});