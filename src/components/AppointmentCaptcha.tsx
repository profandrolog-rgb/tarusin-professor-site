import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { supabase } from "@/integrations/supabase/client";

type CaptchaApi = {
  render(container: HTMLElement, options: { sitekey: string; hl: string; callback(token: string): void }): number;
  subscribe(id: number, event: string, callback: () => void): () => void;
  destroy(id: number): void;
};
const captchaWindow = () => window as Window & { smartCaptcha?: CaptchaApi; appointmentCaptchaReady?: () => void };
let scriptPromise: Promise<CaptchaApi> | undefined;
function loadCaptcha(): Promise<CaptchaApi> {
  if (captchaWindow().smartCaptcha) return Promise.resolve(captchaWindow().smartCaptcha!);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => { clearTimeout(timer); script.remove(); delete captchaWindow().appointmentCaptchaReady; scriptPromise = undefined; reject(new Error("captcha_unavailable")); };
    const timer = window.setTimeout(fail, 15000);
    captchaWindow().appointmentCaptchaReady = () => {
      if (!captchaWindow().smartCaptcha) { fail(); return; }
      clearTimeout(timer);
      delete captchaWindow().appointmentCaptchaReady;
      resolve(captchaWindow().smartCaptcha!);
    };
    script.src = "https://smartcaptcha.cloud.yandex.ru/captcha.js?render=onload&onload=appointmentCaptchaReady";
    script.async = true;
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export default function AppointmentCaptcha({ onToken, resetKey }: { onToken(token: string): void; resetKey: number }) {
  const { i18n } = useTranslation();
  const language = i18n.language.startsWith("en") ? "en" : "ru";
  const container = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);
  callback.current = onToken;
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let api: CaptchaApi | undefined;
    let id: number | undefined;
    const unsubscribe: (() => void)[] = [];
    callback.current("");
    setFailed(false);
    const invalidate = () => { if (!cancelled) callback.current(""); };
    const fail = () => { if (!cancelled) { invalidate(); setFailed(true); } };
    async function mount() {
      try {
        const { data, error } = await supabase.functions.invoke("submit-appointment", { body: { action: "config" } });
        if (error || typeof data?.sitekey !== "string" || !data.sitekey) throw new Error("captcha_config");
        api = await loadCaptcha();
        if (cancelled || !container.current) return;
        id = api.render(container.current, { sitekey: data.sitekey, hl: language, callback: token => { if (!cancelled) { setFailed(false); callback.current(token); } } });
        unsubscribe.push(api.subscribe(id, "token-expired", invalidate), api.subscribe(id, "network-error", fail), api.subscribe(id, "javascript-error", fail));
      } catch { fail(); }
    }
    void mount();
    return () => { cancelled = true; unsubscribe.forEach(fn => fn()); if (id !== undefined) api?.destroy(id); };
  }, [language, resetKey, retry]);
  return <div>
    <div ref={container} style={{ minHeight: 100 }} />
    {failed && <div role="alert" className="text-sm text-destructive">
      <p>{language === "en" ? "Verification is unavailable. Please retry or book by phone." : "Проверка недоступна. Повторите попытку или запишитесь по телефону."}</p>
      <button type="button" className="underline" onClick={() => setRetry(value => value + 1)}>{language === "en" ? "Retry verification" : "Повторить проверку"}</button>
    </div>}
  </div>;
}
