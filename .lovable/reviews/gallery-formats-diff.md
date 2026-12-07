# Точный diff: форматы и миниатюры галереи

Меняются только `src/components/gallery/galleryKinds.ts`, `src/components/gallery/GalleryEditorDialog.tsx` и `src/test/galleryHeic.test.ts`. Сетевые адреса, статьи, существующие файлы, конфигурация и зависимости не меняются.

```diff
diff --git a/src/components/gallery/galleryKinds.ts b/src/components/gallery/galleryKinds.ts
--- a/src/components/gallery/galleryKinds.ts
+++ b/src/components/gallery/galleryKinds.ts
@@ -67,12 +67,45 @@ export interface ProcessedGalleryImage {
   extension: string;
 }
 
+const GALLERY_IMAGE_MIME_RE = /^image\/(?:jpeg|jpg|png|webp|avif|gif|bmp|x-ms-bmp|svg\+xml|heic|heif)$/i;
+const GALLERY_IMAGE_EXTENSION_RE = /\.(?:jpe?g|png|webp|avif|gif|bmp|svg|heic|heif)$/i;
+
+function sourceName(source: Blob): string {
+  return typeof File !== "undefined" && source instanceof File ? source.name : "";
+}
+
+export function isSupportedGalleryImage(source: Blob): boolean {
+  const mime = source.type.toLowerCase().split(";", 1)[0];
+  return GALLERY_IMAGE_MIME_RE.test(mime) || GALLERY_IMAGE_EXTENSION_RE.test(sourceName(source));
+}
+
 export function galleryUploadFormat(source: Blob): Omit<ProcessedGalleryImage, "blob"> {
   const contentType = source.type.toLowerCase().split(";", 1)[0] || "application/octet-stream";
+  if (contentType === "image/jpg") return { contentType: "image/jpeg", extension: "jpg" };
+  if (contentType === "image/x-ms-bmp") return { contentType: "image/bmp", extension: "bmp" };
+  if (contentType === "application/octet-stream") {
+    const extension = sourceName(source).split(".").pop()?.toLowerCase();
+    const formats: Record<string, string> = {
+      jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
+      avif: "image/avif", gif: "image/gif", bmp: "image/bmp", svg: "image/svg+xml",
+    };
+    const inferredType = extension ? formats[extension] : undefined;
+    if (inferredType) return { contentType: inferredType, extension: extension === "jpeg" ? "jpg" : extension! };
+  }
   if (!contentType.startsWith("image/")) {
     return { contentType, extension: "bin" };
   }
@@ -82,8 +115,7 @@ export function galleryUploadFormat(source: Blob): Omit<ProcessedGalleryImage, "
 
 export function isHeicImage(source: Blob): boolean {
   const mime = source.type.toLowerCase().split(";", 1)[0];
-  const name = typeof File !== "undefined" && source instanceof File ? source.name : "";
-  return mime === "image/heic" || mime === "image/heif" || /\.(heic|heif)$/i.test(name);
+  return mime === "image/heic" || mime === "image/heif" || /\.(heic|heif)$/i.test(sourceName(source));
 }
diff --git a/src/components/gallery/GalleryEditorDialog.tsx b/src/components/gallery/GalleryEditorDialog.tsx
--- a/src/components/gallery/GalleryEditorDialog.tsx
+++ b/src/components/gallery/GalleryEditorDialog.tsx
@@ -26,7 +26,7 @@ import {
 } from "@dnd-kit/utilities";
 import {
   GalleryKind, GALLERY_KINDS, GALLERY_KIND_OPTIONS, KIND_SEGMENT_RE,
-  galleryUploadFormat, isHeicImage, processImageByKind,
+  galleryUploadFormat, isSupportedGalleryImage, processImageByKind,
 } from "./galleryKinds";
@@ -127,6 +127,7 @@ function SortableRow({
           style={{ objectFit: "cover", objectPosition: `${spec.x}% ${spec.y}%` }}
           onError={(e) => { (e.currentTarget as HTMLImageElement).style.opacity = "0.3"; }}
+          onLoad={(e) => { e.currentTarget.style.opacity = "1"; }}
         />
@@ -239,12 +239,9 @@ export default function GalleryEditorDialog({
 
   async function uploadOne(file: File, kind: GalleryKind): Promise<GalleryImage | null> {
     let processed = { blob: file as Blob, ...galleryUploadFormat(file) };
-    try { processed = await processImageByKind(file, kind); } catch {
-      if (isHeicImage(file)) {
-        toast.error(`${file.name}: не удалось преобразовать HEIC/HEIF`);
-        return null;
-      }
-    }
+    try { processed = await processImageByKind(file, kind); } catch {
+      toast.error(`${file.name}: не удалось прочитать изображение`);
+      return null;
+    }
@@ -261,7 +258,7 @@ export default function GalleryEditorDialog({
     setUploading(true);
     const added: GalleryImage[] = [];
     for (const f of arr) {
-      if (!f.type.startsWith("image/") && !isHeicImage(f)) { toast.error(`${f.name}: не изображение`); continue; }
+      if (!isSupportedGalleryImage(f)) { toast.error(`${f.name}: поддерживаются JPEG, PNG, WebP, AVIF, GIF, BMP, SVG и HEIC/HEIF`); continue; }
       const item = await uploadOne(f, defaultKind);
@@ -432,7 +429,7 @@ export default function GalleryEditorDialog({
               ref={fileInput}
               type="file"
-              accept="image/*"
+              accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/bmp,image/svg+xml,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.avif,.gif,.bmp,.svg,.heic,.heif"
               multiple
diff --git a/src/test/galleryHeic.test.ts b/src/test/galleryHeic.test.ts
--- a/src/test/galleryHeic.test.ts
+++ b/src/test/galleryHeic.test.ts
@@ -3,7 +3,7 @@ import { beforeEach, describe, expect, it, vi } from "vitest";
 const { heicToMock } = vi.hoisted(() => ({ heicToMock: vi.fn() }));
 vi.mock("heic-to", () => ({ heicTo: heicToMock }));
 
-import { isHeicImage, normalizeHeicImage } from "@/components/gallery/galleryKinds";
+import { galleryUploadFormat, isHeicImage, isSupportedGalleryImage, normalizeHeicImage } from "@/components/gallery/galleryKinds";
@@ -53,3 +53,42 @@ describe("HEIC/HEIF в галерее", () => {
     expect((error as Error).message).toBe("HEIC/HEIF: пустой результат преобразования");
   });
 });
+
+describe("распространённые форматы галереи", () => {
+  it.each([
+    ["photo.jpg", "image/jpeg", "image/jpeg", "jpg"],
+    ["photo.jpeg", "", "image/jpeg", "jpg"],
+    ["photo.png", "", "image/png", "png"],
+    ["photo.webp", "image/webp", "image/webp", "webp"],
+    ["photo.avif", "image/avif", "image/avif", "avif"],
+    ["photo.gif", "image/gif", "image/gif", "gif"],
+    ["photo.bmp", "image/x-ms-bmp", "image/bmp", "bmp"],
+    ["photo.svg", "image/svg+xml", "image/svg+xml", "svg"],
+    ["photo.heic", "", "application/octet-stream", "bin"],
+    ["photo.heif", "image/heif", "image/heif", "heif"],
+  ])("%s принимается и получает корректный формат", (name, mime, expectedType, expectedExtension) => {
+    const file = imageFile(name, mime);
+    expect(isSupportedGalleryImage(file)).toBe(true);
+    expect(galleryUploadFormat(file)).toEqual({ contentType: expectedType, extension: expectedExtension });
+  });
+
+  it("нормализует нестандартный MIME image/jpg", () => {
+    expect(galleryUploadFormat(imageFile("photo.bin", "image/jpg"))).toEqual({ contentType: "image/jpeg", extension: "jpg" });
+  });
+
+  it("не принимает TIFF и произвольный бинарный файл как поддерживаемое изображение", () => {
+    expect(isSupportedGalleryImage(imageFile("photo.tiff", "image/tiff"))).toBe(false);
+    expect(isSupportedGalleryImage(imageFile("document.pdf", "application/pdf"))).toBe(false);
+  });
+});
```
