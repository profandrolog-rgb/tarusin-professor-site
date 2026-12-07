import Header from "@/components/Header";
import HeroSection from "@/components/HeroSection";
import AboutSection from "@/components/AboutSection";
import PioneersSection from "@/components/PioneersSection";
import ProfessorMessageSection from "@/components/ProfessorMessageSection";
import InternationalSection from "@/components/InternationalSection";
import ConsultationsSection from "@/components/ConsultationsSection";
import CoursesSection from "@/components/CoursesSection";
import ReviewsSection from "@/components/ReviewsSection";
import ContactSection from "@/components/ContactSection";
import Footer from "@/components/Footer";
import QASection from "@/components/QASection";
import StickyBottomPanel from "@/components/StickyBottomPanel";
import PageMeta from "@/components/PageMeta";
import SchemaOrg from "@/components/SchemaOrg";
import { Helmet } from "react-helmet-async";
import DiagnosticChecklist from "@/components/DiagnosticChecklist";
import ResultsCTA from "@/components/ResultsCTA";
import PatientJourney from "@/components/PatientJourney";
import ExitIntentPopup from "@/components/ExitIntentPopup";
import SmartSearch from "@/components/SmartSearch";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { HOME_TITLE, HOME_DESCRIPTION, HOME_TITLE_EN, HOME_DESCRIPTION_EN, PHYSICIAN_DESCRIPTION, PHYSICIAN_SPECIALTIES, PHYSICIAN_KNOWS_ABOUT } from "@/lib/physicianProfile";
// JSON-LD: Physician + worksFor MedicalClinics. Рейтинг не публикуем без расчёта из отзывов.
const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Physician",
      "@id": "https://tarusin.pro/#person",
      "name": "Профессор Тарусин Дмитрий Игоревич",
      "alternateName": "Tarusin Dmitry Igorevich",
      "image": "https://tarusin.pro/assets/professor-photo-DpatXHVQ.png",
      "url": "https://tarusin.pro/",
      "telephone": "+7-495-303-00-00",
      "medicalSpecialty": PHYSICIAN_SPECIALTIES,
      "description": PHYSICIAN_DESCRIPTION,
      "knowsAbout": PHYSICIAN_KNOWS_ABOUT,
      "knowsLanguage": ["ru", "en"],
      "memberOf": {
        "@type": "Organization",
        "name": "Российская академия естественных наук (РАЕН)"
      },
      "alumniOf": {
        "@type": "Organization",
        "name": "РМАПО"
      },
      "worksFor": [
        {
          "@type": "MedicalClinic",
          "name": "Клиника доктора Матара",
          "address": {
            "@type": "PostalAddress",
            "streetAddress": "Коровинское шоссе, 9, корп. 2",
            "addressLocality": "Москва",
            "addressCountry": "RU"
          },
          "telephone": "+7-495-303-00-00"
        }
      ],
      "sameAs": [
        "https://www.instagram.com/androlog_di",
        "https://t.me/+tMWpYqcllzo3NmYy",
        "https://vk.com/androlog_di",
        "https://dzen.ru/androlog_di",
        "https://www.youtube.com/@androlog_di"
      ]
    }
  ]
};

const Index = () => {
  const { i18n } = useTranslation();
  return (
    <div className="min-h-screen bg-background pb-14">
      <PageMeta
        title={i18n.language === "en" ? HOME_TITLE_EN : HOME_TITLE}
        description={i18n.language === "en" ? HOME_DESCRIPTION_EN : HOME_DESCRIPTION}
        path="/"
      />
      <Helmet>
        <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
      </Helmet>
      <SchemaOrg />
      <Header />
      <main>
        <HeroSection />
        <SmartSearch />
        <AboutSection />
        <PioneersSection />
        <ProfessorMessageSection />
        {/* <InternationalSection /> — hidden for redesign */}
        <DiagnosticChecklist />
        <ResultsCTA />
        <PatientJourney />
        <ConsultationsSection />
        {i18n.language !== "en" && <div className="container mx-auto flex flex-wrap justify-center gap-x-6 gap-y-3 px-4 pb-6 text-center"><Link to="/detskiy-urolog-androlog-moskva/" className="text-primary hover:underline">детский уролог-андролог в Москве</Link><Link to="/urolog-androlog-moskva/" className="text-primary hover:underline">уролог-андролог в Москве</Link><Link to="/detskiy-khirurg-moskva/" className="text-primary hover:underline">детский хирург в Москве</Link><Link to="/uzi-moshonki-moskva/" className="text-primary hover:underline">УЗИ мошонки и яичек в Москве</Link></div>}
        <CoursesSection />
        <ReviewsSection />
        <QASection />
        <ContactSection />
      </main>
      <Footer />
      <StickyBottomPanel />
      <ExitIntentPopup />
    </div>
  );
};

export default Index;
