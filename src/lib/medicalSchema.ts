import { PHYSICIAN_DESCRIPTION, PHYSICIAN_SPECIALTIES, PHYSICIAN_KNOWS_ABOUT } from "./physicianProfile";
import { SITE_URL } from "@/lib/i18nUrls";

export const PHYSICIAN_ID = `${SITE_URL}/#person`;

type JsonLdNode = Record<string, unknown>;

interface DatedPageInput {
  slug: string;
  title: string;
  description?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

interface MedicalPageInput extends DatedPageInput {
  path: string;
  sectionName: string;
  sectionPath: string;
  pageType: "MedicalWebPage" | "WebPage";
  aboutType: "MedicalCondition" | "MedicalTest";
  breadcrumbTitle?: string;
}

const textOrUndefined = (value?: string | null) => {
  const text = value?.trim();
  return text || undefined;
};

const dateOrUndefined = (value?: string | null) =>
  value?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];

const physicianNode = (): JsonLdNode => ({
  "@type": "Physician",
  "@id": PHYSICIAN_ID,
  name: "Тарусин Дмитрий Игоревич",
  honorificPrefix: "проф.",
  description: PHYSICIAN_DESCRIPTION,
  medicalSpecialty: PHYSICIAN_SPECIALTIES,
  knowsAbout: PHYSICIAN_KNOWS_ABOUT,
  url: `${SITE_URL}/`,
  sameAs: [
    "https://www.instagram.com/androlog_di",
    "https://t.me/+tMWpYqcllzo3NmYy",
    "https://vk.com/androlog_di",
    "https://dzen.ru/androlog_di",
    "https://www.youtube.com/@androlog_di",
  ],
});

function buildMedicalPageJsonLd(input: MedicalPageInput) {
  const normalizedPath = input.path.endsWith("/") ? input.path : `${input.path}/`;
  const url = `${SITE_URL}${normalizedPath}`;
  const pageId = `${url}#webpage`;
  const description = textOrUndefined(input.description);
  const lastReviewed = dateOrUndefined(input.updated_at);
  const aboutId = `${url}#${input.aboutType === "MedicalTest" ? "test" : "condition"}`;

  const page: JsonLdNode = {
    "@type": input.pageType,
    "@id": pageId,
    url,
    name: input.title,
    ...(description ? { description } : {}),
    inLanguage: "ru",
    ...(input.created_at ? { datePublished: input.created_at } : {}),
    ...(input.updated_at ? { dateModified: input.updated_at } : {}),
    ...(lastReviewed ? { lastReviewed } : {}),
    audience: {
      "@type": "PeopleAudience",
      audienceType: "Родители и пациенты",
    },
    about: {
      "@type": input.aboutType,
      "@id": aboutId,
      name: input.title,
    },
    author: { "@id": PHYSICIAN_ID },
    reviewedBy: { "@id": PHYSICIAN_ID },
    publisher: { "@id": PHYSICIAN_ID },
    breadcrumb: { "@id": `${url}#breadcrumb` },
    mainEntityOfPage: { "@id": pageId },
  };

  const breadcrumb: JsonLdNode = {
    "@type": "BreadcrumbList",
    "@id": `${url}#breadcrumb`,
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "Главная",
        item: `${SITE_URL}/`,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: input.sectionName || "Раздел",
        item: `${SITE_URL}${input.sectionPath}`,
      },
      {
        "@type": "ListItem",
        position: 3,
        name: input.breadcrumbTitle || input.title || "Статья",
        item: url,
      },
    ],
  };

  return {
    "@context": "https://schema.org",
    "@graph": [page, physicianNode(), breadcrumb],
  };
}

export function buildDiseaseArticleJsonLd(article: DatedPageInput) {
  return buildMedicalPageJsonLd({
    ...article,
    path: `/for-parents/${article.slug}/`,
    sectionName: "Для родителей",
    sectionPath: "/for-parents/",
    pageType: "MedicalWebPage",
    aboutType: "MedicalCondition",
  });
}

export function buildParentsMaterialJsonLd(material: DatedPageInput) {
  return buildMedicalPageJsonLd({
    ...material,
    path: `/for-parents/materials/${material.slug}/`,
    sectionName: "Для родителей",
    sectionPath: "/for-parents/",
    pageType: "MedicalWebPage",
    aboutType: "MedicalCondition",
  });
}

export function buildSelfCheckJsonLd(checklist: {
  slug: string;
  title: string;
  shortTitle: string;
  description?: string | null;
}) {
  return buildMedicalPageJsonLd({
    ...checklist,
    path: `/self-check/${checklist.slug}/`,
    sectionName: "Самопроверка",
    sectionPath: "/self-check/",
    pageType: "WebPage",
    aboutType: "MedicalTest",
    breadcrumbTitle: checklist.shortTitle,
  });
}
