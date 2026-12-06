import { describe, expect, it, vi } from "vitest";
import { adultPage, pediatricPage } from "@/lib/landingPages";
import { activeLandingClinics, pediatricLandingSchema } from "@/lib/pediatricLanding";
import { adultLandingLoader } from "@/loaders/pediatricLandingLoader";
import { restRows } from "@/loaders/publicContentLoader";
import { PHYSICIAN_SPECIALTIES, PHYSICIAN_KNOWS_ABOUT } from "@/lib/physicianProfile";

vi.mock("@/loaders/publicContentLoader", () => ({ restRows: vi.fn() }));

describe("Взрослая посадочная", () => {
  it("операции требуют очной консультации", () => {
    expect(adultPage.operations?.requiresInPersonConsultation).toBe(true);
  });
  it("стоимость операций определяется только по итогам консультации", () => {
    expect(adultPage.operations?.pricing).toBe("after-consultation");
    expect(adultPage.operations?.items.every(item => !("rubles" in item))).toBe(true);
  });
  it("разрешает ровно семь заявленных направлений операций", () => {
    expect(adultPage.operations?.items.map(item => item.title)).toEqual([
      "Варикоцеле", "Водянка яичка", "Паховая грыжа", "Пупочная грыжа",
      "Искривление полового члена", "Обрезание и пластика крайней плоти", "Гинекомастия",
    ]);
  });
  it("общий флаг исключает Немчиновку из разметки обеих страниц", () => {
    for (const config of [adultPage, pediatricPage]) {
      const schema = JSON.parse(JSON.stringify(pediatricLandingSchema(config)));
      expect(schema["@graph"].filter((node: any) => node["@type"] === "MedicalClinic").map((node: any) => node.name))
        .toEqual(["Клиника доктора Матара"]);
    }
    expect(activeLandingClinics().map(clinic => clinic.id)).toEqual(["matara"]);
  });
  it("JSON-LD связывает взрослую страницу с #person и собственным breadcrumb без рейтинга", () => {
    const schema = JSON.parse(JSON.stringify(pediatricLandingSchema(adultPage)));
    const page = schema["@graph"].find((node: any) => node["@type"] === "MedicalWebPage");
    expect(page.url).toBe("https://tarusin.pro/urolog-androlog-moskva/");
    expect(page.author).toEqual({ "@id": "https://tarusin.pro/#person" });
    expect(page.breadcrumb).toEqual({ "@id": `${page.url}#breadcrumb` });
    const breadcrumb = schema["@graph"].find((node: any) => node["@type"] === "BreadcrumbList");
    expect(breadcrumb.itemListElement[1].item).toBe(page.url);
    expect(JSON.stringify(schema)).not.toContain("AggregateRating");
  });
  it("использует допустимые MedicalSpecialty, а УЗИ описывает отдельно", () => {
    expect(PHYSICIAN_SPECIALTIES).toEqual(["Urologic", "Pediatric", "Surgical"]);
    expect(PHYSICIAN_KNOWS_ABOUT).toContain("Ультразвуковая диагностика");
  });
  it("загрузчик использует только реально опубликованные статьи", async () => {
    const rows = [{ slug: "varicocele", title: "Варикоцеле" }];
    vi.mocked(restRows).mockResolvedValue(rows);
    expect(await adultLandingLoader()).toEqual({ diseases: rows });
    expect(restRows).toHaveBeenCalledWith("pediatric-landing", "disease_articles?is_published=eq.true&select=slug,title");
  });
  it("не подменяет ошибку чтения выдуманными ссылками", async () => {
    vi.mocked(restRows).mockResolvedValue(null);
    await expect(adultLandingLoader()).rejects.toThrow("Не удалось загрузить");
  });
});