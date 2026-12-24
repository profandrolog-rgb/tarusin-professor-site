import { describe, it, expect, vi, beforeEach } from "vitest";
import { createReporter, isChunkErrorMessage, CHUNK_ERROR_PATTERNS, browserField, BOT_UA_RE, type LoadErrorRecord } from "@/lib/loadErrorReporter";
import { installBootWatchdog } from "@/lib/bootWatchdog";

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

  describe("bot marking", () => {
    it.each([
      ["Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", false, "bot:Googlebot Chrome 158"],
      ["Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0", false, "bot:YandexBot Chrome 108"],
      ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/156.0.0.0 Safari/537.36", false, "bot:HeadlessChrome Chrome 156"],
      ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36", true, "bot:webdriver Chrome 156"],
    ])("marks %s", (ua, wd, expected) => expect(browserField(ua, wd)).toBe(expected));

    it.each([
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 YaBrowser/26.1.0.0 Safari/537.36",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Linux; Android 14; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36",
    ])("keeps people unmarked: %s", (ua) => expect(browserField(ua, false)?.startsWith("bot:")).toBe(false));

    it("boot watchdog uses the same bot list", () => {
      expect(installBootWatchdog.toString()).toContain(BOT_UA_RE.source);
    });
  });
});
