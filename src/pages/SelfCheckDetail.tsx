import { useParams, Link, Navigate, useLoaderData } from "react-router-dom";
import type { SelfCheckLoaderData } from "@/loaders/publicContentLoader";
import { ArrowLeft } from "lucide-react";
import { usePublicChecklists } from "@/hooks/useChecklists";
import { Loader2 } from "lucide-react";
import ChecklistRunner from "@/components/self-check/ChecklistRunner";
import PageMeta from "@/components/PageMeta";
import JsonLd from "@/components/JsonLd";
import { buildSelfCheckJsonLd } from "@/lib/medicalSchema";
import Header from "@/components/Header";
import Footer from "@/components/Footer";

const SelfCheckDetail = () => {
  const { slug } = useParams<{ slug: string }>();
  const { data: queryList, isLoading: queryLoading } = usePublicChecklists();
  // Данные сборки (SSG) показываются, пока клиентский запрос не ответил.
  const loaderData = useLoaderData() as SelfCheckLoaderData | undefined;
  const list = queryList ?? loaderData?.checklists;
  const isLoading = queryLoading && !loaderData?.checklists;
  if (isLoading) return <div className="min-h-screen flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;
  const checklist = slug ? list?.find(c => c.slug === slug) : undefined;

  if (!checklist) return <Navigate to="/self-check" replace />;

  return (
    <>
      <PageMeta
        title={`${checklist.shortTitle} — Самодиагностика`}
        description={checklist.description}
        path={`/self-check/${checklist.slug}`}
      />
      <JsonLd data={buildSelfCheckJsonLd(checklist)} />
      <Header />
      <main className="min-h-screen bg-background">
        <section className="py-12 md:py-20">
          <div className="container mx-auto px-4">
            <Link
              to="/self-check"
              className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground mb-8 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Все тесты
            </Link>
            <ChecklistRunner checklist={checklist} />
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
};

export default SelfCheckDetail;
