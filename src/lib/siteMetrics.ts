export const YANDEX_COUNTER_ID = 107724120;
export const GA_MEASUREMENT_ID = "G-5M2VCL4QN5";

// /en намеренно отсутствует: это публичная английская версия сайта.
export const CLOSED_ANALYTICS_PATH = /^\/(?:admin|cabinet|p|portal|parent|s|auth|\.lovable)(?:\/|$)/;

export type SiteGoal =
  | "consultation_submit"
  | "lead_submit"
  | "click_phone"
  | "click_telegram"
  | "click_whatsapp"
  | "click_max"
  | "click_email"
  | "click_youtube"
  | "click_booking";

type AnalyticsWindow = Window & {
  ym?: (...args: unknown[]) => void;
  gtag?: (...args: unknown[]) => void;
  __TARUSIN_ANALYTICS_CLOSED__?: boolean;
};

const asAnalyticsWindow = (win: Window) => win as AnalyticsWindow;
const asFlags = (win: Window) => win as unknown as Record<string, unknown>;
const pathnameOnly = (pathname: string) => pathname.split(/[?#]/, 1)[0] || "/";

export const isPublicAnalyticsPath = (pathname: string) =>
  !CLOSED_ANALYTICS_PATH.test(pathnameOnly(pathname));

export function setAnalyticsCollectionDisabled(win: Window, disabled: boolean) {
  asAnalyticsWindow(win).__TARUSIN_ANALYTICS_CLOSED__ = disabled;
  asFlags(win)[`ga-disable-${GA_MEASUREMENT_ID}`] = disabled;
  asFlags(win)[`disableYaCounter${YANDEX_COUNTER_ID}`] = disabled;
}

function safeYm(win: Window, ...args: unknown[]) {
  try {
    asAnalyticsWindow(win).ym?.(...args);
  } catch {
    // Блокировщики и частично загруженный счётчик не должны ломать сайт.
  }
}

function safeGtag(win: Window, ...args: unknown[]) {
  try {
    asAnalyticsWindow(win).gtag?.(...args);
  } catch {
    // Блокировщики и частично загруженный счётчик не должны ломать сайт.
  }
}

export function createSiteMetricsTracker(win: Window = window) {
  let hasPublicPage = false;
  let lastTrackedPath: string | undefined;
  let previousPublicUrl: string | undefined;

  return {
    trackLocation(pathname: string, title = win.document.title) {
      const pagePath = pathnameOnly(pathname);
      const isPublic = isPublicAnalyticsPath(pagePath);
      setAnalyticsCollectionDisabled(win, !isPublic);
      if (!isPublic) {
        lastTrackedPath = undefined;
        return;
      }
      if (pagePath === lastTrackedPath) return;

      const pageLocation = `${win.location.origin}${pagePath}`;
      if (hasPublicPage) {
        safeYm(win, YANDEX_COUNTER_ID, "hit", pageLocation, {
          referer: previousPublicUrl ?? "",
          title,
        });
      }
      // Первый hit Метрики отправляет init в index.html. GA настроен с
      // send_page_view:false, поэтому его первый просмотр отправляем здесь.
      safeGtag(win, "event", "page_view", {
        page_location: pageLocation,
        page_path: pagePath,
        page_title: title,
      });

      hasPublicPage = true;
      lastTrackedPath = pagePath;
      previousPublicUrl = pageLocation;
    },
  };
}

export function trackGoal(name: SiteGoal, params: Record<string, unknown> = {}) {
  const pagePath = pathnameOnly(window.location.pathname);
  if (!isPublicAnalyticsPath(pagePath)) return;

  const payload: Record<string, string> = { page: pagePath };
  if (typeof params.form === "string") payload.form = params.form;

  safeYm(window, YANDEX_COUNTER_ID, "reachGoal", name, payload);
  safeGtag(window, "event", name, payload);
}

const isHost = (hostname: string, domain: string) =>
  hostname === domain || hostname.endsWith(`.${domain}`);

export function classifyLinkGoal(href: string, baseUrl: string): SiteGoal | null {
  const value = href.trim().toLowerCase();
  if (value.startsWith("tel:")) return "click_phone";
  if (value.startsWith("mailto:")) return "click_email";
  if (value.startsWith("tg:")) return "click_telegram";
  if (value.startsWith("whatsapp:")) return "click_whatsapp";
  if (value.startsWith("max:")) return "click_max";

  try {
    const hostname = new URL(href, baseUrl).hostname.toLowerCase();
    if (isHost(hostname, "t.me") || isHost(hostname, "telegram.me") || isHost(hostname, "telegram.org")) {
      return "click_telegram";
    }
    if (isHost(hostname, "wa.me") || isHost(hostname, "whatsapp.com")) return "click_whatsapp";
    if (isHost(hostname, "max.ru") || isHost(hostname, "maxmessenger.ru")) return "click_max";
    if (isHost(hostname, "youtube.com") || isHost(hostname, "youtu.be") || isHost(hostname, "youtube-nocookie.com")) {
      return "click_youtube";
    }
  } catch {
    return null;
  }
  return null;
}

export function installSiteLinkTracking(doc: Document = document) {
  const onClick = (event: MouseEvent) => {
    const target = event.target as { closest?: (selector: string) => Element | null } | null;
    const anchor = target?.closest?.("a[href]");
    const href = anchor?.getAttribute("href");
    if (!href) return;

    const baseUrl = doc.defaultView?.location.origin ?? window.location.origin;
    const goal = classifyLinkGoal(href, baseUrl);
    if (goal) trackGoal(goal);
  };

  doc.addEventListener("click", onClick);
  return () => doc.removeEventListener("click", onClick);
}
