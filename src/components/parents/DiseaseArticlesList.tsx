import { useState, useEffect, useMemo, useCallback } from "react";
import { Search, Filter, LayoutGrid, List, GripVertical, Move, Check } from "lucide-react";
import { DndContext, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "sonner";
import { BENTO_SIZES, bentoSizeClass, reorderSortOrders } from "@/lib/bentoLayout";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import DiseaseArticleCard from "./DiseaseArticleCard";
import DiseaseBentoCard from "./DiseaseBentoCard";
import FriendlyFallback, { DiseaseCardsSkeleton } from "./FriendlyFallback";

interface DiseaseArticlesListProps {
  ageGroup: "children" | "adults";
  initialArticles?: any[];
}

const FEATURED_KEYWORDS = ["крипторхиз", "варикоцел", "гинекомасти", "сперматоцел", "пупочн"];
const isFeatured = (a: { title: string; slug: string }) => {
  const hay = `${a.title} ${a.slug}`.toLowerCase();
  return FEATURED_KEYWORDS.some((k) => hay.includes(k));
};

// Список НЕ грузит article_content (тяжёлые лонгриды): вместо него —
// вычисляемый признак has_article_content. Полный текст догружается
// в карточке по требованию.
const LIST_COLUMNS =
  "id,slug,title,description,category,sort_order,age_group,keywords,video_path,audio_path,thumbnail_path,card_annotation,card_background_path,bento_image_1,bento_image_2,bento_image_3,bento_size,has_article_content";



const SortableBento = ({
  article,
  featured,
  children,
  onSize,
}: {
  article: any;
  featured: boolean;
  children: React.ReactNode;
  onSize: (size: string) => void;
}) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: article.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 20 : undefined }}
      className={`relative ${bentoSizeClass(article.bento_size, featured)} ${isDragging ? "opacity-70" : ""}`}
    >
      {children}
      <div className="absolute top-2 right-2 z-10 flex items-center gap-1 rounded-lg bg-background/90 p-1 shadow">
        {BENTO_SIZES.map((s) => {
          const active = (article.bento_size ?? (featured ? "2x2" : "1x1")) === s.value;
          return (
            <button
              key={s.value}
              type="button"
              title={s.label}
              onClick={() => onSize(s.value)}
              className={`rounded px-1.5 py-0.5 text-[11px] ${active ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
            >
              {s.label}
            </button>
          );
        })}
        <button
          type="button"
          aria-label="Перетащить"
          className="cursor-grab touch-none rounded p-1 hover:bg-muted active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};

const DiseaseArticlesList = ({ ageGroup, initialArticles }: DiseaseArticlesListProps) => {
  const { isAdmin } = useAuth();
  const seeded = (initialArticles || []).filter((a) => a.age_group === ageGroup);
  const [articles, setArticles] = useState<any[]>(seeded);
  const [loading, setLoading] = useState(seeded.length === 0);
  const [loadError, setLoadError] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"list" | "bento">("bento");
  const [arranging, setArranging] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const fetchArticles = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    const { data, error } = await supabase
      .from("disease_articles")
      .select(LIST_COLUMNS)
      .eq("age_group", ageGroup)
      .eq("is_published", true)
      .order("sort_order", { ascending: true });
    if (error) {
      setLoadError(true);
      setArticles([]);
    } else {
      setArticles(data || []);
    }
    setLoading(false);
  }, [ageGroup]);


  useEffect(() => {
    // Данные уже пришли из route loader. Не запускаем второй одинаковый
    // запрос после асинхронного определения роли: раньше переход isAdmin
    // false → true включал loading и заменял готовые 35 карточек скелетоном.
    if (seeded.length > 0) {
      // Предзагруженный список не содержит размеров плиток — догружаем только их.
      if (seeded.some((a) => !("bento_size" in a))) {
        supabase
          .from("disease_articles")
          .select("id,bento_size")
          .eq("age_group", ageGroup)
          .not("bento_size", "is", null)
          .then(({ data }) => {
            if (!data?.length) return;
            const map = new Map(data.map((r: any) => [r.id, r.bento_size]));
            setArticles((prev) => prev.map((a) => (map.has(a.id) ? { ...a, bento_size: map.get(a.id) } : a)));
          });
      }
      return;
    }
    fetchArticles();
  }, [fetchArticles, seeded.length]);

  const handleDragEnd = async ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const updates = reorderSortOrders(filtered, String(active.id), String(over.id));
    if (!updates.length) return;
    const prev = articles;
    const map = new Map(updates.map((u) => [u.id, u.sort_order]));
    setArticles(
      [...articles]
        .map((a) => (map.has(a.id) ? { ...a, sort_order: map.get(a.id) } : a))
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    );
    const results = await Promise.all(
      updates.map((u) => supabase.from("disease_articles").update({ sort_order: u.sort_order }).eq("id", u.id)),
    );
    if (results.some((r) => r.error)) {
      setArticles(prev);
      toast.error("Не удалось сохранить порядок");
    }
  };

  const handleSize = async (id: string, size: string) => {
    const prev = articles;
    setArticles(articles.map((a) => (a.id === id ? { ...a, bento_size: size } : a)));
    const { error } = await supabase.from("disease_articles").update({ bento_size: size }).eq("id", id);
    if (error) {
      setArticles(prev);
      toast.error("Не удалось сохранить размер");
    }
  };

  const categories = useMemo(() => {
    const cats = new Set(articles.map((a) => a.category));
    return Array.from(cats).sort();
  }, [articles]);

  const categoryLabels: Record<string, string> = {
    general: "Общее",
    urology: "Урология",
    andrology: "Андрология",
    surgery: "Хирургия",
    endocrinology: "Эндокринология",
    psychology: "Психология",
    sexology: "Сексология",
    genetics: "Генетика",
  };

  const filtered = useMemo(() => {
    let result = articles;
    if (selectedCategory) {
      result = result.filter((a) => a.category === selectedCategory);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          a.description?.toLowerCase().includes(q) ||
          a.keywords?.some((k: string) => k.toLowerCase().includes(q))
      );
    }
    return result;
  }, [articles, searchQuery, selectedCategory]);

  return (
    <div className="flex gap-6">
      {/* Sidebar tree navigation */}
      <div className="hidden lg:block w-64 flex-shrink-0">
        <div className="sticky top-24 space-y-1">
          <h3 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
            <Filter className="w-4 h-4" />
            Разделы
          </h3>
          <button
            onClick={() => setSelectedCategory(null)}
            className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
              selectedCategory === null
                ? "bg-primary text-primary-foreground font-medium"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            Все заболевания ({articles.length})
          </button>
          {categories.map((cat) => {
            const count = articles.filter(a => a.category === cat).length;
            return (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat === selectedCategory ? null : cat)}
                className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors flex items-center justify-between ${
                  selectedCategory === cat
                    ? "bg-primary text-primary-foreground font-medium"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <span>{categoryLabels[cat] || cat}</span>
                <span className={`text-xs ${selectedCategory === cat ? "text-primary-foreground/70" : "text-muted-foreground"}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main content */}
      <div className="flex-1 min-w-0">
        {/* Mobile search and filters */}
        <div className="mb-6 space-y-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="Поиск по заболеваниям..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
            />
          </div>

          {/* Mobile category filter */}
          {categories.length > 1 && (
            <div className="flex items-center gap-2 flex-wrap lg:hidden">
              <Filter className="w-4 h-4 text-muted-foreground" />
              <Badge
                variant={selectedCategory === null ? "default" : "outline"}
                className="cursor-pointer"
                onClick={() => setSelectedCategory(null)}
              >
                Все
              </Badge>
              {categories.map((cat) => (
                <Badge
                  key={cat}
                  variant={selectedCategory === cat ? "default" : "outline"}
                  className="cursor-pointer"
                  onClick={() => setSelectedCategory(cat === selectedCategory ? null : cat)}
                >
                  {categoryLabels[cat] || cat}
                </Badge>
              ))}
            </div>
          )}

          {/* View mode toggle */}
          <div className="flex items-center justify-end gap-1">
            {isAdmin && viewMode === "bento" && (
              <Button
                type="button"
                size="sm"
                variant={arranging ? "default" : "outline"}
                onClick={() => setArranging((v) => !v)}
                className="h-8 mr-2"
              >
                {arranging ? <Check className="w-4 h-4 mr-1" /> : <Move className="w-4 h-4 mr-1" />}
                {arranging ? "Готово" : "Упорядочить"}
              </Button>
            )}
            <span className="text-xs text-muted-foreground mr-2">Вид:</span>
            <Button
              type="button"
              size="sm"
              variant={viewMode === "list" ? "default" : "outline"}
              onClick={() => setViewMode("list")}
              className="h-8 px-2"
              aria-label="Список"
            >
              <List className="w-4 h-4" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant={viewMode === "bento" ? "default" : "outline"}
              onClick={() => setViewMode("bento")}
              className="h-8 px-2"
              aria-label="Плитка"
            >
              <LayoutGrid className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {/* Articles grid */}
        {loading ? (
          <DiseaseCardsSkeleton count={4} />
        ) : loadError ? (
          <FriendlyFallback
            variant="error"
            onRetry={fetchArticles}
            description="Не удалось загрузить список заболеваний. Проверьте интернет — данные не потеряны, можно повторить попытку."
          />
        ) : filtered.length === 0 ? (
          searchQuery || selectedCategory ? (
            <FriendlyFallback
              variant="empty"
              title="Ничего не нашлось"
              description="Попробуйте изменить поисковый запрос или сбросить фильтр по разделу."
            />
          ) : (
            <FriendlyFallback
              variant="empty"
              title={ageGroup === "children" ? "Материалы для детей скоро появятся" : "Материалы для взрослых скоро появятся"}
              description="Раздел сейчас пополняется. Загляните позже — или посмотрите другие материалы профессора."
              primaryHref="/for-parents?tab=useful"
              primaryLabel="Полезные материалы"
            />
          )
        ) : viewMode === "bento" && arranging && isAdmin ? (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={filtered.map((a) => a.id)} strategy={rectSortingStrategy}>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 auto-rows-[minmax(140px,auto)]">
                {filtered.map((article) => (
                  <SortableBento
                    key={article.id}
                    article={article}
                    featured={isFeatured(article)}
                    onSize={(size) => handleSize(article.id, size)}
                  >
                    <DiseaseBentoCard
                      article={article}
                      featured={isFeatured(article)}
                      categoryLabel={categoryLabels[article.category] || article.category}
                      arranging
                    />
                  </SortableBento>
                ))}
              </div>
            </SortableContext>
          </DndContext>
        ) : viewMode === "bento" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 auto-rows-[minmax(140px,auto)]">
            {filtered.map((article) => (
              <DiseaseBentoCard
                key={article.id}
                article={article}
                featured={isFeatured(article)}
                categoryLabel={categoryLabels[article.category] || article.category}
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6">
            {filtered.map((article) => (
              <DiseaseArticleCard
                key={article.id}
                article={article}
                isAdmin={isAdmin}
                onArticleUpdated={fetchArticles}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default DiseaseArticlesList;
