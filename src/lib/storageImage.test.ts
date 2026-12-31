import { describe, expect, it } from "vitest";
import { galleryPreviewUrl } from "./storageImage";

const BASE = "https://example.supabase.co/storage/v1/object/public/disease-media/article-images/";

describe("galleryPreviewUrl", () => {
  it("не меняет SVG и GIF", () => {
    for (const ext of ["svg", "gif"]) {
      const url = `${BASE}photo-surgery-1.${ext}`;
      expect(galleryPreviewUrl(url, `photo-surgery-1.${ext}`, 900)).toBe(url);
    }
  });

  it("оставляет оригинал для УЗИ и инфографики на публичной странице", () => {
    for (const kind of ["ultrasound", "infographic"]) {
      const filename = `photo-${kind}-1.png`;
      const url = `${BASE}${filename}`;
      expect(galleryPreviewUrl(url, filename, 900)).toBe(url);
    }
  });

  it("использует quality=90 для default", () => {
    expect(galleryPreviewUrl(`${BASE}photo-default-1.png`, "photo-default-1.png", 900)).toBe(
      "https://api2.tarusin.pro/storage/v1/render/image/public/disease-media/article-images/photo-default-1.png?width=900&quality=90",
    );
  });

  it("использует quality=85 для surgery и ширину одиночного фото", () => {
    expect(galleryPreviewUrl(`${BASE}photo-surgery-1.png`, "photo-surgery-1.png", 1600)).toBe(
      "https://api2.tarusin.pro/storage/v1/render/image/public/disease-media/article-images/photo-surgery-1.png?width=1600&quality=85",
    );
  });

  it("использует лёгкие 200 px для иконок редактора, включая защищённые типы", () => {
    expect(galleryPreviewUrl(`${BASE}photo-surgery-1.png`, "photo-surgery-1.png", 200, true)).toContain(
      "?width=200&quality=70",
    );
    expect(galleryPreviewUrl(`${BASE}photo-ultrasound-1.png`, "photo-ultrasound-1.png", 200, true)).toContain(
      "?width=200&quality=80",
    );
  });

  it("не меняет ссылку вне Supabase Storage", () => {
    const url = "https://cdn.example.test/photo-surgery-1.png";
    expect(galleryPreviewUrl(url, "photo-surgery-1.png", 900)).toBe(url);
  });

  it("пропускает render/image через существующий proxyPublicStorageUrl", () => {
    const url = galleryPreviewUrl(`${BASE}photo-anatomy-1.png`, "photo-anatomy-1.png", 900);
    expect(url).toBe(
      "https://api2.tarusin.pro/storage/v1/render/image/public/disease-media/article-images/photo-anatomy-1.png?width=900&quality=85",
    );
  });
});
