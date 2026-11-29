# Предварительная загрузка фото и видео — согласование

## Что изменится
Сразу после открытия страницы фото галерей и обложки начинают загружаться; видео заранее получают источник и начинают накопление буфера без воспроизведения звука. При нажатии Play открывается тот же плеер с сохранённым буфером, а не новая копия. При закрытии воспроизведение останавливается. Медицинское видео не подгружается до принятия шторки.

Это сокращает ожидание, но не гарантирует нулевую задержку: скорость сети и объём файлов остаются существенными, а браузер сам решает, сколько загружать при preload=auto. Страница с большим количеством роликов расходует больше трафика. Полные видео не копируются в JavaScript-память. Формат, порядок, подписи, маркеры и настройки галерей не меняются. Редакторские миниатюры и защищённый раздел /videos не затрагиваются.

Файлы: ImageGallery.tsx (только начало загрузки), VideoGallery.tsx (буфер и повторное использование плеера), VideoGallery.test.tsx (2 проверки), AGENTS.md (техническая запись). Никаких серверных правок, зависимостей или изменения опубликованных статей.

После согласования проверю реальными сетевыми запросами загрузку до нажатия, сохранение буфера при открытии плеера, остановку при закрытии и отсутствие подгрузки закрытого видео. Эти правки пока НЕ применены.

## Точный diff

```diff
--- a/src/components/parents/ImageGallery.tsx
+++ b/src/components/parents/ImageGallery.tsx
@@ -198,7 +198,7 @@
                 <img
                   src={publicUrl(single.filename)}
                   alt={single.caption || caption || "Фото 1"}
-                  loading="lazy"
+                  loading={locked ? "lazy" : "eager"}
                   style={imgStyle}
                   draggable={false}
                   onDragStart={noDragStart}
@@ -249,7 +249,7 @@
                   <img
                     src={publicUrl(it.filename)}
                     alt={it.caption || caption || `Фото ${i + 1}`}
-                    loading="lazy"
+                    loading={locked ? "lazy" : "eager"}
                     style={crop ? { maxWidth: "100%", ...cropped.image } : {
                       maxWidth: "100%",
                       width: "100%",
@@ -277,7 +277,7 @@
                   <img
                     src={publicUrl(it.filename)}
                     alt={it.caption || caption || `Фото ${i + 1}`}
-                    loading="lazy"
+                    loading={locked ? "lazy" : "eager"}
                     className={crop ? undefined : "w-full h-full object-cover"}
                     style={crop ? { maxWidth: "100%", ...cropped.image } : { maxWidth: "100%", height: "100%" }}
                     draggable={false}
--- a/src/components/parents/VideoGallery.tsx
+++ b/src/components/parents/VideoGallery.tsx
@@ -1,4 +1,4 @@
-import { useEffect, useMemo, useState } from "react";
+import { useEffect, useMemo, useRef, useState } from "react";
 import { Film, Play, X } from "lucide-react";
 import ClinicalCurtain, { getClinicalAcknowledgedCookie } from "@/components/gallery/ClinicalCurtain";
 import { useOptionalAuth } from "@/hooks/useAuth";
@@ -65,6 +65,37 @@
     setUnlocked(!options.restricted || isStaff || getClinicalAcknowledgedCookie());
   }, [options.restricted, isStaff]);
   const locked = options.restricted && !unlocked;
+  const [preloaded, setPreloaded] = useState<Record<string, string>>({});
+  const videoElements = useRef(new Map<number, HTMLVideoElement>());
+  const mediaKey = (entry: VideoGalleryEntry) => `${entry.cloud}:${entry.key}`;
+
+  // Подготовка начинается с открытия страницы, но не обходит медицинскую шторку.
+  useEffect(() => {
+    if (locked) return;
+    let alive = true;
+    for (const entry of entries) {
+      const key = mediaKey(entry);
+      const source = isDirectVideoUrl(entry.key)
+        ? Promise.resolve(entry.key)
+        : resolveVideoSrc({ cloud: entry.cloud, key: entry.key });
+      void source.then((url) => {
+        if (alive) setPreloaded((previous) => ({ ...previous, [key]: url }));
+      }).catch(() => { /* Ошибка показывается при выборе этого видео. */ });
+    }
+    return () => { alive = false; };
+  }, [entries, locked]);
+
+  // Используем тот же плеер и уже загруженный буфер, а не создаём новый при клике.
+  useEffect(() => {
+    for (const [index, video] of videoElements.current) {
+      if (!locked && player?.index === index) {
+        void video.play().catch(() => { /* Доступна обычная кнопка воспроизведения. */ });
+      } else {
+        video.pause();
+      }
+    }
+  }, [player, preloaded, locked]);
+
 
   useEffect(() => {
     if (locked && player) setPlayer(null);
@@ -153,7 +184,7 @@
                     <img
                       src={entry.poster}
                       alt={entry.caption || caption || `Видео ${i + 1}`}
-                      loading="lazy"
+                      loading={locked ? "lazy" : "eager"}
                       className="w-full h-full object-cover"
                       draggable={false}
                       onDragStart={noDragStart}
@@ -179,10 +210,10 @@
         {locked && <ClinicalCurtain onConfirm={() => setUnlocked(true)} />}
       </div>
 
-      {player && !locked && (
+      {!locked && (
         <div
           className={
-            options.mode === "overlay"
+            !player ? "hidden" : options.mode === "overlay"
               ? "fixed inset-0 z-[100] bg-black flex items-center justify-center select-none"
               : "fixed inset-0 z-[100] bg-black/90 flex items-center justify-center p-4 select-none"
           }
@@ -220,13 +251,18 @@
                 {error}
               </span>
             )}
-            {src && current && (
+            {entries.map((entry, index) => (
               <video
-                key={src}
-                src={src}
-                poster={current.poster || undefined}
+                key={`${mediaKey(entry)}:${index}`}
+                ref={(video) => {
+                  if (video) videoElements.current.set(index, video);
+                  else videoElements.current.delete(index);
+                }}
+                src={preloaded[mediaKey(entry)] || (player?.index === index ? src : undefined)}
+                hidden={player?.index !== index}
+                preload="auto"
+                poster={entry.poster || undefined}
                 controls
-                autoPlay
                 playsInline
                 controlsList="nodownload"
                 disablePictureInPicture
@@ -237,10 +273,10 @@
                 }
                 onContextMenu={noContextMenu}
                 onEnded={() => {
-                  if (player.autoCloseOnEnd) closePlayer();
+                  if (player?.index === index && player.autoCloseOnEnd) closePlayer();
                 }}
               />
-            )}
+            ))}
           </div>
 
           {(current?.caption || caption) && (
--- a/src/components/parents/VideoGallery.test.tsx
+++ b/src/components/parents/VideoGallery.test.tsx
@@ -1,4 +1,4 @@
-import { describe, expect, it, vi } from "vitest";
+import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
 import { fireEvent, render, screen } from "@testing-library/react";
 import VideoGallery from "./VideoGallery";
 import { runtimeBackendBase } from "@/lib/backendEndpoints";
@@ -19,6 +19,12 @@
     },
   },
 }));
+
+beforeEach(() => {
+  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
+  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
+});
+afterEach(() => vi.restoreAllMocks());
 
 const entry = (key: string, caption = ""): VideoGalleryEntry => ({
   key,
@@ -101,3 +107,24 @@
     });
   });
 });
+
+
+describe("VideoGallery — предварительная загрузка", () => {
+  it("начинает загрузку открытой галереи до нажатия и использует тот же плеер", async () => {
+    const { container } = render(
+      <VideoGallery caption="Проверка" entries={[entry("article-videos/prebuffer.mp4")]} options={options()} />,
+    );
+    await vi.waitFor(() => expect(container.querySelector("video")?.getAttribute("src")).toContain("operation=stream"));
+    const prepared = container.querySelector("video");
+    expect(prepared?.preload).toBe("auto");
+    fireEvent.click(screen.getByRole("button", { name: /Открыть видео 1/i }));
+    expect(container.querySelector("video")).toBe(prepared);
+  });
+
+  it("не подгружает закрытое медицинское видео до согласия", () => {
+    const { container } = render(
+      <VideoGallery caption="Закрытая" entries={[entry("article-videos/restricted-prebuffer.mp4")]} options={options({ restricted: true })} />,
+    );
+    expect(container.querySelector("video")).toBeNull();
+  });
+});
--- a/AGENTS.md
+++ b/AGENTS.md
@@ -13,3 +13,4 @@
 - Keep remote-browser readiness checks in a manual, read-only GitHub Actions workflow sharing the Minsk deployment queue, so inspection cannot install services or overlap deployment.
 - Treat prerendered disease articles as the first frame; refresh saved content on opening and tab return, skipping open editors and overlapping reads to keep published text current without losing drafts.
 - Resolve Yandex article videos to a stable streaming URL through the existing video function; keep signatures server-side and forward single byte ranges so stored gallery keys and seeking remain compatible.
+- Prebuffer article-gallery videos in persistent media elements only after the clinical curtain permits viewing; reuse those elements for playback to retain their buffers.
```
