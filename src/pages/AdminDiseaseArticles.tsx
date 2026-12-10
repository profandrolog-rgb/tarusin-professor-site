import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { ArrowLeft, Plus, Pencil, Trash2, Loader2, Video, Headphones, FileText, Eye, EyeOff, LayoutGrid, List as ListIcon, Image as ImageIcon, X, Languages, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import ArticleMarkdownEditor, { type ArticleMarkdownEditorHandle } from "@/components/parents/ArticleMarkdownEditor";
import EnTranslationPanel from "@/components/admin/EnTranslationPanel";
import BentoImageEditor from "@/components/parents/BentoImageEditor";
import DiseaseBentoCard from "@/components/parents/DiseaseBentoCard";
import type { BentoImageData } from "@/components/parents/BentoImageCell";

import { mergePersistedGalleryFiles } from "@/lib/markdown/galleryMarkers";
import { reportLoadError } from "@/lib/reportLoadError";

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

const emptyForm = {
  title: "",
  slug: "",
  age_group: "children" as "children" | "adults",
  category: "general",
  keywords: "",
  description: "",
  article_content: "",
  is_published: false,
  card_annotation: "",
  card_background_path: null as string | null,
  bento_image_1: null as BentoImageData | null,
  bento_image_2: null as BentoImageData | null,
  bento_image_3: null as BentoImageData | null,
};

const AdminDiseaseArticles = () => {
  const { user, isAdmin, isEditor, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const canEdit = isAdmin || isEditor;
  const [articles, setArticles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [cardBgFile, setCardBgFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [filterAgeGroup, setFilterAgeGroup] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"list" | "cards">(() => {
    if (typeof window === "undefined") return "list";
    return (localStorage.getItem("disease-articles-view-mode") as "list" | "cards") || "list";
  });
  useEffect(() => {
    if (typeof window !== "undefined") localStorage.setItem("disease-articles-view-mode", viewMode);
  }, [viewMode]);
  const articleEditorRef = useRef<ArticleMarkdownEditorHandle>(null);

  useEffect(() => {
    if (!authLoading && (!user || !canEdit)) {
      navigate("/auth", { state: { from: "/admin/disease-articles" } });
    }
  }, [user, canEdit, authLoading, navigate]);

  const fetchArticles = async () => {
    setLoading(true);
    const { data, error: loadErr1 } = await supabase
      .from("disease_articles")
      .select("*")
      .order("sort_order", { ascending: true });
    if (loadErr1) reportLoadError("disease_articles", loadErr1);
    setArticles(data || []);
    setLoading(false);
  };

  useEffect(() => {
    if (user && canEdit) fetchArticles();
  }, [user, canEdit]);

  const generateSlug = (title: string) =>
    title.toLowerCase()
      .replace(/[а-яё]/g, (c) => {
        const map: Record<string, string> = {а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'yo',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'h',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya'};
        return map[c] || c;
      })
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setVideoFile(null);
    setAudioFile(null);
    setCardBgFile(null);
    setDialogOpen(true);
  };

  const openEdit = (article: any) => {
    setEditing(article);
    setForm({
      title: article.title,
      slug: article.slug,
      age_group: article.age_group,
      category: article.category,
      keywords: (article.keywords || []).join(", "),
      description: article.description || "",
      article_content: article.article_content || "",
      is_published: article.is_published,
      card_annotation: article.card_annotation || "",
      card_background_path: article.card_background_path || null,
      bento_image_1: (article.bento_image_1 as BentoImageData) || null,
      bento_image_2: (article.bento_image_2 as BentoImageData) || null,
      bento_image_3: (article.bento_image_3 as BentoImageData) || null,
    });
    setVideoFile(null);
    setAudioFile(null);
    setCardBgFile(null);
    setDialogOpen(true);
  };

  const uploadFile = async (file: File, folder: string): Promise<string> => {
    const ext = file.name.split('.').pop();
    const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
    const { error } = await supabase.storage.from("disease-media").upload(path, file);
    if (error) throw error;
    return path;
  };

  const getMediaUrl = (path: string | null) => {
    if (!path) return null;
    return supabase.storage.from("disease-media").getPublicUrl(path).data.publicUrl;
  };

  const handleSave = async () => {
    if (!form.title.trim()) {
      toast({ title: "Введите название", variant: "destructive" });
      return;
    }

    setSaving(true);
    setUploading(true);

    try {
      let video_path = editing?.video_path || null;
      let audio_path = editing?.audio_path || null;

      if (videoFile) {
        video_path = await uploadFile(videoFile, "videos");
      }
      if (audioFile) {
        audio_path = await uploadFile(audioFile, "audio");
      }
      let card_background_path: string | null = form.card_background_path;
      if (cardBgFile) {
        card_background_path = await uploadFile(cardBgFile, "card-bg");
      }

      const slug = form.slug.trim() || generateSlug(form.title);
      const keywords = form.keywords.split(",").map(k => k.trim()).filter(Boolean);

      let syncedArticleContent = articleEditorRef.current?.getMarkdown() ?? form.article_content;
      if (editing?.id) {
        const { data: freshArticle, error: freshError } = await supabase
          .from("disease_articles")
          .select("article_content")
          .eq("id", editing.id)
          .maybeSingle();
        if (freshError) throw freshError;
        syncedArticleContent = mergePersistedGalleryFiles(
          syncedArticleContent,
          (freshArticle as any)?.article_content || "",
        );
      }

      const payload = {
        title: form.title,
        slug,
        age_group: form.age_group,
        category: form.category,
        keywords,
        description: form.description || null,
        article_content: syncedArticleContent || null,
        video_path,
        audio_path,
        is_published: form.is_published,
        card_annotation: form.card_annotation?.trim() || null,
        card_background_path,
        bento_image_1: form.bento_image_1 as any,
        bento_image_2: form.bento_image_2 as any,
        bento_image_3: form.bento_image_3 as any,
      };

      if (editing) {
        const { error } = await supabase
          .from("disease_articles")
          .update(payload)
          .eq("id", editing.id);
        if (error) throw error;
        toast({ title: "Статья обновлена" });
      } else {
        const { error } = await supabase
          .from("disease_articles")
          .insert(payload);
        if (error) throw error;
        toast({ title: "Статья создана" });
      }

      setDialogOpen(false);
      fetchArticles();
    } catch (err: any) {
      toast({ title: "Ошибка", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
      setUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    const { error } = await supabase.from("disease_articles").delete().eq("id", id);
    if (error) {
      toast({ title: "Ошибка удаления", variant: "destructive" });
    } else {
      toast({ title: "Статья удалена" });
      fetchArticles();
    }
  };

  const togglePublish = async (article: any) => {
    const { error } = await supabase
      .from("disease_articles")
      .update({ is_published: !article.is_published })
      .eq("id", article.id);
    if (!error) fetchArticles();
  };

  if (authLoading || !user || !canEdit) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  const filtered = filterAgeGroup === "all"
    ? articles
    : articles.filter(a => a.age_group === filterAgeGroup);

  return (
    <div className="min-h-screen bg-background">
      <div className="container mx-auto px-4 py-8">
        <Link to="/admin" className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground mb-6 transition-colors">
          <ArrowLeft className="w-4 h-4" />
          Панель управления
        </Link>

        <div className="flex items-center justify-between mb-8 flex-wrap gap-3">
          <div>
            <h1 className="text-3xl font-bold text-foreground mb-2">Материалы о заболеваниях</h1>
            <p className="text-muted-foreground">Управление контентом для раздела «Для родителей и пациентов»</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-border overflow-hidden">
              <Button
                type="button"
                variant={viewMode === "list" ? "default" : "ghost"}
                size="sm"
                className="rounded-none"
                onClick={() => setViewMode("list")}
                title="Списком"
              >
                <ListIcon className="w-4 h-4" />
              </Button>
              <Button
                type="button"
                variant={viewMode === "cards" ? "default" : "ghost"}
                size="sm"
                className="rounded-none"
                onClick={() => setViewMode("cards")}
                title="Карточками"
              >
                <LayoutGrid className="w-4 h-4" />
              </Button>
            </div>
            <Button onClick={openCreate} className="gap-2">
              <Plus className="w-4 h-4" />
              Добавить материал
            </Button>
          </div>
        </div>

        {/* Filter */}
        <div className="flex gap-2 mb-6">
          <Badge variant={filterAgeGroup === "all" ? "default" : "outline"} className="cursor-pointer" onClick={() => setFilterAgeGroup("all")}>Все</Badge>
          <Badge variant={filterAgeGroup === "children" ? "default" : "outline"} className="cursor-pointer" onClick={() => setFilterAgeGroup("children")}>Детские</Badge>
          <Badge variant={filterAgeGroup === "adults" ? "default" : "outline"} className="cursor-pointer" onClick={() => setFilterAgeGroup("adults")}>Взрослые</Badge>
        </div>

        {loading ? (
          <div className="text-center py-12"><Loader2 className="w-8 h-8 animate-spin mx-auto text-primary" /></div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">Нет материалов. Нажмите «Добавить материал».</div>
        ) : viewMode === "cards" ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map((article) => {
              const bg = getMediaUrl(article.card_background_path);
              return (
                <Card
                  key={article.id}
                  className="relative overflow-hidden h-56 flex flex-col justify-end border border-border hover:shadow-lg transition-shadow cursor-pointer group"
                  onClick={() => openEdit(article)}
                >
                  {bg && (
                    <>
                      <img src={bg} alt="" className="absolute inset-0 w-full h-full object-cover opacity-30 group-hover:opacity-40 transition-opacity" />
                      <div className="absolute inset-0 bg-gradient-to-t from-background via-background/70 to-background/30" />
                    </>
                  )}
                  <div className="relative z-10 p-4">
                    <div className="flex items-center gap-1.5 mb-1">
                      {article.video_path && <Video className="w-3.5 h-3.5 text-blue-500" />}
                      {article.audio_path && <Headphones className="w-3.5 h-3.5 text-purple-500" />}
                      {article.article_content && <FileText className="w-3.5 h-3.5 text-green-500" />}
                      {!article.is_published && <Badge variant="outline" className="text-[10px] text-orange-500 border-orange-300 ml-auto">Черновик</Badge>}
                    </div>
                    <h3 className="text-base font-semibold text-foreground line-clamp-2 mb-1">{article.title}</h3>
                    {(article.card_annotation || article.description) && (
                      <p className="text-xs text-muted-foreground line-clamp-2 italic">
                        {article.card_annotation || article.description}
                      </p>
                    )}
                    <div className="flex gap-1 mt-2">
                      <Badge variant="outline" className="text-[10px]">
                        {article.age_group === "children" ? "Детские" : "Взрослые"}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">
                        {categoryLabels[article.category] || article.category}
                      </Badge>
                    </div>
                  </div>
                  <div className="absolute top-2 right-2 z-20 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <Button
                      variant="secondary"
                      size="icon"
                      className="h-7 w-7"
                      title="Отправить в Оркестратор для повторного ревью"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate("/admin/article-orchestrator", {
                          state: { recheck: { id: article.id, kind: "disease_articles", title: article.title } },
                        });
                      }}
                    >
                      <Sparkles className="w-3 h-3 text-amber-500" />
                    </Button>
                    <Button variant="secondary" size="icon" className="h-7 w-7" onClick={(e) => { e.stopPropagation(); togglePublish(article); }}>
                      {article.is_published ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                    </Button>
                  </div>

                </Card>
              );
            })}
          </div>
        ) : (
          <div className="grid gap-4 min-w-0">
            {filtered.map((article) => (
              <Card key={article.id} className="min-w-0 overflow-hidden">
                <CardContent className="p-4 flex items-center justify-between min-w-0 w-full">
                  <div className="flex items-center gap-4 flex-1 min-w-0">
                    <div className="flex gap-1.5">
                      {article.video_path && <Video className="w-4 h-4 text-blue-500" />}
                      {article.audio_path && <Headphones className="w-4 h-4 text-purple-500" />}
                      {article.article_content && <FileText className="w-4 h-4 text-green-500" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground truncate">{article.title}</span>
                        <Badge variant="outline" className="text-xs flex-shrink-0">
                          {article.age_group === "children" ? "Детские" : "Взрослые"}
                        </Badge>
                        <Badge variant="secondary" className="text-xs flex-shrink-0">
                          {categoryLabels[article.category] || article.category}
                        </Badge>
                        {!article.is_published && (
                          <Badge variant="outline" className="text-xs text-orange-500 border-orange-300 flex-shrink-0">Черновик</Badge>
                        )}
                      </div>
                      {article.description && (
                        <p className="text-sm text-muted-foreground truncate mt-0.5">{article.description}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 ml-4 flex-shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      title="В Оркестратор (полный цикл ИИ-ревью и переопубликация)"
                      onClick={() => navigate("/admin/article-orchestrator", {
                        state: { recheck: { id: article.id, kind: "disease_articles", title: article.title } },
                      })}
                    >
                      <Sparkles className="w-4 h-4 text-amber-500" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => togglePublish(article)} title={article.is_published ? "Снять с публикации" : "Опубликовать"}>
                      {article.is_published ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                    </Button>

                    <Button variant="ghost" size="icon" onClick={() => openEdit(article)}>
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="ghost" size="icon" className="text-destructive hover:text-destructive">
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Удалить «{article.title}»?</AlertDialogTitle>
                          <AlertDialogDescription>Это действие нельзя отменить. Все связанные файлы также будут удалены.</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Отмена</AlertDialogCancel>
                          <AlertDialogAction onClick={() => handleDelete(article.id)} className="bg-destructive text-destructive-foreground">Удалить</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* Create/Edit Dialog */}
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="max-w-5xl max-h-[90vh] flex flex-col p-0 gap-0">
            <DialogHeader className="px-6 pt-6 pb-4 border-b shrink-0 flex flex-row items-center justify-between gap-4 space-y-0">
              <DialogTitle className="flex-1">{editing ? "Редактирование материала" : "Новый материал о заболевании"}</DialogTitle>
              <div className="flex gap-2 shrink-0">
                <Button variant="outline" size="sm" onClick={() => setDialogOpen(false)}>Отмена</Button>
                <Button size="sm" onClick={handleSave} disabled={saving}>
                  {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                  {uploading && saving ? "Загрузка..." : editing ? "Сохранить" : "Создать"}
                </Button>
              </div>
            </DialogHeader>

            <div className="space-y-6 overflow-y-auto px-6 py-6">
              {/* Basic info */}
              <div className="grid gap-4">
                <div>
                  <Label>Название заболевания *</Label>
                  <Input
                    value={form.title}
                    onChange={(e) => {
                      setForm({ ...form, title: e.target.value, slug: form.slug || generateSlug(e.target.value) });
                    }}
                    placeholder="Например: Варикоцеле"
                  />
                </div>

                <div>
                  <Label>URL-адрес (slug) *</Label>
                  <Input
                    value={form.slug}
                    onChange={(e) => setForm({ ...form, slug: e.target.value })}
                    placeholder="varikotsele"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    Адрес страницы: /for-parents/<span className="font-mono">{form.slug || "..."}</span>. Автогенерируется из названия, можно отредактировать.
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="mt-1 h-7 px-2 text-xs"
                    onClick={() => setForm({ ...form, slug: generateSlug(form.title) })}
                  >
                    Сгенерировать заново из названия
                  </Button>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Возрастная группа</Label>
                    <Select value={form.age_group} onValueChange={(v) => setForm({ ...form, age_group: v as any })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="children">О детских болезнях</SelectItem>
                        <SelectItem value="adults">О взрослых болезнях</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Категория</Label>
                    <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {Object.entries(categoryLabels).map(([key, label]) => (
                          <SelectItem key={key} value={key}>{label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div>
                  <Label>Краткое описание</Label>
                  <Textarea
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="Краткое описание для карточки"
                    rows={2}
                  />
                </div>

                <div>
                  <Label>Ключевые слова (через запятую)</Label>
                  <Input
                    value={form.keywords}
                    onChange={(e) => setForm({ ...form, keywords: e.target.value })}
                    placeholder="варикоцеле, яичко, боль, подросток"
                  />
                </div>

                {/* Card view settings */}
                <div className="border border-border rounded-lg p-3 space-y-3 bg-muted/30">
                  <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <LayoutGrid className="w-4 h-4" /> Настройки карточки (вид «карточками»)
                  </div>
                  <div>
                    <Label className="text-xs">Короткая аннотация под карточкой</Label>
                    <Input
                      value={form.card_annotation}
                      onChange={(e) => setForm({ ...form, card_annotation: e.target.value })}
                      placeholder="1–2 предложения, видны под названием на карточке"
                      maxLength={180}
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    {(cardBgFile || form.card_background_path) && (
                      <div className="relative w-20 h-14 rounded overflow-hidden border border-border flex-shrink-0">
                        <img
                          src={cardBgFile ? URL.createObjectURL(cardBgFile) : getMediaUrl(form.card_background_path)!}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <label className="inline-flex items-center gap-2 cursor-pointer text-sm text-muted-foreground hover:text-foreground">
                      <ImageIcon className="w-4 h-4" />
                      <span>{cardBgFile || form.card_background_path ? "Заменить фон карточки" : "Загрузить фон карточки"}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) setCardBgFile(f);
                        }}
                      />
                    </label>
                    {(cardBgFile || form.card_background_path) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setCardBgFile(null);
                          setForm({ ...form, card_background_path: null });
                        }}
                      >
                        <X className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Изображение отображается полупрозрачным фоном карточки, текст — поверх.
                  </p>
                </div>

                {/* Bento 3-image strip */}
                <div className="border border-border rounded-lg p-3 space-y-3 bg-muted/30">
                  <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <ImageIcon className="w-4 h-4" /> Три изображения для бенто-карточки
                  </div>
                  <p className="text-xs text-muted-foreground -mt-1">
                    Показываются только на большой (featured) карточке в режиме «Плитка» и тонкой полосой под текстом в режиме «Список». Перетащите точку внутри рамки — центр кадра, ползунком отрегулируйте масштаб.
                  </p>
                  <div className="grid grid-cols-3 gap-3">
                    <BentoImageEditor
                      label="Изображение 1"
                      value={form.bento_image_1}
                      onChange={(v) => setForm({ ...form, bento_image_1: v })}
                    />
                    <BentoImageEditor
                      label="Изображение 2"
                      value={form.bento_image_2}
                      onChange={(v) => setForm({ ...form, bento_image_2: v })}
                    />
                    <BentoImageEditor
                      label="Изображение 3"
                      value={form.bento_image_3}
                      onChange={(v) => setForm({ ...form, bento_image_3: v })}
                    />
                  </div>

                  {(form.title || form.bento_image_1?.path || form.bento_image_2?.path || form.bento_image_3?.path) && (
                    <div className="pt-3 border-t border-border/60">
                      <div className="text-xs font-medium text-muted-foreground mb-2">Предпросмотр большой карточки</div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4" style={{ gridAutoRows: "minmax(140px, auto)" }}>
                        <DiseaseBentoCard
                          featured
                          categoryLabel={categoryLabels[form.category] || form.category}
                          article={{
                            id: editing?.id || "preview",
                            slug: form.slug || "preview",
                            title: form.title || "Название заболевания",
                            description: form.description || null,
                            thumbnail_path: form.card_background_path,
                            category: form.category,
                            bento_image_1: form.bento_image_1,
                            bento_image_2: form.bento_image_2,
                            bento_image_3: form.bento_image_3,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Content tabs */}
              <Tabs defaultValue="video">
                <TabsList className="w-full grid grid-cols-4">
                  <TabsTrigger value="video" className="gap-1.5">
                    <Video className="w-3.5 h-3.5" /> Видео
                  </TabsTrigger>
                  <TabsTrigger value="audio" className="gap-1.5">
                    <Headphones className="w-3.5 h-3.5" /> Подкаст
                  </TabsTrigger>
                  <TabsTrigger value="text" className="gap-1.5">
                    <FileText className="w-3.5 h-3.5" /> Статья
                  </TabsTrigger>
                  <TabsTrigger value="en" className="gap-1.5">
                    <Languages className="w-3.5 h-3.5" /> EN
                  </TabsTrigger>
                </TabsList>


                <TabsContent value="video" className="space-y-3 mt-4">
                  <div>
                    <Label>Видеоролик о заболевании</Label>
                    <Input
                      type="file"
                      accept="video/*"
                      onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
                      className="mt-1"
                    />
                    {editing?.video_path && !videoFile && (
                      <p className="text-xs text-green-600 mt-1">✓ Видео загружено: {editing.video_path.split('/').pop()}</p>
                    )}
                    {videoFile && (
                      <p className="text-xs text-blue-600 mt-1">Выбрано: {videoFile.name} ({(videoFile.size / 1024 / 1024).toFixed(1)} МБ)</p>
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="audio" className="space-y-3 mt-4">
                  <div>
                    <Label>Аудиоподкаст (MP3)</Label>
                    <Input
                      type="file"
                      accept="audio/*"
                      onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
                      className="mt-1"
                    />
                    {editing?.audio_path && !audioFile && (
                      <p className="text-xs text-green-600 mt-1">✓ Аудио загружено: {editing.audio_path.split('/').pop()}</p>
                    )}
                    {audioFile && (
                      <p className="text-xs text-blue-600 mt-1">Выбрано: {audioFile.name} ({(audioFile.size / 1024 / 1024).toFixed(1)} МБ)</p>
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="text" className="space-y-3 mt-4">
                  <div>
                    <Label>Текст статьи (markdown)</Label>
                    <ArticleMarkdownEditor
                      key={`editor-${editing?.id || "new"}-${dialogOpen ? "open" : "closed"}`}
                      ref={articleEditorRef}
                      value={form.article_content}
                      onChange={(v) => setForm((prev) => ({ ...prev, article_content: v }))}
                      onSaveAsIs={handleSave}
                      saving={saving}
                      draftKey={editing?.id || "new"}
                      draftMeta={{
                        title: form.title,
                        slug: form.slug,
                        description: form.description,
                        tags: form.keywords,
                        articleId: editing?.id ?? null,
                      }}
                    />

                    <p className="text-xs text-muted-foreground mt-1">
                      Загрузите .docx, отформатируйте AI, добавьте маркеры галерей. Фото можно вставить позже на странице статьи.
                    </p>
                  </div>
                </TabsContent>

                <TabsContent value="en" className="space-y-3 mt-4">
                  <EnTranslationPanel entity_type="disease_article" entity_id={editing?.id ?? null} />
                </TabsContent>
              </Tabs>


              {/* Publish toggle */}
              <div className="flex items-center justify-between border-t pt-4">
                <div className="flex items-center gap-2">
                  <Label className="text-sm">Статус:</Label>
                  <Badge
                    variant={form.is_published ? "default" : "outline"}
                    className="cursor-pointer"
                    onClick={() => setForm({ ...form, is_published: !form.is_published })}
                  >
                    {form.is_published ? "Опубликовано" : "Черновик"}
                  </Badge>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setDialogOpen(false)}>Отмена</Button>
                  <Button onClick={handleSave} disabled={saving}>
                    {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                    {uploading && saving ? "Загрузка файлов..." : editing ? "Сохранить" : "Создать"}
                  </Button>
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
};

export default AdminDiseaseArticles;
