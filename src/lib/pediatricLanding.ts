import { PHYSICIAN_DESCRIPTION, PHYSICIAN_SPECIALTIES, PHYSICIAN_KNOWS_ABOUT } from "./physicianProfile";
// Contact details copied from /contacts; the paused clinic is retained verbatim
// from the existing patient-chat reference, without modifying that function.
export const PEDIATRIC_PATH = "/detskiy-urolog-androlog-moskva/";
export const PEDIATRIC_TITLE = "Детский уролог-андролог в Москве — проф. Тарусин Д.И. | Запись на приём";
export const PEDIATRIC_DESCRIPTION = "Детский уролог-андролог, профессор, д.м.н., 42 года опыта. Приём в Москве и онлайн. Первичная консультация 10 000 ₽, УЗИ 5 900 ₽. Запись по телефону.";
export const NEMCHINOVKA_ENABLED = false;

export const landingClinics = [
  {
    id: "matara", name: "Клиника доктора Матара", enabled: true,
    address: "Москва, Коровинское шоссе, д. 9, к. 2",
    streetAddress: "Коровинское шоссе, д. 9, к. 2", locality: "Москва",
    phone: "+74953030000", phoneLabel: "+7 (495) 303-00-00",
    map: "https://yandex.ru/map-widget/v1/?ll=37.556500%2C55.893000&z=16&pt=37.556500%2C55.893000%2Cpm2rdm&l=map",
  },
  {
    id: "nemchinovka", name: "AVE-CLINIC", enabled: NEMCHINOVKA_ENABLED,
    address: "с. Немчиновка, 3-я Запрудная ул. 16",
    streetAddress: "3-я Запрудная ул. 16", locality: "Немчиновка",
    phone: "+74953748181", phoneLabel: "+7 (495) 374-81-81", map: null,
  },
];
export const activeLandingClinics = () => landingClinics.filter(c => c.enabled);
export const landingPrices = [
  { name: "Первичная консультация", rubles: 10000 },
  { name: "Повторная консультация", rubles: 8000 },
  { name: "УЗИ репродуктивной системы", rubles: 5900 },
];

// Only these topics are requested; publication is checked by the route loader.
export const landingDiseaseSlugs = [
  "kriptorhizm", "varicocele", "fimoz-u-malchikov", "gidrotsele-vodyanka-obolochek-yaichka",
  "pahovaya-gryzha-u-detey", "kista_semennogo_kanatika", "korotkaya-uzdechka-polovogo-chlena",
  "skrytyy-polovoy-chlen", "ginekomastiya", "zaderzhka-polovogo-razvitiya",
  "prezhdevremennoe-i-rannee-polovoe-razvitie-u-malchikov", "ostraya_moshjnka",
  "iskrivleniya-polovogo-chlena", "travma-moshonki", "spermatotsele", "sinehii-krayney-ploti-u-malchikov",
];
export interface LandingDisease { slug: string; title: string }
export function selectLandingDiseases(rows: LandingDisease[]) {
  return landingDiseaseSlugs.flatMap(slug => {
    const row = rows.find(r => r.slug === slug);
    return row ? [row] : [];
  });
}

export function pediatricLandingSchema(page = { path: PEDIATRIC_PATH, h1: "Детский уролог-андролог в Москве", description: PEDIATRIC_DESCRIPTION }) {
  const url = `https://tarusin.pro${page.path}`;
  const clinics = activeLandingClinics().map(c => ({
    "@type": "MedicalClinic", "@id": `https://tarusin.pro/#clinic-${c.id}`,
    name: c.name, telephone: c.phone,
    address: { "@type": "PostalAddress", streetAddress: c.streetAddress, addressLocality: c.locality, addressCountry: "RU" },
  }));
  const locations = clinics.map(c => ({ "@id": c["@id"] }));
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "MedicalWebPage", "@id": `${url}#webpage`, url, name: page.h1, description: page.description, breadcrumb: { "@id": `${url}#breadcrumb` }, inLanguage: "ru", author: { "@id": "https://tarusin.pro/#person" }, mainEntity: { "@id": "https://tarusin.pro/#person" } },
      { "@type": "Physician", "@id": "https://tarusin.pro/#person", name: "Тарусин Дмитрий Игоревич", description: PHYSICIAN_DESCRIPTION, medicalSpecialty: PHYSICIAN_SPECIALTIES, knowsAbout: PHYSICIAN_KNOWS_ABOUT, url: "https://tarusin.pro/", telephone: landingClinics[0]?.phone, worksFor: locations, location: locations },
      ...clinics,
      { "@type": "BreadcrumbList", "@id": `${url}#breadcrumb`, itemListElement: [
        { "@type": "ListItem", position: 1, name: "Главная", item: "https://tarusin.pro/" },
        { "@type": "ListItem", position: 2, name: page.h1 || "Страница", item: url },
      ] },
    ],
  };
}