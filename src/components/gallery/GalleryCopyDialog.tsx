import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Film, Image as ImageIcon, Loader2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { handleGalleryPreviewError, publicStorageUrl } from "@/lib/storageFallback";
import { galleryPreviewUrl } from "@/lib/storageImage";
import { listCopyableGalleries, type CopyableGallery } from "@/lib/gallery/sharedGalleries";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Статья, открытая в редакторе: в списке источников её нет. */
  currentArticleId?: string;
  onInsert: (galleries: CopyableGallery[]) => void;
}

interface ArticleRow {
  id: string;
  title: string | null;
  slug: string | null;
  is_published: boolean | null;
}

const originalUrl = (filename: string) =>
  publicStorageUrl("disease-media", `article-images/${filename}`) || "";
const thumbUrl = (filename: string) => galleryPreviewUrl(originalUrl(filename), filename, 200, true);

/** «Взять галерею — вставить галерею»: выбор галерей другой страницы для вставки в редактор. */
export default function GalleryCopyDialog({ open, onOpenChange, currentArticleId, onInsert }: Props) {
  const [search, setSearch] = useState("");
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());

  const articles = useQuery({
    queryKey: ["gallery-copy", "articles"],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("disease_articles")
        .select("id, title, slug, is_published")
        .order("title");
      if (error) throw error;
      return (data || []) as ArticleRow[];
    },
  });

  const source = useQuery({
    queryKey: ["gallery-copy", "content", sourceId],
    enabled: open && !!sourceId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("disease_articles")
        .select("article_content")
        .eq("id", sourceId)
        .maybeSingle();
      if (error) throw error;
      return listCopyableGalleries((data?.article_content as string) || "");
    },
  });

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (articles.data || []).filter(
      (a) =>
        a.id !== currentArticleId &&
        (!q || (a.title || "").toLowerCase().includes(q) || (a.slug || "").toLowerCase().includes(q)),
    );
  }, [articles.data, search, currentArticleId]);

  const galleries = source.data || [];

  const chooseSource = (id: string) => {
    setSourceId(id);
    setPicked(new Set());
  };

  const toggle = (index: number) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const allPicked = galleries.length > 0 && picked.size === galleries.length;

  const submit = () => {
    const chosen = galleries.filter((_g, i) => picked.has(i));
    if (!chosen.length) return;
    onInsert(chosen);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Вставить галереи из другой страницы</DialogTitle>
          <DialogDescription>
            Фото и видео не дублируются: обе страницы показывают одни и те же файлы. Подписи, кадрирование и
            настройки переносятся; страница-источник не меняется.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 md:grid-cols-[240px_1fr]">
          <div className="space-y-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Найти страницу"
              aria-label="Найти страницу"
            />
            <div className="max-h-[50vh] overflow-y-auto rounded-md border">
              {articles.isLoading ? (
                <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Загружаю страницы…
                </div>
              ) : articles.isError ? (
                <div className="p-3 text-sm text-destructive">Не удалось загрузить список страниц</div>
              ) : visible.length === 0 ? (
                <div className="p-3 text-sm text-muted-foreground">Страницы не найдены</div>
              ) : (
                visible.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => chooseSource(a.id)}
                    aria-pressed={sourceId === a.id}
                    className={`block w-full border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted ${
                      sourceId === a.id ? "bg-muted font-medium" : ""
                    }`}
                  >
                    {a.title || a.slug || "Без названия"}
                    {a.is_published === false && (
                      <span className="ml-1 text-xs text-muted-foreground">(черновик)</span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="max-h-[56vh] space-y-2 overflow-y-auto">
            {!sourceId ? (
              <p className="p-3 text-sm text-muted-foreground">Выберите страницу слева.</p>
            ) : source.isLoading ? (
              <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Загружаю галереи…
              </div>
            ) : source.isError ? (
              <p className="p-3 text-sm text-destructive">Не удалось загрузить галереи страницы</p>
            ) : galleries.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">На этой странице нет галерей с фото или видео.</p>
            ) : (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPicked(allPicked ? new Set() : new Set(galleries.map((_g, i) => i)))}
                >
                  {allPicked ? "Снять выбор" : "Выбрать все"}
                </Button>
                {galleries.map((g, i) => (
                  <label
                    key={`${g.kind}-${i}`}
                    className="flex cursor-pointer items-start gap-3 rounded-md border p-3 hover:bg-muted/50"
                  >
                    <Checkbox
                      checked={picked.has(i)}
                      onCheckedChange={() => toggle(i)}
                      className="mt-1"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">
                        {g.kind === "photo" ? <ImageIcon className="h-3.5 w-3.5" /> : <Film className="h-3.5 w-3.5" />}
                        {g.kind === "photo" ? `Фотогалерея · ${g.count} фото` : `Видеогалерея · ${g.count} видео`}
                      </div>
                      <div className="truncate text-sm font-semibold">{g.caption || "Без подписи"}</div>
                      {g.thumbs.length > 0 && (
                        <div className="mt-2 flex gap-2">
                          {g.thumbs.map((name) => (
                            <img
                              key={name}
                              src={thumbUrl(name)}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              onError={(e) => handleGalleryPreviewError(e, originalUrl(name))}
                              draggable={false}
                              className="h-14 w-14 rounded border bg-white object-cover"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </label>
                ))}
              </>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button onClick={submit} disabled={picked.size === 0}>
            Вставить выбранные{picked.size ? ` (${picked.size})` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
