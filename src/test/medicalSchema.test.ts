import { describe, expect, it } from "vitest";
import {
  buildDiseaseArticleJsonLd,
  buildParentsMaterialJsonLd,
  buildSelfCheckJsonLd,
  PHYSICIAN_ID,
} from "@/lib/medicalSchema";

type Node = Record<string, any>;

const graphOf = (schema: Record<string, unknown>): Node[] => {
  const parsed = JSON.parse(JSON.stringify(schema));
  return parsed["@graph"];
};

const nodeOfType = (schema: Record<string, unknown>, type: string) =>
  graphOf(schema).find((node) => node["@type"] === type);

const article = {
  slug: "varikotsele",
  title: "Варикоцеле у детей",
  description: "Описание из базы данных.",
  article_content: "Текст статьи не должен заменять описание.",
  created_at: "2026-07-01T12:30:00+00:00",
  updated_at: "2026-07-09T21:51:59+00:00",
};

describe("medical article JSON-LD", () => {
  it("is valid JSON with MedicalWebPage, physician references and breadcrumbs", () => {
    const schema = buildDiseaseArticleJsonLd(article);
    const page = nodeOfType(schema, "MedicalWebPage");

    expect(page).toMatchObject({
      url: "https://tarusin.pro/for-parents/varikotsele/",
      name: article.title,
      description: article.description,
      inLanguage: "ru",
      datePublished: article.created_at,
      dateModified: article.updated_at,
      lastReviewed: "2026-07-09",
      author: { "@id": PHYSICIAN_ID },
      reviewedBy: { "@id": PHYSICIAN_ID },
      publisher: { "@id": PHYSICIAN_ID },
      about: { "@type": "MedicalCondition", name: article.title },
      mainEntityOfPage: {
        "@id": "https://tarusin.pro/for-parents/varikotsele/#webpage",
      },
    });
    expect(page.audience).toEqual({
      "@type": "PeopleAudience",
      audienceType: "Родители и пациенты",
    });

    const physician = nodeOfType(schema, "Physician");
    expect(physician).toMatchObject({
      "@id": PHYSICIAN_ID,
      name: "Тарусин Дмитрий Игоревич",
      honorificPrefix: "проф.",
      medicalSpecialty: ["Urologic", "Pediatric", "Surgical"],
    });

    const breadcrumb = nodeOfType(schema, "BreadcrumbList");
    expect(breadcrumb.itemListElement.map((item: Node) => item.name)).toEqual([
      "Главная",
      "Для родителей",
      article.title,
    ]);
  });

  it("does not invent a description from the article body", () => {
    const schema = buildDiseaseArticleJsonLd({ ...article, description: null });
    const page = nodeOfType(schema, "MedicalWebPage");
    expect(page).not.toHaveProperty("description");
  });

  it("omits empty descriptions and unavailable dates", () => {
    const schema = buildDiseaseArticleJsonLd({
      slug: "bez-opisaniya",
      title: "Статья без описания",
      description: "   ",
      created_at: null,
      updated_at: null,
    });
    const page = nodeOfType(schema, "MedicalWebPage");
    expect(page).not.toHaveProperty("description");
    expect(page).not.toHaveProperty("datePublished");
    expect(page).not.toHaveProperty("dateModified");
    expect(page).not.toHaveProperty("lastReviewed");
  });

  it("uses MedicalWebPage for parent handouts", () => {
    const schema = buildParentsMaterialJsonLd({
      slug: "sbornik-mochi",
      title: "Как собрать мочу",
      description: "Памятка для родителей.",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
    });
    const page = nodeOfType(schema, "MedicalWebPage");
    expect(page.url).toBe("https://tarusin.pro/for-parents/materials/sbornik-mochi/");
    expect(page.description).toBe("Памятка для родителей.");
    expect(nodeOfType(schema, "BreadcrumbList")).toBeDefined();
  });

  it("describes a self-check as a WebPage about its real MedicalTest", () => {
    const schema = buildSelfCheckJsonLd({
      slug: "iief-5",
      title: "МИЭФ-5 — Международный индекс эректильной функции",
      shortTitle: "МИЭФ-5 (эректильная функция)",
      description: "Валидированный опросник из 5 вопросов.",
    });
    const page = nodeOfType(schema, "WebPage");
    expect(page.about).toMatchObject({
      "@type": "MedicalTest",
      name: "МИЭФ-5 — Международный индекс эректильной функции",
    });
    expect(page.description).toBe("Валидированный опросник из 5 вопросов.");
    expect(nodeOfType(schema, "BreadcrumbList").itemListElement[2].name).toBe(
      "МИЭФ-5 (эректильная функция)",
    );
  });
});
