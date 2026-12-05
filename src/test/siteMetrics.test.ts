import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyLinkGoal,
  createSiteMetricsTracker,
  installSiteLinkTracking,
  isPublicAnalyticsPath,
  trackGoal,
  type SiteGoal,
} from "@/lib/siteMetrics";

const flags = () => window as unknown as Record<string, boolean>;
const mocks = () => window as unknown as { ym?: ReturnType<typeof vi.fn>; gtag?: ReturnType<typeof vi.fn> };

describe("site metrics privacy and SPA page views", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
    document.title = "Публичная страница";
    mocks().ym = vi.fn();
    mocks().gtag = vi.fn();
  });

  afterEach(() => {
    delete mocks().ym;
    delete mocks().gtag;
    document.body.innerHTML = "";
  });

  it.each([
    "/admin",
    "/admin/patients/123",
    "/cabinet",
    "/p/hash",
    "/portal",
    "/parent/patients/123/metabolic-map",
    "/s/hash",
    "/auth",
    "/.lovable/oauth/consent",
  ])("does not send or initialize collection for closed path %s", (pathname) => {
    window.history.replaceState({}, "", pathname);
    createSiteMetricsTracker().trackLocation(pathname);

    expect(isPublicAnalyticsPath(pathname)).toBe(false);
    expect(mocks().ym).not.toHaveBeenCalled();
    expect(mocks().gtag).not.toHaveBeenCalled();
    expect(flags()["ga-disable-G-5M2VCL4QN5"]).toBe(true);
    expect(flags()["disableYaCounter107724120"]).toBe(true);
  });

  it("keeps /en public", () => {
    window.history.replaceState({}, "", "/en");
    createSiteMetricsTracker().trackLocation("/en", "English page");

    expect(isPublicAnalyticsPath("/en")).toBe(true);
    expect(mocks().gtag).toHaveBeenCalledWith("event", "page_view", {
      page_location: "http://localhost:3000/en",
      page_path: "/en",
      page_title: "English page",
    });
  });

  it("does not duplicate the first page view and tracks the next SPA route once", () => {
    const tracker = createSiteMetricsTracker();
    tracker.trackLocation("/", "Главная");
    tracker.trackLocation("/", "Главная");

    expect(mocks().ym).not.toHaveBeenCalled();
    expect(mocks().gtag).toHaveBeenCalledTimes(1);

    tracker.trackLocation("/contacts", "Контакты");
    expect(mocks().ym).toHaveBeenCalledTimes(1);
    expect(mocks().ym).toHaveBeenCalledWith(107724120, "hit", "http://localhost:3000/contacts", {
      referer: "http://localhost:3000/",
      title: "Контакты",
    });
    expect(mocks().gtag).toHaveBeenCalledTimes(2);
  });

  it("stops collection on a closed SPA route and resumes on return", () => {
    const tracker = createSiteMetricsTracker();
    tracker.trackLocation("/", "Главная");
    tracker.trackLocation("/admin", "Пациент");
    expect(flags()["ga-disable-G-5M2VCL4QN5"]).toBe(true);
    expect(flags()["disableYaCounter107724120"]).toBe(true);
    expect(mocks().gtag).toHaveBeenCalledTimes(1);

    tracker.trackLocation("/reviews", "Отзывы");
    expect(flags()["ga-disable-G-5M2VCL4QN5"]).toBe(false);
    expect(flags()["disableYaCounter107724120"]).toBe(false);
    expect(mocks().ym).toHaveBeenCalledWith(107724120, "hit", "http://localhost:3000/reviews", {
      referer: "http://localhost:3000/",
      title: "Отзывы",
    });
    expect(mocks().gtag).toHaveBeenCalledTimes(2);
  });

  it("never puts query tokens into page views", () => {
    window.history.replaceState({}, "", "/?token=secret");
    const tracker = createSiteMetricsTracker();
    tracker.trackLocation("/?token=secret", "Главная");
    tracker.trackLocation("/contacts?access_token=secret", "Контакты");

    for (const call of [...mocks().ym!.mock.calls, ...mocks().gtag!.mock.calls]) {
      expect(JSON.stringify(call)).not.toContain("secret");
    }
  });
});

describe("site goals", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/contacts?token=secret");
    mocks().ym = vi.fn();
    mocks().gtag = vi.fn();
  });

  afterEach(() => {
    delete mocks().ym;
    delete mocks().gtag;
  });

  it("sends a goal to both systems with only public path and form type", () => {
    trackGoal("consultation_submit", {
      form: "contacts_page",
      name: "Имя пациента",
      email: "patient@example.test",
      token: "secret",
    });

    const payload = { page: "/contacts", form: "contacts_page" };
    expect(mocks().ym).toHaveBeenCalledWith(107724120, "reachGoal", "consultation_submit", payload);
    expect(mocks().gtag).toHaveBeenCalledWith("event", "consultation_submit", payload);
  });

  it("does not send goals from closed sections", () => {
    window.history.replaceState({}, "", "/admin");
    trackGoal("lead_submit", { form: "admin" });
    expect(mocks().ym).not.toHaveBeenCalled();
    expect(mocks().gtag).not.toHaveBeenCalled();
  });

  it("does not fail without ym or gtag", () => {
    delete mocks().ym;
    delete mocks().gtag;
    expect(() => trackGoal("click_phone")).not.toThrow();
  });
});

describe("delegated link goals", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
    mocks().ym = vi.fn();
    mocks().gtag = vi.fn();
  });

  afterEach(() => {
    delete mocks().ym;
    delete mocks().gtag;
    document.body.innerHTML = "";
  });

  it.each([
    ["tel:+74953030000", "click_phone"],
    ["https://t.me/Professor_DI", "click_telegram"],
    ["https://wa.me/79778075544", "click_whatsapp"],
    ["https://max.ru/professor", "click_max"],
    ["mailto:info@example.test", "click_email"],
    ["https://www.youtube.com/@tarusindi", "click_youtube"],
  ] as const)("recognizes %s through the document listener", (href, goal) => {
    const remove = installSiteLinkTracking();
    document.body.innerHTML = `<a id="goal-link" href="${href}"><span id="goal-text">Открыть</span></a>`;
    document.getElementById("goal-link")!.addEventListener("click", (event) => event.preventDefault());
    document.getElementById("goal-text")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    expect(mocks().ym).toHaveBeenCalledWith(107724120, "reachGoal", goal, { page: "/" });
    remove();
  });

  it("ignores ordinary links", () => {
    expect(classifyLinkGoal("/contacts", "http://localhost:3000")).toBeNull();
  });

  it.each([
    ["https://telegram.me/professor", "click_telegram"],
    ["https://api.whatsapp.com/send", "click_whatsapp"],
    ["https://youtu.be/video", "click_youtube"],
  ] as const)("classifies %s", (href, goal: SiteGoal) => {
    expect(classifyLinkGoal(href, "http://localhost:3000")).toBe(goal);
  });
});

describe("index.html counter bootstrap", () => {
  const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8");

  it("blocks both counters on the same closed-path expression", () => {
    expect(html).toContain("/^\\/(?:admin|cabinet|p|portal|parent|s|auth|\\.lovable)(?:\\/|$)/");
    expect(html.match(/!window\.__TARUSIN_ANALYTICS_CLOSED__/g)).toHaveLength(2);
    expect(html).toContain('window["ga-disable-G-5M2VCL4QN5"] = analyticsClosed');
    expect(html).toContain('window["disableYaCounter107724120"] = analyticsClosed');
  });

  it("disables GA automatic page views and has no unconditional noscript hit", () => {
    expect(html).toContain("send_page_view: false");
    expect(html).not.toContain("mc.yandex.ru/watch/107724120");
  });
});
