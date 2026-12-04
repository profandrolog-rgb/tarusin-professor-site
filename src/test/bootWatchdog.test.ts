import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOT_HOSTS, installBootWatchdog } from "@/lib/bootWatchdog";
import { YANDEX1, YANDEX2 } from "@/lib/cascadeRoutes";

const PK = "tarusin:pending-load-errors";
type W = Window & { __TARUSIN_BOOTED__?: boolean };

function setHost(host: string) {
  Object.defineProperty(window, "location", { configurable: true, value: new URL(`https://${host}/for-parents/x?q=1#h`) });
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("boot watchdog", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const orig = window.location;
  beforeEach(() => {
    localStorage.clear();
    delete (window as W).__TARUSIN_BOOTED__;
    document.head.innerHTML = '<script type="module" src="/assets/app-AbC.js?v=1"></script>';
    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    setHost("tarusin.pro");
  });
  let stop: (() => void) | undefined;
  afterEach(() => { stop?.(); vi.useRealTimers(); vi.unstubAllGlobals(); Object.defineProperty(window, "location", { configurable: true, value: orig }); });

  const install = () => (stop = installBootWatchdog({ key: "pk", hosts: BOOT_HOSTS, timeoutMs: 20000 }));

  it("gateway hosts match cascadeRoutes", () => {
    expect(BOOT_HOSTS).toEqual(["tarusin.pro", "www.tarusin.pro", new URL(YANDEX1).hostname, new URL(YANDEX2).hostname]);
  });

  it("timeout without flag sends one record", () => {
    vi.useFakeTimers(); install(); vi.advanceTimersByTime(20001);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://tarusin.pro/rest/v1/client_load_errors");
    expect(init.headers.apikey).toBe("pk");
    const rec = JSON.parse(init.body);
    expect(rec).toMatchObject({ page_path: "/for-parents/x", error_kind: "script", message: "entry boot timeout 20s", is_signed_in: false });
    expect(rec.asset_url).toMatch(/\/assets\/app-AbC\.js$/);
    expect(Object.keys(rec).sort()).toEqual(["asset_url", "browser", "effective_type", "error_kind", "is_signed_in", "message", "page_path", "time_zone"]);
  });

  it("flag set → no record", () => {
    vi.useFakeTimers(); install(); (window as W).__TARUSIN_BOOTED__ = true; vi.advanceTimersByTime(20001);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("script error → kind script", () => {
    install();
    const s = document.createElement("script"); s.src = "/assets/app-x.js"; document.head.appendChild(s);
    s.dispatchEvent(new Event("error"));
    const rec = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(rec.error_kind).toBe("script");
    expect(rec.asset_url).toMatch(/^https?:\/\/[^/]+\/assets\/app-x\.js$/);
  });

  it("failed fetch → pending", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    install();
    const s = document.createElement("script"); s.src = "/assets/app-y.js"; document.head.appendChild(s);
    s.dispatchEvent(new Event("error")); await flush();
    const list = JSON.parse(localStorage.getItem(PK) || "[]");
    expect(list).toHaveLength(1);
    expect(list[0].asset_url).toMatch(/\/assets\/app-y\.js$/);
  });

  it("non-production host → no send", () => {
    setHost("id-preview--x.lovable.app"); vi.useFakeTimers(); install(); vi.advanceTimersByTime(20001);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
