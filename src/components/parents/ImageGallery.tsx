import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { handleGalleryPreviewError, handleStorageImgError, publicStorageUrl } from "@/lib/storageFallback";
import { galleryPreviewUrl } from "@/lib/storageImage";
import { AnnotationOverlay, useAnnotationsMap } from "@/components/annotations/AnnotationOverlay";
import ClinicalCurtain, { getClinicalAcknowledgedCookie } from "@/components/gallery/ClinicalCurtain";
import { useOptionalAuth } from "@/hooks/useAuth";
import { splitFilenameCrop, parseCropToken, cropStyles, type CropSpec } from "@/lib/gallery/cropSpec";

interface Props {
  caption: string;
  files: string[];
}

interface Item {
  filename: string;
  caption: string;
  /** Индивидуальное кадрирование фото (null — стандартный кадр 4:3). */
  crop: CropSpec | null;
}

const FOLDER = "article-images";
const BUCKET = "disease-media";
function publicUrl(filename: string) {
  return publicStorageUrl(BUCKET, `${FOLDER}/${filename}`) || "";
}

// Parses entries like:  `name.jpg` or `name.jpg@crop=50,30,1.2,cover,4x3 "подпись"`
function parseEntry(raw: string): Item {
  const s = raw.trim();
  const m = s.match(/^(\S+)\s+["'“”]([\s\S]*)["'“”]\s*$/);
  if (m) {
    const { filename, crop } = splitFilenameCrop(m[1]);
    return { filename, crop: parseCropToken(crop), caption: m[2].replace(/["'“”]/g, "").trim() };
  }
  const sp = s.indexOf(" ");
  if (sp > 0) {
    const { filename, crop } = splitFilenameCrop(s.slice(0, sp));
    return {
      filename,
      crop: parseCropToken(crop),
      caption: s.slice(sp + 1).replace(/["'“”]/g, "").trim(),
    };
  }
  const bare = splitFilenameCrop(s);
  return { filename: bare.filename, crop: parseCropToken(bare.crop), caption: "" };
}

const ImageGallery = ({ caption, files }: Props) => {
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  // Служебные записи: `cols=N` — фото в ряд, `clinical=restricted` — медицинская шторка.
  const { items, cols, restricted } = useMemo<{ items: Item[]; cols: number | null; restricted: boolean }>(() => {
    const parsed = files.map(parseEntry);
    let c: number | null = null;
    let n = false;
    const rest: Item[] = [];
    const seen = new Set<string>();
    for (const it of parsed) {
      const m = it.filename.match(/^cols\s*=\s*([1-6])$/i);
      if (m) { c = Number(m[1]); continue; }
      if (/^(?:clinical\s*=\s*restricted|nsfw\s*=\s*(?:1|true|yes))$/i.test(it.filename)) { n = true; continue; }
      if (!it.filename) continue;
      const key = it.filename.toLowerCase();
      if (seen.has(key)) continue; // защита от дублей → «лишних пустых слотов»
      seen.add(key);
      rest.push(it);
    }
    return { items: rest, cols: c, restricted: n };
  }, [files]);

  // Шторка снята, если галерея открытая либо медицинское предупреждение уже принято.
  // Админ и редактор работают с галереями по существу — шторка их не блокирует.
  const auth = useOptionalAuth();
  const isStaff = !!(auth?.isAdmin || auth?.isEditor);
  const [unlocked, setUnlocked] = useState(!restricted);
  useEffect(() => {
    setUnlocked(!restricted || isStaff || getClinicalAcknowledgedCookie());
  }, [restricted, isStaff]);
  const locked = restricted && !unlocked;

  useEffect(() => {
    if (locked && lightboxIdx !== null) setLightboxIdx(null);
  }, [locked, lightboxIdx]);

  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxIdx(null);
      if (e.key === "ArrowLeft") setLightboxIdx((i) => (i === null ? null : Math.max(0, i - 1)));
      if (e.key === "ArrowRight")
        setLightboxIdx((i) => (i === null ? null : Math.min(items.length - 1, i + 1)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxIdx, items.length]);

  const isSingle = items.length === 1;

  // Слой разметки (стрелки/овалы/подписи), сохранённый в редакторе аннотаций.
  const annotations = useAnnotationsMap(items.map((it) => it.filename), {
    bucket: BUCKET,
    folder: FOLDER,
  });


  const photoCaptionStyle: React.CSSProperties = {
    fontSize: "clamp(10px, 2.6vw, 13px)",
    lineHeight: 1.25,
    color: "#666",
    fontStyle: "italic",
    textAlign: "center",
    marginTop: 6,
    marginBottom: 2,
    paddingInline: 2,
    overflowWrap: "anywhere",
    hyphens: "auto",
  };

  const watermarkStyle: React.CSSProperties = {
    position: "absolute",
    right: 12,
    bottom: 12,
    fontSize: 13,
    fontWeight: 600,
    color: "rgba(255, 255, 255, 0.7)",
    textShadow: "0 1px 3px rgba(0,0,0,0.5)",
    pointerEvents: "none",
    userSelect: "none",
    letterSpacing: 0.2,
  };

  const noContextMenu = (e: React.MouseEvent) => e.preventDefault();
  const noDragStart = (e: React.DragEvent) => e.preventDefault();

  const isInfographic = (filename: string) => /-infographic-/i.test(filename);
  const isPatientFull = (filename: string) => /-patient-full-/i.test(filename);
  // Высота карточки вертикального фото (рост 9:16). Ширина = высота * 9/16.
  const PATIENT_FULL_H = 500;
  const PATIENT_FULL_W = Math.round((PATIENT_FULL_H * 9) / 16); // ~281px

  return (
    <figure
      className="my-8 not-prose select-none max-w-full overflow-x-visible"
      style={{ userSelect: "none" }}
    >
      {caption && (
        <h4 className="text-base md:text-lg font-semibold mb-3" style={{ color: "#1B4F8A" }}>
          {caption}
        </h4>
      )}
      <div className={locked ? "relative min-h-[280px]" : "relative"}>
      <div
        className={locked ? "pointer-events-none select-none" : "transition-[filter] duration-500"}
        style={locked ? { filter: "blur(26px) saturate(0.85)", transform: "scale(1.02)" } : undefined}
        aria-hidden={locked}
      >
      {isSingle ? (
        (() => {
          const single = items[0];
          const single_patientFull = isPatientFull(single.filename);
          const singleCrop = single.crop;
          const cropped = cropStyles(singleCrop);
          const wrapperClass = single_patientFull && !singleCrop
            ? "mx-auto"
            : "max-w-[860px] mx-auto w-full";
          const wrapperStyle: React.CSSProperties = single_patientFull && !singleCrop
            ? { width: PATIENT_FULL_W, maxWidth: "100%" }
            : {};
          const imgStyle: React.CSSProperties = singleCrop
            ? { maxWidth: "100%", ...cropped.image }
            : single_patientFull
            ? {
                maxWidth: "100%",
                width: "auto",
                height: PATIENT_FULL_H,
                maxHeight: "70vh",
                objectFit: "contain",
                display: "block",
                margin: "0 auto",
              }
            : {
                maxWidth: "100%",
                width: "100%",
                height: "auto",
                objectFit: "contain",
                display: "block",
              };
          return (
            <div className={wrapperClass} style={wrapperStyle}>
              <button
                type="button"
                onClick={() => setLightboxIdx(0)}
                className={`relative block w-full rounded-lg border border-border hover:opacity-95 transition bg-background${
                  singleCrop ? " overflow-hidden" : ""
                }`}
                style={singleCrop ? cropped.frame : undefined}
              >
                <img
                  src={galleryPreviewUrl(publicUrl(single.filename), single.filename, 1600)}
                  alt={single.caption || caption || "Фото 1"}
                  loading={locked ? "lazy" : "eager"}
                  decoding="async"
                  style={imgStyle}
                  draggable={false}
                  onDragStart={noDragStart}
                  onContextMenu={noContextMenu}
                  onError={(e) => handleGalleryPreviewError(e, publicUrl(single.filename))}
                />
                <AnnotationOverlay
                  doc={annotations[single.filename]}
                  fit={singleCrop?.fit === "cover" ? "cover" : "contain"}
                />
                <span style={watermarkStyle}>tarusin.pro</span>
              </button>
              {single.caption && (
                <figcaption style={photoCaptionStyle}>{single.caption}</figcaption>
              )}
            </div>
          );
        })()
      ) : (
        <div
          className="flex flex-wrap justify-center gap-3"
          style={cols ? ({ ["--cols" as any]: String(cols) } as React.CSSProperties) : undefined}
        >
          {items.map((it, i) => {
            const patientFull = isPatientFull(it.filename);
            const crop = it.crop;
            const cropped = cropStyles(crop);
            const colClass = cols
              ? "basis-[calc((100%-(var(--cols)-1)*0.75rem)/var(--cols))] max-w-[calc((100%-(var(--cols)-1)*0.75rem)/var(--cols))]"
              : "basis-[calc(33.333%-0.5rem)] max-w-[calc(33.333%-0.5rem)]";
            const itemClass = patientFull && !cols && !crop ? "shrink-0" : colClass;
            const itemStyle: React.CSSProperties = patientFull && !cols && !crop
              ? { width: PATIENT_FULL_W, maxWidth: "100%" }
              : {};
            // Фото с индивидуальным кадром показываем строго по его настройкам,
            // игнорируя автоматические правила (инфографика, «в рост»).
            const useFreeFlow = crop ? crop.fit === "contain" || !cropped.frame.aspectRatio : isInfographic(it.filename);

            return (
            <div key={it.filename + i} className={itemClass} style={itemStyle}>
              {useFreeFlow ? (
                <button
                  type="button"
                  onClick={() => setLightboxIdx(i)}
                  className="relative block w-full rounded-lg border border-border hover:opacity-95 transition bg-background overflow-hidden"
                  style={crop ? cropped.frame : undefined}
                >
                  <img
                    src={galleryPreviewUrl(publicUrl(it.filename), it.filename, 900)}
                    alt={it.caption || caption || `Фото ${i + 1}`}
                    loading={locked || i >= 3 ? "lazy" : "eager"}
                    decoding="async"
                    style={crop ? { maxWidth: "100%", ...cropped.image } : {
                      maxWidth: "100%",
                      width: "100%",
                      height: "auto",
                      objectFit: "contain",
                      display: "block",
                    }}
                    draggable={false}
                    onDragStart={noDragStart}
                    onContextMenu={noContextMenu}
                    onError={(e) => handleGalleryPreviewError(e, publicUrl(it.filename))}
                  />
                  <AnnotationOverlay doc={annotations[it.filename]} fit="contain" />
                  <span style={watermarkStyle}>tarusin.pro</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setLightboxIdx(i)}
                  className="relative block w-full overflow-hidden rounded-lg border border-border hover:opacity-95 transition"
                  style={crop
                    ? cropped.frame
                    : { aspectRatio: patientFull ? "9 / 16" : "4 / 3", height: patientFull && !cols ? PATIENT_FULL_H : undefined }}
                >
                  <img
                    src={galleryPreviewUrl(publicUrl(it.filename), it.filename, 900)}
                    alt={it.caption || caption || `Фото ${i + 1}`}
                    loading={locked || i >= 3 ? "lazy" : "eager"}
                    decoding="async"
                    className={crop ? undefined : "w-full h-full object-cover"}
                    style={crop ? { maxWidth: "100%", ...cropped.image } : { maxWidth: "100%", height: "100%" }}
                    draggable={false}
                    onDragStart={noDragStart}
                    onContextMenu={noContextMenu}
                    onError={(e) => handleGalleryPreviewError(e, publicUrl(it.filename))}
                  />
                  <AnnotationOverlay doc={annotations[it.filename]} fit="cover" />
                  <span style={watermarkStyle}>tarusin.pro</span>
                </button>
              )}
              {it.caption && (
                <figcaption style={photoCaptionStyle}>{it.caption}</figcaption>
              )}
            </div>
            );
          })}
        </div>
      )}
      </div>
      {locked && <ClinicalCurtain onConfirm={() => setUnlocked(true)} />}
      </div>

      {lightboxIdx !== null && !locked && (
        <div
          className="fixed inset-0 z-[100] bg-black/90 flex items-center justify-center p-4 select-none"
          style={{ userSelect: "none" }}
          onClick={() => setLightboxIdx(null)}
          onContextMenu={noContextMenu}
        >
          <button
            type="button"
            className="absolute top-4 right-4 text-white p-2 hover:bg-white/10 rounded-full"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxIdx(null);
            }}
            aria-label="Закрыть"
          >
            <X className="w-7 h-7" />
          </button>
          {items.length > 1 && lightboxIdx > 0 && (
            <button
              type="button"
              className="absolute left-4 text-white p-2 hover:bg-white/10 rounded-full"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxIdx((i) => (i === null ? null : Math.max(0, i - 1)));
              }}
              aria-label="Назад"
            >
              <ChevronLeft className="w-8 h-8" />
            </button>
          )}
          {items.length > 1 && lightboxIdx < items.length - 1 && (
            <button
              type="button"
              className="absolute right-4 text-white p-2 hover:bg-white/10 rounded-full"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxIdx((i) => (i === null ? null : Math.min(items.length - 1, i + 1)));
              }}
              aria-label="Вперёд"
            >
              <ChevronRight className="w-8 h-8" />
            </button>
          )}
          <div
            className="relative max-w-full max-h-full flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={publicUrl(items[lightboxIdx].filename)}
              alt={items[lightboxIdx].caption || caption || `Фото ${lightboxIdx + 1}`}
              className="max-w-full max-h-[90vh] object-contain"
              draggable={false}
              onDragStart={noDragStart}
              onContextMenu={noContextMenu}
              onError={handleStorageImgError}
            />
            <AnnotationOverlay doc={annotations[items[lightboxIdx].filename]} fit="contain" />
            <span style={watermarkStyle}>tarusin.pro</span>
          </div>
          {items[lightboxIdx].caption && (
            <div
              className="absolute bottom-0 left-0 right-0 px-6 py-4 text-center pointer-events-none"
              style={{
                background: "linear-gradient(to top, rgba(0,0,0,0.85), rgba(0,0,0,0))",
                color: "#fff",
                fontSize: 14,
              }}
            >
              {items[lightboxIdx].caption}
            </div>
          )}
        </div>
      )}
    </figure>
  );
};

export default ImageGallery;
