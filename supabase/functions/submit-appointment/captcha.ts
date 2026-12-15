const allowedHosts = new Set([
  "tarusin.pro", "www.tarusin.pro", "tarusin-professor-site.lovable.app",
  "id-preview--916ade1a-4d84-4ea3-9e8f-55c484246550.lovable.app",
  "d5d084paseorkfneq44h.7qsg961h.apigw.yandexcloud.net",
  "d5drtco5eisaooth8hcj.ql6wied2.apigw.yandexcloud.net",
]);
export function captchaAccepted(result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  const value = result as { status?: unknown; host?: unknown };
  return value.status === "ok" && typeof value.host === "string" && allowedHosts.has(value.host.toLowerCase());
}
