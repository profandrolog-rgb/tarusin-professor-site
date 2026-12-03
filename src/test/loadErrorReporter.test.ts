import { describe, it, expect, vi, beforeEach } from "vitest";
import { createReporter, isChunkErrorMessage, CHUNK_ERROR_PATTERNS, type LoadErrorRecord } from "@/lib/loadErrorReporter";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("loadErrorReporter", () => {
  beforeEach(() => localStorage.clear());

  it("one record per asset_url per session", async () => {
    const send = vi.fn(async () => true);
    const r = createReporter(send);
    r.report("script", "https://tarusin.pro/assets/Cabinet-DjcZAGtM.js", "x");
    r.report("script", "https://tarusin.pro/assets/Cabinet-DjcZAGtM.js?v=2", "x");
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("no more than 10 records per session", async () => {
    const send = vi.fn(async () => true);
    const r = createReporter(send);
    for (let i = 0; i < 15; i++) r.report("script", `https://tarusin.pro/assets/F${i}-abc.js`, "x");
    await flush();
    expect(send).toHaveBeenCalledTimes(10);
  });

  it("sends no query, hash, IP or identity fields", async () => {
    window.history.pushState({}, "", "/cabinet?token=secret#frag");
    const sent: LoadErrorRecord[] = [];
    const r = createReporter(async (rec) => { sent.push(rec); return true; });
    r.report("script", "https://tarusin.pro/assets/A-1.js?sig=abc#h", "x");
    await flush();
    const rec = sent[0] as unknown as Record<string, unknown>;
    expect(rec.page_path).toBe("/cabinet");
    expect(rec.asset_url).toBe("https://tarusin.pro/assets/A-1.js");
    expect(JSON.stringify(rec)).not.toMatch(/secret|sig=|frag/);
    for (const k of ["ip", "email", "user_id"]) expect(rec).not.toHaveProperty(k);
  });

  it.each(CHUNK_ERROR_PATTERNS)("recognises chunk error text: %s", async (p) => {
    expect(isChunkErrorMessage(`${p} https://tarusin.pro/assets/X-1.js`)).toBe(true);
    const send = vi.fn(async () => true);
    expect(createReporter(send).reportChunkError(new Error(`${p} /assets/X-1.js`))).toBe(true);
  });

  it("ignores unrelated errors", () => {
    expect(createReporter(async () => true).reportChunkError(new Error("TypeError: foo"))).toBe(false);
  });

  it("stores failed send and delivers it on next open", async () => {
    const r1 = createReporter(async () => false);
    r1.report("script", "https://tarusin.pro/assets/B-1.js", "x");
    await flush();
    const send = vi.fn(async () => true);
    await createReporter(send).flushPending();
    expect(send).toHaveBeenCalledTimes(1);
    await createReporter(send).flushPending();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
