import { useLoaderData, Link } from "react-router-dom";
import { Phone, CalendarDays, ArrowLeft, ExternalLink, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import PageMeta from "@/components/PageMeta";
import JsonLd from "@/components/JsonLd";
import Footer from "@/components/Footer";
import { reviews } from "@/components/ReviewsSection";
import professorPhoto from "@/assets/professor-photo.webp";
import { trackGoal } from "@/lib/siteMetrics";
import { activeLandingClinics, landingPrices, pediatricLandingSchema, type LandingDisease } from "@/lib/pediatricLanding";
import type { LandingPageConfig } from "@/lib/landingPages";

const profiles = [
  { name: "ПроДокторов", url: "https://prodoctorov.ru/moskva/vrach/32554-tarusin/" },
  { name: "Яндекс", url: "https://yandex.ru/medicine/doctor/tarusin_dmitriy_FoTXtQPJy5wOJ" },
  { name: "DocDoc", url: "https://docdoc.ru/doctor/Tarusin_Dmitriy" },
];

function BookingActions({ details = false }: { details?: boolean }) {
  const clinic = activeLandingClinics()[0];
  return <div className="flex flex-wrap gap-3">
    {clinic && <Button asChild size="lg"><a href={`tel:${clinic.phone}`}><Phone className="mr-2 h-4 w-4" />Позвонить</a></Button>}
    <Button asChild size="lg" variant="outline"><Link to="/contacts/" onClick={() => trackGoal("click_booking")}><CalendarDays className="mr-2 h-4 w-4" />Записаться</Link></Button>
    {details && <Button asChild size="lg" variant="outline"><a href="/">Подробнее</a></Button>}
  </div>;
}

export default function ConsultationLanding({ page }: { page: LandingPageConfig }) {
  const { diseases } = useLoaderData() as { diseases: LandingDisease[] };
  return <div className="min-h-screen bg-background text-foreground">
    <PageMeta title={page.title} description={page.description} path={page.path} lang="ru" />
    <JsonLd data={pediatricLandingSchema(page)} />
    <header className="border-b border-border bg-secondary/40">
      <div className="mx-auto max-w-4xl px-4 py-8 md:py-12">
        <Link to="/" className="mb-6 inline-flex items-center gap-2 text-sm text-primary"><ArrowLeft className="h-4 w-4" />Профессор Тарусин Д.И.</Link>
        <h1 className="mb-6 text-3xl font-bold leading-tight md:text-4xl">{page.h1}</h1>
        <div className="mb-6 flex items-start gap-4">
          <img src={professorPhoto} alt="Профессор Тарусин Дмитрий Игоревич" width="96" height="128" className="h-auto w-20 shrink-0 rounded-lg md:w-24" />
          <div className="max-w-2xl space-y-2 leading-relaxed">
            {page.introduction.map(text => <p key={text}>{text}</p>)}
          </div>
        </div>
        <BookingActions details />
      </div>
    </header>
    <main className="mx-auto max-w-4xl px-4">
      {page.topics.length > 0 && <section className="border-b border-border py-8">
        <h2 className="mb-5 text-2xl font-semibold">С чем обращаются</h2>
        <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          {page.topics.map(topic => {
            const article = diseases.find(d => d.slug === topic.articleSlug);
            if (!topic.title && !article) return null;
            return <li key={topic.title || topic.articleSlug}>
              {topic.text ? <><h3 className="font-semibold">{topic.title}</h3><p className="mt-2 leading-relaxed">{topic.text}</p>{article && <Link to={`/for-parents/${article.slug}/`} className="mt-2 inline-block text-primary hover:underline">Статья: {article.title}</Link>}</> : article ? <Link to={`/for-parents/${article.slug}/`} className="text-primary underline-offset-4 hover:underline">{topic.title || article.title}</Link> : topic.title}
            </li>;
          })}
        </ul>
      </section>}
      {page.operations && <section className="border-b border-border py-8">
        <h2 className="mb-5 text-2xl font-semibold">{page.operations.heading ?? "Операции у взрослых"}</h2>
        {page.operations.requiresInPersonConsultation && <p className="mb-4 font-semibold">{page.operations.notice ?? "Операции у взрослых — ТОЛЬКО после очной консультации, никогда без неё."}</p>}
        <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">{page.operations.items.map(operation => {
          const article = page.operations?.linkArticles ? diseases.find(d => d.slug === operation.articleSlug) : undefined;
          return <li key={operation.title}>{article ? <Link to={`/for-parents/${article.slug}/`} className="text-primary underline-offset-4 hover:underline">{operation.title}</Link> : operation.title}</li>;
        })}</ul>
        {page.operations.pricing === "after-consultation" && <p className="mt-4 text-muted-foreground">Стоимость операций — по итогам консультации.</p>}
      </section>}
      {page.ultrasound && <section className="border-b border-border py-8">
        <h2 className="mb-5 text-2xl font-semibold">УЗИ</h2>
        <p className="mb-4">Я выполняю УЗИ сам. УЗИ репродуктивной системы — {landingPrices.find(p => p.name === "УЗИ репродуктивной системы")?.rubles.toLocaleString("ru-RU")} ₽.</p>
        <ul className="space-y-2">{page.ultrasound.map(name => <li key={name}>{name}</li>)}</ul>
        <p className="mt-4 text-sm text-muted-foreground">Стоимость уточняйте по телефону</p>
      </section>}
      <section className="border-b border-border py-8">
        <h2 className="mb-5 text-2xl font-semibold">Цены</h2>
        <table className="w-full text-left"><caption className="sr-only">Стоимость консультаций и УЗИ</caption><thead className="sr-only"><tr><th scope="col">Услуга</th><th scope="col">Стоимость</th></tr></thead><tbody>
          {landingPrices.map(p => <tr key={p.name} className="border-b border-border"><th scope="row" className="py-4 pr-3 font-normal">{p.name}</th><td className="whitespace-nowrap py-4 text-right font-semibold">{p.rubles.toLocaleString("ru-RU")} ₽</td></tr>)}
        </tbody></table>
        <p className="mt-4 text-sm text-muted-foreground">Стоимость уточняйте по телефону</p>
      </section>
      <section className="border-b border-border py-8">
        <h2 className="mb-5 text-2xl font-semibold">Где принимаю</h2>
        {activeLandingClinics().map(c => <div key={c.id} className="mb-6 space-y-3">
          <h3 className="text-xl font-semibold">{c.name}</h3>
          <p className="flex items-start gap-2"><MapPin className="mt-1 h-4 w-4 shrink-0 text-primary" />{c.address}</p>
          <a href={`tel:${c.phone}`} className="inline-flex items-center gap-2 text-primary"><Phone className="h-4 w-4" />{c.phoneLabel}</a>
          <p className="text-muted-foreground">Только по предварительной записи</p>
          {c.map && <iframe src={c.map} title={`Карта: ${c.name}`} loading="lazy" className="h-64 w-full border-0" allowFullScreen />}
        </div>)}
        <p>Онлайн-консультации — запись по телефону <a className="whitespace-nowrap text-primary" href="tel:+74953030000">+7 (495) 303-00-00</a>.</p>
        <Link to="/contacts/" className="mt-3 inline-block text-primary hover:underline">Все телефоны и схема проезда</Link>
      </section>
      <section className="border-b border-border py-8">
        <h2 className="mb-5 text-2xl font-semibold">Отзывы</h2>
        <div className="space-y-6">{reviews.slice(0, 3).map((r, index) => <figure key={index} className="border-l-2 border-primary pl-4">
          <blockquote className="leading-relaxed">{r.text}</blockquote>
          <figcaption className="mt-3 text-sm text-muted-foreground">{r.name} · {r.date} · {r.source}</figcaption>
        </figure>)}</div>
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-3">{profiles.map(p => <a key={p.url} href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-primary hover:underline">{p.name}<ExternalLink className="h-4 w-4" /></a>)}<Link to="/reviews/" className="text-primary hover:underline">Все отзывы на сайте</Link></div>
      </section>
      <section className="py-8"><h2 className="mb-5 text-2xl font-semibold">Запись на приём</h2><BookingActions /></section>
    </main>
    <Footer />
  </div>;
}