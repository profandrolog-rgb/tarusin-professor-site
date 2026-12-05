import { useEffect, useState } from "react";
import { ArrowLeft, BookOpen, Baby, User, FileText, ClipboardList } from "lucide-react";
import { Link, useLoaderData, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useTranslation } from "react-i18next";
import PageMeta from "@/components/PageMeta";
import UsefulMaterials from "@/components/parents/UsefulMaterials";
import DiseaseArticlesList from "@/components/parents/DiseaseArticlesList";
import PublicationsList from "@/components/parents/PublicationsList";
import PatientGuide from "@/components/parents/PatientGuide";
import type { ParentsLoaderData } from "@/loaders/parentsLoader";
import { trackGoal } from "@/lib/siteMetrics";

const VALID_TABS = ["useful", "children", "adults", "guide", "publications"] as const;

const ForParents = () => {
  const { i18n } = useTranslation();
  const isEn = i18n.language === "en";
  const loaderData = useLoaderData() as ParentsLoaderData | undefined;
  const initialArticles = loaderData?.articles || [];
  const [searchParams, setSearchParams] = useSearchParams();
  // Первый рендер (в т.ч. SSG-гидратация) всегда рисует "useful", чтобы
  // серверный HTML совпал с клиентским. После монтирования переключаемся
  // на вкладку из ?tab= — это устраняет hydration mismatch (React #418/#422)
  // и вторичный вылет в AppErrorBoundary.
  const [activeTab, setActiveTab] = useState<string>("useful");
  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam && (VALID_TABS as readonly string[]).includes(tabParam)) {
      setActiveTab(tabParam);
    }
  }, [searchParams]);

  return (
      <div className="min-h-screen bg-background select-none" onContextMenu={(e) => e.preventDefault()} onCopy={(e) => e.preventDefault()}>
        <PageMeta
          title={isEn ? "For Parents & Patients — Prof. Tarusin D.I." : "Для родителей и пациентов — материалы о мужском здоровье | проф. Тарусин Д.И."}
          description={isEn ? "Useful materials about men's health from Professor Tarusin: articles, videos and podcasts." : "Полезные материалы о мужском здоровье: статьи о детских и взрослых болезнях, видео, подкасты, памятки от проф. Тарусина."}
          path="/for-parents"
        />
        <header className="bg-primary text-primary-foreground py-12 md:py-20">
          <div className="container mx-auto px-4">
            <Link to="/" className="inline-flex items-center gap-2 text-primary-foreground/80 hover:text-primary-foreground mb-6 transition-colors">
              <ArrowLeft className="w-4 h-4" />{isEn ? "Back to Home" : "На главную"}
            </Link>
            <h1 className="text-3xl md:text-5xl font-bold mb-4">{isEn ? "For Parents & Patients" : "Для родителей и пациентов"}</h1>
            <p className="text-lg md:text-xl text-primary-foreground/80 max-w-2xl">
              {isEn ? "Useful materials about men's health: articles, videos and podcasts" : "Полезные материалы о мужском здоровье: статьи, видео и подкасты"}
            </p>
          </div>
        </header>

        <main className="container mx-auto px-4 py-12 md:py-16">
          <Tabs value={activeTab} onValueChange={(v) => { setActiveTab(v); const sp = new URLSearchParams(searchParams); sp.set("tab", v); setSearchParams(sp, { replace: true }); }} className="w-full">
            <TabsList className="w-full h-auto mb-10 flex gap-1 lg:grid lg:grid-cols-5 overflow-x-auto justify-start">
              <TabsTrigger value="useful" className="flex items-center gap-2 px-3 py-3 text-xs md:text-base whitespace-nowrap shrink-0 lg:shrink"><BookOpen className="w-4 h-4 hidden sm:block" />{isEn ? "Useful Materials" : "Полезные материалы"}</TabsTrigger>
              <TabsTrigger value="children" className="flex items-center gap-2 px-3 py-3 text-xs md:text-base whitespace-nowrap shrink-0 lg:shrink"><Baby className="w-4 h-4 hidden sm:block" />{isEn ? "Pediatric Conditions" : "О детских болезнях"}</TabsTrigger>
              <TabsTrigger value="adults" className="flex items-center gap-2 px-3 py-3 text-xs md:text-base whitespace-nowrap shrink-0 lg:shrink"><User className="w-4 h-4 hidden sm:block" />{isEn ? "Adult Conditions" : "О взрослых болезнях"}</TabsTrigger>
              <TabsTrigger value="guide" className="flex items-center gap-2 px-3 py-3 text-xs md:text-base whitespace-nowrap shrink-0 lg:shrink"><ClipboardList className="w-4 h-4 hidden sm:block" />{isEn ? "Patient Guide" : "Памятка пациенту"}</TabsTrigger>
              <TabsTrigger value="publications" className="flex items-center gap-2 px-3 py-3 text-xs md:text-base whitespace-nowrap shrink-0 lg:shrink"><FileText className="w-4 h-4 hidden sm:block" />{isEn ? "Publications" : "Публикации"}</TabsTrigger>
            </TabsList>
            <TabsContent value="useful"><UsefulMaterials /></TabsContent>
            <TabsContent value="children"><DiseaseArticlesList ageGroup="children" initialArticles={initialArticles} /></TabsContent>
            <TabsContent value="adults"><DiseaseArticlesList ageGroup="adults" initialArticles={initialArticles} /></TabsContent>
            <TabsContent value="guide"><PatientGuide /></TabsContent>
            <TabsContent value="publications"><PublicationsList /></TabsContent>
          </Tabs>
        </main>

        <section className="bg-secondary py-12 md:py-16">
          <div className="container mx-auto px-4 text-center">
            <h2 className="text-2xl md:text-3xl font-bold text-foreground mb-4">{isEn ? "Have Questions?" : "Остались вопросы?"}</h2>
            <p className="text-muted-foreground mb-8 max-w-xl mx-auto">
              {isEn ? "Come to me for a consultation and we'll figure everything out together" : "Приходите ко мне на консультацию, и мы всё решим"}
            </p>
            <Link to="/#contact" onClick={() => trackGoal("click_booking")}><Button size="lg" className="bg-accent hover:bg-accent/90 text-accent-foreground">{isEn ? "Book an Appointment" : "Записаться на приём"}</Button></Link>
          </div>
        </section>
      </div>
  );
};

export default ForParents;
