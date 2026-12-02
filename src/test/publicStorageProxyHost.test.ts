import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { storage: { from: () => ({}) } } }));

const realLocation = window.location;
const setHost = (hostname: string) => {
  Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, hostname, port: "", search: "" } });
};

describe("публичные файлы по хосту", () => {
  afterEach(() => Object.defineProperty(window, "location", { configurable: true, value: realLocation }));

  it("боевой tarusin.pro: картинка → Яндекс 1, прочий публичный файл → api3", async () => {
    setHost("tarusin.pro");
    const { proxyPublicStorageUrl } = await import("@/lib/installStoragePublicUrlProxy");
    expect(proxyPublicStorageUrl("https://api2.tarusin.pro/storage/v1/render/image/public/m/p.png?width=480"))
      .toBe("https://d5drtco5eisaooth8hcj.ql6wied2.apigw.yandexcloud.net/storage/v1/render/image/public/m/p.png?width=480");
    expect(proxyPublicStorageUrl("https://api2.tarusin.pro/storage/v1/object/public/m/doc.pdf"))
      .toBe("https://api3.tarusin.pro/storage/v1/object/public/m/doc.pdf");
  });

  it("боевой tarusin.pro → подпись и приватные ссылки", async () => {
    setHost("tarusin.pro");
    const { proxyPublicStorageUrl, proxySignedStorageUrl } = await import("@/lib/installStoragePublicUrlProxy");
    expect(proxySignedStorageUrl("https://api2.tarusin.pro/storage/v1/object/sign/b/x.pdf?token=t"))
      .toBe("https://api3.tarusin.pro/storage/v1/object/sign/b/x.pdf?token=t");
    expect(proxyPublicStorageUrl("https://api2.tarusin.pro/storage/v1/object/media/private.zip"))
      .toBe("https://api2.tarusin.pro/storage/v1/object/media/private.zip");
  });

  it("preview → прежний api2, подписанные ссылки не меняются", async () => {
    setHost("id-preview--x.lovable.app");
    const { proxyPublicStorageUrl, proxySignedStorageUrl } = await import("@/lib/installStoragePublicUrlProxy");
    expect(proxyPublicStorageUrl("https://api3.tarusin.pro/storage/v1/object/public/media/a.png"))
      .toBe("https://api2.tarusin.pro/storage/v1/object/public/media/a.png");
    const signed = "https://api2.tarusin.pro/storage/v1/object/sign/b/x.pdf?token=t";
    expect(proxySignedStorageUrl(signed)).toBe(signed);
  });
});
