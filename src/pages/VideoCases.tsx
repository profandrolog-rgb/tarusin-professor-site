import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Play, Video, Trash2, Loader2, Shield, ThumbsUp, ThumbsDown, Plus, Link2, Pencil, X, ImagePlus } from "lucide-react";
import { Link, useLoaderData, useNavigate } from "react-router-dom";
import "plyr/dist/plyr.css";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAutoSave } from "@/hooks/useAutoSave";
import { toast as sonnerToast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import PageMeta from "@/components/PageMeta";
import JsonLd from "@/components/JsonLd";
import AgeConfirmationModal from "@/components/AgeConfirmationModal";
import type { Database } from "@/integrations/supabase/types";
import { useHashOpen } from "@/hooks/useHashOpen";
import { reportLoadError } from "@/lib/reportLoadError";

type CaseCategory = Database["public"]["Enums"]["case_category"];

const CATEGORY_LABELS: Record<CaseCategory, string> = {
  hydrocele: "Гидроцеле",
  cryptorchidism: "Крипторхизм",
  hypospadias: "Гипоспадия",
  varicocele: "Варикоцеле",
  phimosis: "Фимоз",
  hernia: "Грыжа",
  spermatocele: "Сперматоцеле",
  spermatic_cord_cyst: "Киста семенного канатика",
  short_frenulum: "Короткая уздечка",
  hydatids: "Гидатиды",
  penile_curvature: "Искривление полового члена",
  nevi: "Невусы",
  papillomas: "Папилломы",
  scars: "Рубцы",
  meatostenosis: "Меатостеноз",
  testicular_torsion: "Перекрут яичка",
  preputial_synechiae: "Синехии крайней плоти",
  paraphimosis: "Парафимоз",
  buried_penis: "Скрытый половой член",
  lymphocele: "Лимфоцеле",
  scrotal_atheroma: "Атерома мошонки",
  micro_tese: "Micro-TESE",
  orchiectomy: "Орхиэктомия",
  // legacy — hidden from UI
  enuresis: "Энурез",
  pelvic_pain: "Тазовая боль",
  scrotal_pain: "Боль в мошонке",
  infertility: "Бесплодие",
  erectile_dysfunction: "Эректильная дисфункция",
  sexology: "Сексология",
  psychology: "Психология",
  complications: "Осложнения",
  other: "Разное",
  rarities: "Редкое",
};

// Only these categories are shown in the UI selector & grouping
const VISIBLE_CATEGORIES: CaseCategory[] = [
  "hydrocele", "cryptorchidism", "hypospadias", "varicocele", "phimosis", "hernia",
  "spermatocele", "spermatic_cord_cyst", "short_frenulum", "hydatids", "penile_curvature",
  "nevi", "papillomas", "scars", "meatostenosis", "testicular_torsion",
  "preputial_synechiae", "paraphimosis", "buried_penis", "lymphocele", "scrotal_atheroma",
  "micro_tese", "orchiectomy", "rarities", "other",
];

interface VideoCase {
  id: string;
  title: string;
  description: string | null;
  video_path: string;
  thumbnail_path: string | null;
  category: CaseCategory;
  created_at: string;
  likes: number;
  dislikes: number;
  user_reaction: string | null;
}

const VideoCases = () => {
  const { i18n } = useTranslation();
  const isEn = i18n.language === "en";
  // Данные сборки (SSG) — первый кадр; клиентский запрос затем обновляет список.
  const videoCasesLoaderData = useLoaderData() as { cases?: VideoCase[] | null } | undefined;
  const [cases, setCases] = useState<VideoCase[]>(() => videoCasesLoaderData?.cases ?? []);
  const [loading, setLoading] = useState(() => !videoCasesLoaderData?.cases);
  const [saving, setSaving] = useState(false);
  const [selectedVideo, setSelectedVideo] = useState<VideoCase | null>(null);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingCase, setEditingCase] = useState<VideoCase | null>(null);
  const [formTitle, setFormTitle] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formVideoUrl, setFormVideoUrl] = useState("");
  const [formVideoType, setFormVideoType] = useState<"url" | "embed">("url");
  const [formCategory, setFormCategory] = useState<CaseCategory>("other");
  const [formThumbnail, setFormThumbnail] = useState<File | null>(null);
  const [formThumbnailPreview, setFormThumbnailPreview] = useState<string | null>(null);
  const thumbnailInputRef = useRef<HTMLInputElement>(null);
  
  const { toast } = useToast();
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();

  const videoFormData = useMemo(() => ({
    formTitle, formDescription, formVideoUrl, formCategory,
  }), [formTitle, formDescription, formVideoUrl, formCategory]);

  const { save: saveVideoDraft, loadDraft: loadVideoDraft, clearDraft: clearVideoDraft } = useAutoSave({
    key: editingCase ? `video_edit_${editingCase.id}` : "video_new",
    data: videoFormData,
    enabled: addDialogOpen || editDialogOpen,
  });

  useEffect(() => {
    fetchCases();
  }, [user]);




  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    toast({ title: "Копирование запрещено", description: "Копирование категорически запрещено!", variant: "destructive" });
  }, [toast]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S' || e.key === 'u' || e.key === 'U')) {
        e.preventDefault();
        toast({ title: "Копирование запрещено", description: "Копирование категорически запрещено!", variant: "destructive" });
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [toast]);

  const fetchCases = async () => {
    try {
      const { data: casesData, error } = await supabase
        .from("video_cases")
        .select("*")
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false });

      if (error) throw error;

      // Public aggregates only; own reaction fetched separately.
      const { data: reactionTotals, error: loadErr1 } = await supabase
        .from("video_case_reaction_counts" as any)
        .select("video_case_id, reaction_type, count");
      if (loadErr1) reportLoadError("video_case_reaction_counts", loadErr1);
      const totals = (reactionTotals as unknown as { video_case_id: string; reaction_type: string; count: number }[]) || [];

      let myReactions: { video_case_id: string; reaction_type: string }[] = [];
      if (user) {
        const { data: mine, error: loadErr2 } = await supabase
          .from("video_case_reactions")
          .select("video_case_id, reaction_type")
          .eq("user_id", user.id);
        if (loadErr2) reportLoadError("video_case_reactions", loadErr2);
        myReactions = mine || [];
      }

      const enriched = (casesData || []).map((c) => {
        const caseTotals = totals.filter((r) => r.video_case_id === c.id);
        const countOf = (type: string) => Number(caseTotals.find((r) => r.reaction_type === type)?.count || 0);
        const likes = countOf("like");
        const dislikes = countOf("dislike");
        const userReaction = myReactions.find((r) => r.video_case_id === c.id)?.reaction_type || null;

        return {
          id: c.id,
          title: c.title,
          description: c.description,
          video_path: c.video_path,
          thumbnail_path: c.thumbnail_path || null,
          category: c.category as CaseCategory,
          created_at: c.created_at,
          likes,
          dislikes,
          user_reaction: userReaction,
        };
      });

      setCases(enriched);
    } catch (error) {
      console.error("Error fetching video cases:", error);
      toast({ title: "Ошибка", description: "Не удалось загрузить видео-кейсы", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setFormTitle("");
    setFormDescription("");
    setFormVideoUrl("");
    setFormVideoType("url");
    setFormCategory("other");
    setFormThumbnail(null);
    setFormThumbnailPreview(null);
  };

  const handleThumbnailChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setFormThumbnail(file);
      setFormThumbnailPreview(URL.createObjectURL(file));
    }
  };

  const uploadThumbnail = async (file: File): Promise<string | null> => {
    const ext = file.name.split(".").pop();
    const fileName = `${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
    const { error } = await supabase.storage.from("video-cases").upload(fileName, file);
    if (error) throw error;
    const { data: urlData } = supabase.storage.from("video-cases").getPublicUrl(fileName);
    return urlData.publicUrl;
  };

  const handleAdd = async () => {
    if (!formTitle.trim() || !formVideoUrl.trim()) {
      toast({ title: "Заполните поля", description: "Название и ссылка на видео обязательны", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      let thumbnailUrl: string | null = null;
      if (formThumbnail) {
        thumbnailUrl = await uploadThumbnail(formThumbnail);
      }
      const { error } = await supabase.from("video_cases").insert({
        title: formTitle.trim(),
        description: formDescription.trim() || null,
        video_path: formVideoUrl.trim(),
        category: formCategory,
        thumbnail_path: thumbnailUrl,
      });
      if (error) throw error;

      toast({ title: "Успешно", description: "Видео-кейс добавлен" });
      resetForm();
      clearVideoDraft();
      setAddDialogOpen(false);
      fetchCases();
    } catch (error: any) {
      toast({ title: "Ошибка", description: error.message || "Не удалось добавить", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const openEditDialog = (c: VideoCase) => {
    setEditingCase(c);
    setFormTitle(c.title);
    setFormDescription(c.description || "");
    setFormVideoUrl(c.video_path);
    setFormVideoType(c.video_path.trim().startsWith("<iframe") || c.video_path.trim().startsWith("<embed") ? "embed" : "url");
    setFormCategory(c.category);
    setFormThumbnail(null);
    setFormThumbnailPreview(c.thumbnail_path || null);
    setEditDialogOpen(true);
  };

  const handleEdit = async () => {
    if (!editingCase || !formTitle.trim() || !formVideoUrl.trim()) {
      toast({ title: "Заполните поля", description: "Название и ссылка обязательны", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      let thumbnailUrl: string | null | undefined = undefined;
      if (formThumbnail) {
        thumbnailUrl = await uploadThumbnail(formThumbnail);
      }
      const updateData: any = {
        title: formTitle.trim(),
        description: formDescription.trim() || null,
        video_path: formVideoUrl.trim(),
        category: formCategory,
      };
      if (thumbnailUrl !== undefined) {
        updateData.thumbnail_path = thumbnailUrl;
      }
      const { error } = await supabase.from("video_cases").update(updateData).eq("id", editingCase.id);
      if (error) throw error;

      toast({ title: "Сохранено", description: "Видео-кейс обновлён" });
      resetForm();
      clearVideoDraft();
      setEditDialogOpen(false);
      setEditingCase(null);
      if (selectedVideo?.id === editingCase.id) setSelectedVideo(null);
      fetchCases();
    } catch (error: any) {
      toast({ title: "Ошибка", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const { error } = await supabase.from("video_cases").delete().eq("id", id);
      if (error) throw error;

      if (selectedVideo?.id === id) setSelectedVideo(null);
      toast({ title: "Удалено", description: "Видео-кейс удалён" });
      fetchCases();
    } catch (error: any) {
      toast({ title: "Ошибка", description: error.message, variant: "destructive" });
    }
  };

  const handleReaction = async (caseId: string, type: "like" | "dislike") => {
    if (!user) {
      navigate("/auth", { state: { from: "/video-cases" } });
      return;
    }

    try {
      const existing = cases.find((c) => c.id === caseId);
      if (!existing) return;

      if (existing.user_reaction === type) {
        const { error: loadErr3 } = await supabase.from("video_case_reactions").delete().eq("video_case_id", caseId).eq("user_id", user.id);
        if (loadErr3) reportLoadError("video_case_reactions", loadErr3, { write: true });
      } else if (existing.user_reaction) {
        const { error: loadErr4 } = await supabase.from("video_case_reactions").update({ reaction_type: type }).eq("video_case_id", caseId).eq("user_id", user.id);
        if (loadErr4) reportLoadError("video_case_reactions", loadErr4, { write: true });
      } else {
        const { error: loadErr5 } = await supabase.from("video_case_reactions").insert({ video_case_id: caseId, user_id: user.id, reaction_type: type });
        if (loadErr5) reportLoadError("video_case_reactions", loadErr5, { write: true });
      }
      fetchCases();
    } catch (error: any) {
      toast({ title: "Ошибка", description: error.message, variant: "destructive" });
    }
  };

  const isEmbedCode = (path: string) => {
    return path.trim().startsWith("<iframe") || path.trim().startsWith("<embed");
  };

  const getVideoType = (url: string) => {
    const lower = url.toLowerCase();
    if (lower.endsWith(".mov")) return "video/quicktime";
    if (lower.endsWith(".webm")) return "video/webm";
    return "video/mp4";
  };

  const decodeHtmlEntities = (value: string) =>
    value
      .replace(/&amp;/g, "&")
      .replace(/&#38;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");

  const extractEmbedSrc = (embed: string) => {
    const match = embed.match(/src=["']([^"']+)["']/i);
    return match ? decodeHtmlEntities(match[1]) : "";
  };

  const getPlayableEmbedSrc = (path: string) => (isEmbedCode(path) ? extractEmbedSrc(path) : path);

  const isYandexCloudVideo = (path: string) => {
    const src = getPlayableEmbedSrc(path);
    try {
      const url = new URL(src);
      return url.hostname === "runtime.video.cloud.yandex.net" && url.pathname.startsWith("/player/");
    } catch {
      return false;
    }
  };

  // Group cases by category
  const groupedCases = useMemo(() => {
    const groups: { category: CaseCategory; label: string; items: VideoCase[] }[] = [];
    for (const cat of VISIBLE_CATEGORIES) {
      const items = cases.filter((c) => c.category === cat);
      if (items.length > 0) {
        groups.push({ category: cat, label: CATEGORY_LABELS[cat], items });
      }
    }
    return groups;
  }, [cases]);

  // Open the targeted video when arriving via #video-{id}.
  useHashOpen("video", cases.length > 0, useCallback((id: string) => {
    const v = cases.find((c) => c.id === id);
    if (v) setSelectedVideo(v);
  }, [cases]));

  const CategorySelect = ({ value, onChange }: { value: CaseCategory; onChange: (v: CaseCategory) => void }) => (
    <Select value={value} onValueChange={(v) => onChange(v as CaseCategory)}>
      <SelectTrigger>
        <SelectValue placeholder="Категория" />
      </SelectTrigger>
      <SelectContent>
        {VISIBLE_CATEGORIES.map((cat) => (
          <SelectItem key={cat} value={cat}>{CATEGORY_LABELS[cat]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <AgeConfirmationModal>
    <div className="min-h-screen bg-background select-none" onContextMenu={handleContextMenu} onCopy={(e) => e.preventDefault()}>
      <PageMeta title={isEn ? "Video Cases — Prof. Tarusin" : "Видео-кейсы — Проф. Тарусин Д.И."} description={isEn ? "Short surgical videos, notes and clinical case reviews by Professor Tarusin." : "Короткие видео из операционной, заметки и разборы клинических случаев профессора Тарусина Д.И."} path="/video-cases" />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: isEn ? "Video Cases — Prof. Tarusin" : "Видео-кейсы — проф. Тарусин Д.И.",
          url: "https://tarusin.pro/video-cases/",
          numberOfItems: cases.length,
          itemListElement: cases.slice(0, 25).map((c, index) => ({
            "@type": "ListItem",
            position: index + 1,
            item: {
              "@type": "VideoObject",
              name: c.title,
              description:
                c.description ||
                (isEn
                  ? "Clinical video case reviewed by Professor Tarusin D.I."
                  : "Клинический видео-кейс с разбором профессора Тарусина Д.И."),
              uploadDate: c.created_at,
              thumbnailUrl: "https://tarusin.pro/og-image.png",
              inLanguage: isEn ? "en" : "ru",
              publisher: {
                "@type": "Person",
                name: isEn ? "Prof. Dmitry I. Tarusin" : "Профессор Тарусин Дмитрий Игоревич",
              },
            },
          })),
        }}
      />
      <header className="bg-primary text-primary-foreground py-12 md:py-20">
        <div className="container mx-auto px-4">
          <Link to="/" className="inline-flex items-center gap-2 text-primary-foreground/80 hover:text-primary-foreground mb-6 transition-colors">
            <ArrowLeft className="w-4 h-4" />
            {isEn ? "Home" : "На главную"}
          </Link>
          <h1 className="text-3xl md:text-5xl font-bold mb-4">{isEn ? "Video Cases" : "Видео-кейсы"}</h1>
          <p className="text-lg md:text-xl text-primary-foreground/80 max-w-2xl">
            {isEn ? "Short surgical videos, notes and clinical case reviews" : "Короткие видео из операционной, заметки и разборы клинических случаев"}
          </p>
        </div>
      </header>

      <main className="container mx-auto px-4 py-12 md:py-16">
        {/* Admin controls */}
        <div className="mb-12 flex items-center justify-between flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center">
              <Video className="w-6 h-6 text-primary" />
            </div>
            <h2 className="text-2xl md:text-3xl font-bold text-foreground">{isEn ? "All Cases" : "Все кейсы"}</h2>
          </div>

          {isAdmin && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground flex items-center gap-1">
                <Shield className="w-4 h-4 text-primary" />
                Администратор
              </span>
              <Dialog open={addDialogOpen} onOpenChange={(open) => {
                setAddDialogOpen(open);
                if (!open) resetForm();
                if (open) {
                  const draft = loadVideoDraft();
                  if (draft && (draft.formTitle || draft.formDescription)) {
                    sonnerToast("Найден черновик", {
                      description: "Восстановить несохранённые изменения?",
                      action: { label: "Восстановить", onClick: () => {
                        if (draft.formTitle) setFormTitle(draft.formTitle);
                        if (draft.formDescription) setFormDescription(draft.formDescription);
                        if (draft.formVideoUrl) setFormVideoUrl(draft.formVideoUrl);
                        if (draft.formCategory) setFormCategory(draft.formCategory);
                        sonnerToast.success("Черновик восстановлен");
                      }},
                      cancel: { label: "Отклонить", onClick: () => clearVideoDraft() },
                      duration: 10000,
                    });
                  }
                }
              }}>
                <DialogTrigger asChild>
                  <Button><Plus className="w-4 h-4 mr-2" />Добавить кейс</Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-md">
                  <DialogHeader><DialogTitle>Новый видео-кейс</DialogTitle></DialogHeader>
                  <div className="space-y-4">
                    <Input placeholder="Название" value={formTitle} onChange={(e) => setFormTitle(e.target.value)} />
                    <Textarea placeholder="Описание (необязательно)" value={formDescription} onChange={(e) => setFormDescription(e.target.value)} rows={3} />
                    <CategorySelect value={formCategory} onChange={setFormCategory} />
                    <div className="flex gap-2">
                      <Button type="button" variant={formVideoType === "url" ? "default" : "outline"} size="sm" onClick={() => setFormVideoType("url")}>Ссылка (URL)</Button>
                      <Button type="button" variant={formVideoType === "embed" ? "default" : "outline"} size="sm" onClick={() => setFormVideoType("embed")}>Embed-код</Button>
                    </div>
                    {formVideoType === "url" ? (
                      <Input placeholder="Ссылка на видео (URL)" value={formVideoUrl} onChange={(e) => setFormVideoUrl(e.target.value)} />
                    ) : (
                      <Textarea placeholder='Вставьте embed-код (например <iframe src="..."></iframe>)' value={formVideoUrl} onChange={(e) => setFormVideoUrl(e.target.value)} rows={4} />
                    )}
                    <div>
                      <label className="text-sm font-medium text-foreground mb-1 block">Обложка (превью)</label>
                      <input type="file" accept="image/*" ref={thumbnailInputRef} className="hidden" onChange={handleThumbnailChange} />
                      {formThumbnailPreview ? (
                        <div className="relative w-32 h-24 rounded overflow-hidden border">
                          <img src={formThumbnailPreview} alt="Превью" className="w-full h-full object-cover" />
                          <Button type="button" variant="ghost" size="icon" className="absolute top-0 right-0 bg-black/50 text-white h-6 w-6" onClick={() => { setFormThumbnail(null); setFormThumbnailPreview(null); }}>
                            <X className="w-3 h-3" />
                          </Button>
                        </div>
                      ) : (
                        <Button type="button" variant="outline" size="sm" onClick={() => thumbnailInputRef.current?.click()}>
                          <ImagePlus className="w-4 h-4 mr-2" />Загрузить обложку
                        </Button>
                      )}
                    </div>
                  </div>
                  <DialogFooter>
                    <Button onClick={handleAdd} disabled={saving} className="w-full">
                      {saving ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Сохранение...</> : <><Link2 className="w-4 h-4 mr-2" />Добавить</>}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          )}
        </div>

        {/* Edit Dialog */}
        <Dialog open={editDialogOpen} onOpenChange={(open) => { setEditDialogOpen(open); if (!open) { resetForm(); setEditingCase(null); } }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader><DialogTitle>Редактировать видео-кейс</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <Input placeholder="Название" value={formTitle} onChange={(e) => setFormTitle(e.target.value)} />
              <Textarea placeholder="Описание (необязательно)" value={formDescription} onChange={(e) => setFormDescription(e.target.value)} rows={3} />
              <CategorySelect value={formCategory} onChange={setFormCategory} />
              <div className="flex gap-2">
                <Button type="button" variant={formVideoType === "url" ? "default" : "outline"} size="sm" onClick={() => setFormVideoType("url")}>Ссылка (URL)</Button>
                <Button type="button" variant={formVideoType === "embed" ? "default" : "outline"} size="sm" onClick={() => setFormVideoType("embed")}>Embed-код</Button>
              </div>
              {formVideoType === "url" ? (
                <Input placeholder="Ссылка на видео (URL)" value={formVideoUrl} onChange={(e) => setFormVideoUrl(e.target.value)} />
              ) : (
                <Textarea placeholder='Вставьте embed-код (например <iframe src="..."></iframe>)' value={formVideoUrl} onChange={(e) => setFormVideoUrl(e.target.value)} rows={4} />
              )}
              <div>
                <label className="text-sm font-medium text-foreground mb-1 block">Обложка (превью)</label>
                <input type="file" accept="image/*" className="hidden" id="edit-thumbnail" onChange={handleThumbnailChange} />
                {formThumbnailPreview ? (
                  <div className="relative w-32 h-24 rounded overflow-hidden border">
                    <img src={formThumbnailPreview} alt="Превью" className="w-full h-full object-cover" />
                    <Button type="button" variant="ghost" size="icon" className="absolute top-0 right-0 bg-black/50 text-white h-6 w-6" onClick={() => { setFormThumbnail(null); setFormThumbnailPreview(null); }}>
                      <X className="w-3 h-3" />
                    </Button>
                  </div>
                ) : (
                  <Button type="button" variant="outline" size="sm" onClick={() => document.getElementById("edit-thumbnail")?.click()}>
                    <ImagePlus className="w-4 h-4 mr-2" />Загрузить обложку
                  </Button>
                )}
              </div>
            </div>
            <DialogFooter>
              <Button onClick={handleEdit} disabled={saving} className="w-full">
                {saving ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Сохранение...</> : "Сохранить изменения"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Selected Video Player (Modal) */}
        <Dialog open={!!selectedVideo} onOpenChange={(open) => !open && setSelectedVideo(null)}>
          <DialogContent className="w-auto max-w-[95vw] sm:max-w-none p-0 overflow-hidden bg-background" onContextMenu={handleContextMenu}>
            <DialogClose asChild>
              <button className="absolute right-3 top-3 z-[60] rounded-full bg-black/70 text-white p-2 hover:bg-black/90 transition-colors focus:outline-none focus:ring-2 focus:ring-white/50">
                <X className="h-5 w-5" />
                <span className="sr-only">Закрыть</span>
              </button>
            </DialogClose>
            {selectedVideo && (
              <>
                <DialogHeader className="sr-only">
                  <DialogTitle>{selectedVideo.title}</DialogTitle>
                  <DialogDescription>{selectedVideo.description || "Просмотр видео-кейса"}</DialogDescription>
                </DialogHeader>
                {isYandexCloudVideo(selectedVideo.video_path) ? (
                  <YandexCloudVideoPlayer
                    key={selectedVideo.id}
                    playerUrl={getPlayableEmbedSrc(selectedVideo.video_path)}
                    title={selectedVideo.title}
                    onContextMenu={handleContextMenu}
                  />
                ) : isEmbedCode(selectedVideo.video_path) ? (
                  <iframe
                    key={selectedVideo.id}
                    title={selectedVideo.title}
                    src={extractEmbedSrc(selectedVideo.video_path)}
                    className="block h-[min(85vh,820px)] aspect-[9/16] max-w-[95vw] bg-black mx-auto"
                    allowFullScreen
                    referrerPolicy="strict-origin-when-cross-origin"
                    allow="autoplay; fullscreen; encrypted-media; accelerometer; gyroscope; picture-in-picture; clipboard-write; web-share; screen-wake-lock"
                    frameBorder="0"
                  />
                ) : (
                  <video
                    key={selectedVideo.id}
                    controls
                    autoPlay
                    playsInline
                    preload="auto"
                    controlsList="nodownload nofullscreen noremoteplayback"
                    disablePictureInPicture
                    disableRemotePlayback
                    onContextMenu={handleContextMenu}
                    onDragStart={(e) => e.preventDefault()}
                    className="block h-[min(85vh,820px)] max-w-[95vw] bg-black mx-auto object-contain"
                  >
                    <source src={selectedVideo.video_path} type={getVideoType(selectedVideo.video_path)} />
                    <source src={selectedVideo.video_path} type="video/mp4" />
                    Ваш браузер не поддерживает воспроизведение этого видео.
                  </video>
                )}

                <div className="p-6">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-xs font-medium bg-primary/10 text-primary px-2 py-1 rounded-full">
                      {CATEGORY_LABELS[selectedVideo.category]}
                    </span>
                  </div>
                  <h3 className="text-xl font-bold text-foreground mb-2">{selectedVideo.title}</h3>
                  {selectedVideo.description && <p className="text-muted-foreground mb-4">{selectedVideo.description}</p>}
                  <div className="flex flex-wrap items-center gap-3">
                    <ReactionButtons caseItem={selectedVideo} onReaction={handleReaction} />
                    {isEmbedCode(selectedVideo.video_path) && getPlayableEmbedSrc(selectedVideo.video_path) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => window.open(getPlayableEmbedSrc(selectedVideo.video_path), "_blank", "noopener,noreferrer")}
                      >
                        <Link2 className="w-4 h-4 mr-2" />
                        Открыть отдельно
                      </Button>
                    )}
                  </div>
                </div>
              </>
            )}
          </DialogContent>
        </Dialog>


        {/* Grouped sections */}
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
          </div>
        ) : cases.length === 0 ? (
          <div className="text-center py-20">
            <Video className="w-16 h-16 mx-auto text-muted-foreground mb-4" />
            <p className="text-lg text-muted-foreground">{isEn ? "No video cases added yet" : "Видео-кейсы пока не добавлены"}</p>
          </div>
        ) : (
          <div className="space-y-16">
            {groupedCases.map(({ category, label, items }) => (
              <section key={category}>
                <h3 className="text-xl md:text-2xl font-bold text-foreground mb-6 pb-2 border-b border-border">
                  {label}
                  <span className="text-sm font-normal text-muted-foreground ml-2">({items.length})</span>
                </h3>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {items.map((c) => (
                    <div key={c.id} id={`video-${c.id}`} className="scroll-mt-24 rounded-xl">
                      <VideoCaseCard
                        c={c}
                        isAdmin={isAdmin}
                        onSelect={setSelectedVideo}
                        onEdit={openEditDialog}
                        onDelete={handleDelete}
                        onReaction={handleReaction}
                        onContextMenu={handleContextMenu}
                        isEmbedCode={isEmbedCode}
                        getVideoType={getVideoType}
                      />
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>
    </div>
    </AgeConfirmationModal>
  );
};

type ResolvedYandexVideo = {
  thumbnail: string | null;
  streams: Array<{ url: string; type: string; thumbnail: string | null }>;
};

// Extracted card component
function YandexCloudVideoPlayer({
  playerUrl,
  title,
  onContextMenu,
}: {
  playerUrl: string;
  title: string;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [resolved, setResolved] = useState<ResolvedYandexVideo | null>(null);
  const [loading, setLoading] = useState(true);
  const [useNativePlayer, setUseNativePlayer] = useState(false);
  const hlsUrl = resolved?.streams.find((stream) => stream.type === "hls")?.url;
  const dashUrl = resolved?.streams.find((stream) => stream.type === "dash")?.url;
  const manifestUrl = dashUrl || hlsUrl;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setUseNativePlayer(false);
    setResolved(null);

    supabase.functions
      .invoke("resolve-yandex-video", { body: { playerUrl } })
      .then(({ data, error: invokeError }) => {
        if (cancelled) return;
        if (invokeError) throw invokeError;
        setResolved(data as ResolvedYandexVideo);
      })
      .catch(() => {
        if (!cancelled) setUseNativePlayer(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [playerUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !manifestUrl || useNativePlayer) return;

    let cancelled = false;
    let plyr: any = null;
    let dash: any = null;

    import("plyr").then((module) => {
      if (cancelled || !videoRef.current) return;
      const PlyrCtor = (module as any).default ?? module;
      plyr = new PlyrCtor(videoRef.current, {
        controls: ["play-large", "play", "progress", "current-time", "duration", "mute", "volume", "settings", "fullscreen"],
        settings: ["quality", "speed"],
        speed: { selected: 1, options: [0.75, 1, 1.25, 1.5, 2] },
        ratio: "9:16",
        clickToPlay: true,
        hideControls: false,
        invertTime: false,
        i18n: {
          restart: "Сначала",
          rewind: "Назад {seektime} сек",
          play: "Воспроизвести",
          pause: "Пауза",
          fastForward: "Вперёд {seektime} сек",
          seek: "Перемотка",
          played: "Просмотрено",
          buffered: "Загружено",
          currentTime: "Текущее время",
          duration: "Длительность",
          volume: "Громкость",
          mute: "Выключить звук",
          unmute: "Включить звук",
          enableCaptions: "Включить субтитры",
          disableCaptions: "Выключить субтитры",
          enterFullscreen: "На весь экран",
          exitFullscreen: "Выйти из полноэкранного режима",
          settings: "Настройки",
          speed: "Скорость",
          normal: "Обычная",
          quality: "Качество",
        },
      });
    }).catch(() => undefined);

    const failToNative = () => setUseNativePlayer(true);
    video.addEventListener("error", failToNative, { once: true });

    // Watchdog: if metadata doesn't arrive within 8s, fall back to iframe
    const watchdog = window.setTimeout(() => {
      if (!cancelled && (!video.readyState || video.readyState < 1)) {
        failToNative();
      }
    }, 8000);
    const clearWatchdog = () => window.clearTimeout(watchdog);
    video.addEventListener("loadedmetadata", clearWatchdog, { once: true });

    if (dashUrl) {
      import("dashjs").then(({ MediaPlayer }) => {
        if (cancelled || !videoRef.current) return;
        try {
          dash = MediaPlayer().create();
          dash.updateSettings({
            streaming: {
              buffer: { stableBufferTime: 30, bufferTimeAtTopQuality: 30 },
              retryIntervals: { MPD: 800, Fragment: 800 },
              retryAttempts: { MPD: 5, Fragment: 5 },
            },
          });
          dash.on(MediaPlayer.events.ERROR, failToNative);
          dash.on(MediaPlayer.events.PLAYBACK_ERROR, failToNative);
          dash.initialize(videoRef.current, dashUrl, true);
        } catch (err) {
          console.warn("[DASH player failed]", err);
          failToNative();
        }
      }).catch(() => failToNative());
    } else if (hlsUrl) {
      video.src = hlsUrl;
      video.play().catch(() => undefined);
    }

    return () => {
      cancelled = true;
      window.clearTimeout(watchdog);
      video.removeEventListener("error", failToNative);
      video.removeEventListener("loadedmetadata", clearWatchdog);
      try { dash?.reset(); } catch { /* noop */ }
      try { plyr?.destroy(); } catch { /* noop */ }
    };
  }, [dashUrl, hlsUrl, manifestUrl, useNativePlayer]);


  if (loading) {
    return (
      <div className="h-[min(85vh,820px)] aspect-[9/16] max-w-[95vw] bg-muted mx-auto flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (useNativePlayer) {
    return (
      <iframe
        title={title}
        src={playerUrl}
        className="block h-[min(85vh,820px)] aspect-[9/16] max-w-[95vw] bg-muted mx-auto"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        allow="autoplay; fullscreen; encrypted-media; accelerometer; gyroscope; picture-in-picture; clipboard-write; web-share; screen-wake-lock"
        frameBorder="0"
      />
    );
  }

  if (manifestUrl) {
    return (
      <div
        className="relative h-[min(85vh,820px)] aspect-[9/16] max-w-[95vw] bg-black mx-auto overflow-hidden [&_.plyr]:h-full [&_.plyr]:w-full [&_.plyr--video]:bg-black [&_.plyr__video-wrapper]:h-full [&_.plyr__video-wrapper]:bg-black [&_.plyr__control--overlaid]:bg-accent [&_.plyr__control--overlaid]:text-accent-foreground [&_.plyr--full-ui_input[type=range]]:text-primary [&_.plyr__control:hover]:bg-accent [&_.plyr__control:hover]:text-accent-foreground"
        onContextMenu={onContextMenu}
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline

          preload="auto"
          poster={resolved?.thumbnail || undefined}
          controlsList="nodownload noremoteplayback"
          disablePictureInPicture
          disableRemotePlayback
          onDragStart={(e) => e.preventDefault()}
          className="h-full w-full bg-black object-contain"
        />
        <span className="sr-only">{title}</span>
      </div>
    );
  }


  return (
    <div className="h-[min(85vh,820px)] aspect-[9/16] max-w-[95vw] bg-muted mx-auto flex flex-col items-center justify-center gap-4 p-6 text-center">
      <Video className="w-12 h-12 text-muted-foreground" />
      <div>
        <p className="font-medium text-foreground">Не удалось подготовить встроенный плеер.</p>
        <p className="text-sm text-muted-foreground mt-2">Откройте видео отдельно.</p>
      </div>
      <Button type="button" variant="outline" onClick={() => window.open(playerUrl, "_blank", "noopener,noreferrer")}>
        <Link2 className="w-4 h-4 mr-2" />
        Открыть видео отдельно
      </Button>
      <span className="sr-only">{title}</span>
    </div>
  );
}

function VideoCaseCard({
  c, isAdmin, onSelect, onEdit, onDelete, onReaction, onContextMenu, isEmbedCode, getVideoType,
}: {
  c: VideoCase;
  isAdmin: boolean;
  onSelect: (v: VideoCase) => void;
  onEdit: (v: VideoCase) => void;
  onDelete: (id: string) => void;
  onReaction: (id: string, type: "like" | "dislike") => void;
  onContextMenu: (e: React.MouseEvent) => void;
  isEmbedCode: (p: string) => boolean;
  getVideoType: (u: string) => string;
}) {
  return (
    <Card className="group overflow-hidden hover:shadow-lg transition-shadow h-full flex flex-col" onContextMenu={onContextMenu}>
      <div
        className="aspect-[3/4] bg-black relative cursor-pointer overflow-hidden"
        onClick={() => onSelect(c)}
      >
        {c.thumbnail_path ? (
          <img
            src={c.thumbnail_path}
            alt={c.title}
            className="absolute inset-0 w-full h-full object-cover"
            onContextMenu={onContextMenu}
            onDragStart={(e) => e.preventDefault()}
          />
        ) : isEmbedCode(c.video_path) ? (
          <div className="w-full h-full flex items-center justify-center">
            <Video className="w-12 h-12 text-muted-foreground" />
          </div>
        ) : (
          <video
            className="absolute inset-0 w-full h-full object-cover"
            preload="metadata"
            playsInline
            muted
            controlsList="nodownload"
            disablePictureInPicture
            disableRemotePlayback
            onContextMenu={onContextMenu}
            onDragStart={(e) => e.preventDefault()}
          >
            <source src={c.video_path + "#t=0.1"} type={getVideoType(c.video_path)} />
            <source src={c.video_path + "#t=0.1"} type="video/mp4" />
          </video>
        )}
        <div className="absolute inset-0 bg-black/30 flex items-center justify-center group-hover:bg-black/50 transition-colors">
          <div className="w-16 h-16 rounded-full bg-accent/90 flex items-center justify-center shadow-lg">
            <Play className="w-8 h-8 text-accent-foreground ml-1" />
          </div>
        </div>
      </div>
      <CardContent className="p-4 flex flex-col flex-1">
        <h3 className="font-semibold text-foreground mb-1 line-clamp-2 min-h-[3rem]">{c.title}</h3>
        <p className="text-sm text-muted-foreground mb-3 line-clamp-2 min-h-[2.5rem]">{c.description || ""}</p>
        <div className="flex items-center justify-between mt-auto">
          <ReactionButtons caseItem={c} onReaction={onReaction} compact />
          {isAdmin && (
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground hover:text-primary"
                onClick={(e) => { e.stopPropagation(); onEdit(c); }}
              >
                <Pencil className="w-4 h-4" />
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Удалить видео-кейс?</AlertDialogTitle>
                    <AlertDialogDescription>
                      «{c.title}» будет удалён без возможности восстановления.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Отмена</AlertDialogCancel>
                    <AlertDialogAction onClick={() => onDelete(c.id)} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                      Удалить
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function ReactionButtons({ caseItem, onReaction, compact }: { caseItem: VideoCase; onReaction: (id: string, type: "like" | "dislike") => void; compact?: boolean }) {
  const size = compact ? "sm" : "default";
  const iconSize = compact ? "w-4 h-4" : "w-5 h-5";

  return (
    <div className="flex items-center gap-2">
      <Button
        variant={caseItem.user_reaction === "like" ? "default" : "outline"}
        size={size}
        onClick={(e) => { e.stopPropagation(); onReaction(caseItem.id, "like"); }}
        className="gap-1"
      >
        <ThumbsUp className={iconSize} />
        <span>{caseItem.likes}</span>
      </Button>
      <Button
        variant={caseItem.user_reaction === "dislike" ? "destructive" : "outline"}
        size={size}
        onClick={(e) => { e.stopPropagation(); onReaction(caseItem.id, "dislike"); }}
        className="gap-1"
      >
        <ThumbsDown className={iconSize} />
        <span>{caseItem.dislikes}</span>
      </Button>
    </div>
  );
}

export default VideoCases;
