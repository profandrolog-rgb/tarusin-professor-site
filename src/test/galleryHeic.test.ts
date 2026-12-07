import { beforeEach, describe, expect, it, vi } from "vitest";

const { heicToMock } = vi.hoisted(() => ({ heicToMock: vi.fn() }));
vi.mock("heic-to", () => ({ heicTo: heicToMock }));

import { galleryUploadFormat, isHeicImage, isSupportedGalleryImage, normalizeHeicImage } from "@/components/gallery/galleryKinds";

function imageFile(name: string, type = ""): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type });
}

describe("HEIC/HEIF в галерее", () => {
  beforeEach(() => heicToMock.mockReset());

  it("распознаёт формат по MIME и по расширению при пустом MIME", () => {
    expect(isHeicImage(imageFile("photo.bin", "image/HEIC"))).toBe(true);
    expect(isHeicImage(imageFile("photo.heif"))).toBe(true);
    expect(isHeicImage(imageFile("photo.jpg", "image/jpeg"))).toBe(false);
  });

  it("не вызывает преобразование для обычного JPEG", async () => {
    const source = imageFile("photo.jpg", "image/jpeg");
    await expect(normalizeHeicImage(source)).resolves.toBe(source);
    expect(heicToMock).not.toHaveBeenCalled();
  });

  it("преобразует HEIC в JPEG перед обработкой и загрузкой", async () => {
    const converted = new Blob(["jpeg"], { type: "image/jpeg" });
    heicToMock.mockResolvedValue(converted);
    const source = imageFile("photo.heic", "image/heic");

    await expect(normalizeHeicImage(source)).resolves.toBe(converted);
    expect(heicToMock).toHaveBeenCalledWith({ blob: source, type: "image/jpeg", quality: 0.92 });
  });

  it("использует первый кадр, если конвертер вернул массив", async () => {
    const first = new Blob(["first"], { type: "image/jpeg" });
    heicToMock.mockResolvedValue([first, new Blob(["second"], { type: "image/jpeg" })]);

    await expect(normalizeHeicImage(imageFile("photo.heic"))).resolves.toBe(first);
  });

  it("не принимает пустой результат преобразования как готовое изображение", async () => {
    heicToMock.mockResolvedValue([]);

    const error = await normalizeHeicImage(imageFile("photo.heic")).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("HEIC/HEIF: пустой результат преобразования");
  });
});

describe("распространённые форматы галереи", () => {
  it.each([
    ["photo.jpg", "image/jpeg", "image/jpeg", "jpg"],
    ["photo.jpeg", "", "image/jpeg", "jpg"],
    ["photo.png", "", "image/png", "png"],
    ["photo.webp", "image/webp", "image/webp", "webp"],
    ["photo.avif", "image/avif", "image/avif", "avif"],
    ["photo.gif", "image/gif", "image/gif", "gif"],
    ["photo.bmp", "image/x-ms-bmp", "image/bmp", "bmp"],
    ["photo.svg", "image/svg+xml", "image/svg+xml", "svg"],
    ["photo.heic", "", "application/octet-stream", "bin"],
    ["photo.heif", "image/heif", "image/heif", "heif"],
  ])("%s принимается и получает корректный формат", (name, mime, expectedType, expectedExtension) => {
    const file = imageFile(name, mime);
    expect(isSupportedGalleryImage(file)).toBe(true);
    expect(galleryUploadFormat(file)).toEqual({ contentType: expectedType, extension: expectedExtension });
  });

  it("нормализует нестандартный MIME image/jpg", () => {
    expect(galleryUploadFormat(imageFile("photo.bin", "image/jpg"))).toEqual({ contentType: "image/jpeg", extension: "jpg" });
  });

  it("не принимает TIFF и произвольный бинарный файл как поддерживаемое изображение", () => {
    expect(isSupportedGalleryImage(imageFile("photo.tiff", "image/tiff"))).toBe(false);
    expect(isSupportedGalleryImage(imageFile("document.pdf", "application/pdf"))).toBe(false);
  });
});
