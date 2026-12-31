import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Loader2, Trash2, Upload, FolderInput, GripVertical, Crop, PenLine } from "lucide-react";
import ImageCropDialog from "./ImageCropDialog";
import { parseCropToken, formatCropToken, cropStyles, DEFAULT_CROP } from "@/lib/gallery/cropSpec";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { handleGalleryPreviewError, publicStorageUrl } from "@/lib/storageFallback";
import { galleryPreviewUrl } from "@/lib/storageImage";
import {
  DndContext, closestCenter, PointerSensor, KeyboardSensor,
  useSensor, useSensors, type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext, arrayMove, verticalListSortingStrategy,
  sortableKeyboardCoordinates, useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  GalleryKind, GALLERY_KINDS, GALLERY_KIND_OPTIONS, KIND_SEGMENT_RE,
  galleryUploadFormat, isSupportedGalleryImage, processImageByKind,
} from "./galleryKinds";
import { reportLoadError } from "@/lib/reportLoadError";
import { filterUnusedImages } from "@/lib/gallery/sharedGalleries";

const ImageAnnotator = lazy(() => import("@/components/annotations/ImageAnnotator"));

export interface GalleryImage {
  id: string;
  filename: string;
  caption: string;
  kind: GalleryKind;
  /** Токен кадрирования `crop=x,y,zoom,fit,ratio` — пусто, если кадр стандартный. */
  crop?: string;
}

export interface PickMaterialItem {
  filename: string;
  caption?: string;
  kind?: GalleryKind;
}

export interface GalleryEditorDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Бакет Supabase Storage. */
  bucket: string;
  /** Папка внутри бакета. */
  folder: string;
  /** Slug статьи/обзора — используется в имени файла. */
  ownerSlug: string;
  /** Статья, открытая в редакторе: её сохранённый текст не мешает стереть убранный файл. */
  articleId?: string;
  /** Начальная подпись галереи. */
  initialCaption: string;
  /** Начальный список изображений. */
  initialImages: GalleryImage[];
  /** Сколько фото в ряд (null — авто, 3 на десктопе). */
  initialCols?: number | null;
  /** Клиническая шторка 18+. */
  initialRestricted?: boolean;
  /** Вызывается при нажатии «Сохранить». */
  onSave: (data: {
    caption: string;
    images: GalleryImage[];
    cols: number | null;
    restricted: boolean;
  }) => void;
  /** Заголовок диалога (по умолчанию «Галерея изображений»). */
  title?: string;
  /** Текст кнопки подтверждения (по умолчанию «Сохранить»). */
  submitLabel?: string;
  /** Опциональная секция «Взять из материалов» для обзоров. */
  onOpenPicker?: () => void;
}

function safeSlugPart(slug: string): string {
  return (slug || "gallery")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "gallery";
}

function SortableRow({
  im, renaming, onKind, onCaption, onCrop, onAnnotate, onRemove, publicUrl, thumbUrl, thumbOriginalUrl,
}: {
  im: GalleryImage;
  renaming: boolean;
  onKind: (v: GalleryKind) => void;
  onCaption: (v: string) => void;
  onCrop: (token: string) => void;
  onAnnotate: () => void;
  onRemove: () => void;
  publicUrl: (name: string) => string;
  thumbUrl: string;
  thumbOriginalUrl: string;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: im.id });
  const [cropOpen, setCropOpen] = useState(false);
  const spec = parseCropToken(im.crop) || DEFAULT_CROP;
  const thumb = cropStyles(spec);
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };
  return (
    <div ref={setNodeRef} style={style} className="flex items-center gap-2 border rounded p-2 bg-background">
      <button
        type="button"
        className="cursor-grab touch-none text-muted-foreground hover:text-foreground shrink-0"
        title="Перетащить"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="w-4 h-4" />
      </button>
      <div className="w-16 h-16 rounded shrink-0 bg-muted overflow-hidden">
        <img
          src={thumbUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="w-full h-full"
          style={{ objectFit: "cover", objectPosition: `${spec.x}% ${spec.y}%` }}
          onError={(e) => {
            handleGalleryPreviewError(e, thumbOriginalUrl);
            if (e.currentTarget.dataset.fallbackApplied) e.currentTarget.style.opacity = "0.3";
          }}
          onLoad={(e) => { e.currentTarget.style.opacity = "1"; }}
        />
      </div>
      <div className="flex-1 min-w-0 space-y-1">
        <Input
          value={im.caption}
          onChange={(e) => onCaption(e.target.value)}
          placeholder="Подпись к фото"
          className="h-8"
        />
        <div className="flex items-center gap-2 flex-wrap">
          <Select
            value={im.kind}
            onValueChange={(v) => onKind(v as GalleryKind)}
            disabled={renaming}
          >
            <SelectTrigger className="h-8 w-56 text-xs">
              {renaming
                ? <span className="flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />переименование…</span>
                : <SelectValue />}
            </SelectTrigger>
            <SelectContent>
              {GALLERY_KIND_OPTIONS.map((k) => (
                <SelectItem key={k} value={k}>{GALLERY_KINDS[k].label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant={im.crop ? "secondary" : "outline"}
            className="h-8 text-xs"
            onClick={() => setCropOpen(true)}
          >
            <Crop className="w-3.5 h-3.5 mr-1" />
            {im.crop ? "Кадр настроен" : "Кадрировать"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={onAnnotate}
            title="Добавить стрелки, овалы и подписи"
          >
            <PenLine className="w-3.5 h-3.5 mr-1" />
            Аннотировать
          </Button>
          <Badge variant="outline" className="text-[10px] font-mono truncate max-w-[200px]">
            {im.filename}
          </Badge>
        </div>
      </div>
      <Button variant="ghost" size="sm" onClick={onRemove} disabled={renaming}>
        <Trash2 className="w-4 h-4 text-destructive" />
      </Button>
      <ImageCropDialog
        open={cropOpen}
        onOpenChange={setCropOpen}
        src={publicUrl(im.filename)}
        value={spec}
        onSave={(next) => onCrop(formatCropToken(next))}
      />
    </div>
  );
}

export default function GalleryEditorDialog({
  open, onOpenChange, bucket, folder, ownerSlug, articleId,
  initialCaption, initialImages, onSave,
  initialCols = null,
  initialRestricted = false,
  title = "Галерея изображений",
  submitLabel = "Сохранить",
  onOpenPicker,
}: GalleryEditorDialogProps) {
  const publicUrl = (filename: string) => {
    return publicStorageUrl(bucket, `${folder}/${filename}`) || "";
  };
  // Пока новое имя не создано (копия делается при «Сохранить»), миниатюра
  // показывает существующий файл, а не пустую ссылку.
  const previewUrl = (im: GalleryImage) =>
    publicUrl(pendingMoves.current.get(im.id)?.from || im.filename);

  const [caption, setCaption] = useState(initialCaption);
  const [images, setImages] = useState<GalleryImage[]>(initialImages);
  const [cols, setCols] = useState<number | null>(initialCols);
  const [restricted, setRestricted] = useState<boolean>(initialRestricted);
  const [uploading, setUploading] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [defaultKind, setDefaultKind] = useState<GalleryKind>("default");
  const [annotatingFile, setAnnotatingFile] = useState<string | null>(null);
  // Файлы, убранные из галереи: удаляем из хранилища только после сохранения.
  const [pendingRemovals, setPendingRemovals] = useState<string[]>([]);
  // Переименование также откладываем: отмена/ошибка сохранения статьи не
  // должна оставлять маркер со ссылкой на отсутствующий объект.
  const pendingMoves = useRef(new Map<string, { from: string; to: string }>());
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setCaption(initialCaption);
      setImages(initialImages);
      setCols(initialCols);
      setRestricted(initialRestricted);
      setDragOver(false);
      setPendingRemovals([]);
      pendingMoves.current.clear();
    }
  }, [open, initialCaption, initialImages, initialCols, initialRestricted]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function uploadOne(file: File, kind: GalleryKind): Promise<GalleryImage | null> {
    let processed = { blob: file as Blob, ...galleryUploadFormat(file) };
    try { processed = await processImageByKind(file, kind); } catch {
      toast.error(`${file.name}: не удалось прочитать изображение`);
      return null;
    }
    const uuid = crypto.randomUUID().slice(0, 8);
    const filename = `${safeSlugPart(ownerSlug)}-${kind}-${uuid}.${processed.extension}`;
    const path = `${folder}/${filename}`;
    const { error } = await supabase.storage.from(bucket).upload(path, processed.blob, {
      contentType: processed.contentType, upsert: false,
    });
    if (error) { toast.error(`${file.name}: ${error.message}`); return null; }
    return { id: crypto.randomUUID(), filename, caption: "", kind };
  }

  async function handleFiles(files: FileList | File[] | null) {
    const arr = files ? (Array.from(files as any) as File[]) : [];
    if (!arr.length) return;
    setUploading(true);
    const added: GalleryImage[] = [];
    for (const f of arr) {
      if (!isSupportedGalleryImage(f)) { toast.error(`${f.name}: поддерживаются JPEG, PNG, WebP, AVIF, GIF, BMP, SVG и HEIC/HEIF`); continue; }
      const item = await uploadOne(f, defaultKind);
      if (item) added.push(item);
    }
    setUploading(false);
    if (added.length) {
      setImages((prev) => [...prev, ...added]);
      toast.success(`Добавлено: ${added.length}`);
    }
    if (fileInput.current) fileInput.current.value = "";
  }

  // Вставка изображений из буфера обмена (Ctrl/⌘ + V) в любом месте диалога.
  // Текстовую вставку не перехватываем — реагируем только на файлы-картинки.
  function handlePaste(e: React.ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.kind !== "file") continue;
      const f = it.getAsFile();
      if (f && f.type.startsWith("image/")) files.push(f);
    }
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    handleFiles(files);
  }

  function updateImage(id: string, patch: Partial<GalleryImage>) {
    const im = images.find((x) => x.id === id);
    if (!im) return;
    if (patch.kind && patch.kind !== im.kind) {
      const newFilename = KIND_SEGMENT_RE.test(im.filename)
        ? im.filename.replace(KIND_SEGMENT_RE, `-${patch.kind}-`)
        : im.filename;
      if (newFilename === im.filename) {
        setImages((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));
        return;
      }
      const pending = pendingMoves.current.get(id);
      const from = pending?.from || im.filename;
      if (newFilename === from) pendingMoves.current.delete(id);
      else pendingMoves.current.set(id, { from, to: newFilename });
      setImages((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch, filename: newFilename } : x)));
      return;
    }
    setImages((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }

  async function removeImage(id: string) {
    const im = images.find((x) => x.id === id);
    if (!im) return;
    setImages((prev) => prev.filter((x) => x.id !== id));
    // Файл из хранилища НЕ удаляем сразу: если диалог закрыт без сохранения
    // (или сохранение не прошло), картинка терялась безвозвратно.
    const pending = pendingMoves.current.get(id);
    pendingMoves.current.delete(id);
    setPendingRemovals((prev) => [...prev, pending?.from || im.filename]);
  }

  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    setImages((prev) => {
      const oldIndex = prev.findIndex((x) => x.id === active.id);
      const newIndex = prev.findIndex((x) => x.id === over.id);
      if (oldIndex < 0 || newIndex < 0) return prev;
      return arrayMove(prev, oldIndex, newIndex);
    });
  }

  async function submit() {
    // Пустую галерею сохранять можно: это позволяет переименовать подпись
    // сразу после создания плашки, до загрузки изображений.
    if (!images.length && !caption.trim()) {
      toast.error("Укажите подпись или добавьте изображение");
      return;
    }
    // Сначала создаём новые объекты копированием, затем обновляем маркер.
    // Старый объект сохраняется, пока статья не приняла новое имя.
    const copied: string[] = [];
    for (const { from, to } of pendingMoves.current.values()) {
      const { error } = await supabase.storage.from(bucket).copy(
        `${folder}/${from}`,
        `${folder}/${to}`,
      );
      // Повтор после обрыва связи мог застать копию уже созданной — это успех.
      const already = error ? (await supabase.storage.from(bucket).exists(`${folder}/${to}`)).data === true : false;
      if (error && !already) {
        toast.error(`Не удалось подготовить новое имя изображения: ${error.message}`);
        if (copied.length) {
          const { error: loadErr1 } = await supabase.storage.from(bucket).remove(copied.map((name) => `${folder}/${name}`));
          if (loadErr1) reportLoadError("данные", loadErr1, { write: true });
        }
        return;
      }
      copied.push(to);
    }
    onSave({ caption: caption.trim(), images, cols, restricted });
    // Удаляем файлы из хранилища только после подтверждённого сохранения списка,
    // и только те, которых нет в итоговой галерее.
    const keep = new Set(images.map((i) => i.filename));
    const drop = pendingRemovals.filter((f) => !keep.has(f));
    setPendingRemovals([]);
    if (drop.length) {
      // Галерею могли вставить на другую страницу: стираем только файлы, которых там нет.
      void filterUnusedImages(drop, { excludeArticleId: articleId })
        .then((unused) =>
          unused.length
            ? supabase.storage.from(bucket).remove(unused.map((f) => `${folder}/${f}`))
            : undefined,
        )
        .catch(() => {});
    }
    pendingMoves.current.clear();
    onOpenChange(false);
  }

  const ids = useMemo(() => images.map((x) => x.id), [images]);

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto" onPaste={handlePaste}>
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>

        <div className="space-y-3">
          <div>
            <Label className="text-sm">Подпись галереи</Label>
            <Input value={caption} onChange={(e) => setCaption(e.target.value)} />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2">
              <Label className="text-xs shrink-0">Пропорции новых:</Label>
              <Select value={defaultKind} onValueChange={(v) => setDefaultKind(v as GalleryKind)}>
                <SelectTrigger className="h-8 w-56 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {GALLERY_KIND_OPTIONS.map((k) => (
                    <SelectItem key={k} value={k}>{GALLERY_KINDS[k].label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Label className="text-xs shrink-0">Фото в ряд:</Label>
              <Select
                value={cols === null ? "auto" : String(cols)}
                onValueChange={(v) => setCols(v === "auto" ? null : Number(v))}
              >
                <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Авто (3)</SelectItem>
                  {[2, 3, 4, 5, 6].map((n) => (
                    <SelectItem key={n} value={String(n)}>{n} в ряд</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                className="accent-current"
                checked={restricted}
                onChange={(e) => setRestricted(e.target.checked)}
              />
              Шторка 18+
            </label>
            <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()} disabled={uploading}>
              {uploading ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Upload className="w-4 h-4 mr-1" />}
              Загрузить изображения
            </Button>
            {onOpenPicker && (
              <Button size="sm" variant="outline" onClick={onOpenPicker}>
                <FolderInput className="w-4 h-4 mr-1" /> Взять из материалов
              </Button>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/bmp,image/svg+xml,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.avif,.gif,.bmp,.svg,.heic,.heif"
              multiple
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
          </div>

          <div
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragOver(true); }}
            onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
            onDrop={(e) => {
              e.preventDefault(); e.stopPropagation(); setDragOver(false);
              if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
            }}
            className={`border-2 border-dashed rounded-lg p-4 text-center text-xs transition-colors ${
              dragOver ? "border-primary bg-primary/5 text-primary" : "border-muted-foreground/30 text-muted-foreground"
            }`}
          >
            Перетащите изображения сюда, вставьте из буфера обмена (Ctrl/⌘ + V) или нажмите «Загрузить».
            Новые фото кадрируются по выбранной пропорции.
          </div>

          {images.length > 0 && (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                <div className="space-y-2">
                  {images.map((im) => (
                    <SortableRow
                      key={im.id}
                      im={im}
                      renaming={renamingId === im.id}
                      onKind={(v) => updateImage(im.id, { kind: v })}
                      onCaption={(v) => updateImage(im.id, { caption: v })}
                      onCrop={(token) => updateImage(im.id, { crop: token })}
                      onAnnotate={() => setAnnotatingFile(im.filename)}
                      onRemove={() => removeImage(im.id)}
                      publicUrl={(name) => (name === im.filename ? previewUrl(im) : publicUrl(name))}
                      thumbUrl={galleryPreviewUrl(previewUrl(im), im.filename, 200, true)}
                      thumbOriginalUrl={previewUrl(im)}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Отмена</Button>
          <Button onClick={submit} disabled={!images.length && !caption.trim()}>{submitLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <Dialog open={annotatingFile !== null} onOpenChange={(next) => !next && setAnnotatingFile(null)}>
      <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Аннотирование фото</DialogTitle>
        </DialogHeader>
        {annotatingFile && (
          <Suspense fallback={<div className="p-8 text-center text-sm text-muted-foreground">Загрузка редактора…</div>}>
            <ImageAnnotator
              imagePath={`${folder}/${annotatingFile}`}
              bucket={bucket}
              onClose={() => setAnnotatingFile(null)}
              onSaved={() => setAnnotatingFile(null)}
            />
          </Suspense>
        )}
      </DialogContent>
    </Dialog>
    </>
  );
}

/** Публичный API для внешних добавлений (например, из «Взять из материалов»). */
export function appendImagesToDialog<T extends GalleryImage>(
  current: T[], added: PickMaterialItem[],
): T[] {
  const now = crypto.randomUUID;
  return [
    ...current,
    ...added.map((i) => ({
      id: (typeof now === "function" ? crypto.randomUUID() : Math.random().toString(36).slice(2)),
      filename: i.filename,
      caption: i.caption || "",
      kind: (i.kind || "default") as GalleryKind,
    })) as unknown as T[],
  ];
}
