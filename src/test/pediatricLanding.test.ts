import { describe, expect, it, vi } from "vitest";
import { activeLandingClinics, landingClinics, landingPrices, pediatricLandingSchema, selectLandingDiseases } from "@/lib/pediatricLanding";
import { pediatricLandingLoader } from "@/loaders/pediatricLandingLoader";
import { restRows } from "@/loaders/publicContentLoader";

vi.mock("@/loaders/publicContentLoader", () => ({ restRows: vi.fn() }));

describe("Действующие данные приёма", () => {
  it("первичная консультация стоит 10000 рублей", () => {
    expect(landingPrices.find(p => p.name === "Первичная консультация")?.rubles).toBe(10000);
  });
  it("повторная консультация стоит 8000 рублей", () => {
    expect(landingPrices.find(p => p.name === "Повторная консультация")?.rubles).toBe(8000);
  });
  it("УЗИ репродуктивной системы стоит 5900 рублей", () => {
    expect(landingPrices.find(p => p.name === "УЗИ репродуктивной системы")?.rubles).toBe(5900);
  });
  it("приём только в Клинике доктора Матара, Немчиновка сохранена, но выключена", () => {
    expect(activeLandingClinics().map(c => c.id)).toEqual(["matara"]);
    expect(landingClinics.find(c => c.id === "nemchinovka")).toMatchObject({ enabled: false, phone: "+74953748181" });
  });
  it("телефон и адрес Матара соответствуют контактам сайта", () => {
    expect(activeLandingClinics()[0]).toMatchObject({ phone: "+74953030000", streetAddress: "Коровинское шоссе, д. 9, к. 2", locality: "Москва" });
  });
});

describe("Публичные статьи и структурированные данные", () => {
  it("не добавляет отсутствующие статьи и посторонние записи", () => {
    expect(selectLandingDiseases([{ slug: "kriptorhizm", title: "Крипторхизм" }, { slug: "other", title: "Другая" }])).toEqual([{ slug: "kriptorhizm", title: "Крипторхизм" }]);
  });
  it("загрузчик запрашивает только опубликованные статьи", async () => {
    vi.mocked(restRows).mockResolvedValue([{ slug: "varicocele", title: "Варикоцеле" }]);
    expect(await pediatricLandingLoader()).toEqual({ diseases: [{ slug: "varicocele", title: "Варикоцеле" }] });
    expect(restRows).toHaveBeenCalledWith("pediatric-landing", "disease_articles?is_published=eq.true&select=slug,title");
  });
  it("ошибка чтения не подменяется выдуманными данными", async () => {
    vi.mocked(restRows).mockResolvedValue(null);
    await expect(pediatricLandingLoader()).rejects.toThrow("Не удалось загрузить");
  });
  it("JSON-LD связывает страницу, врача и только действующую клинику, без рейтинга", () => {
    const schema = JSON.parse(JSON.stringify(pediatricLandingSchema()));
    const page = schema["@graph"].find((n: any) => n["@type"] === "MedicalWebPage");
    expect(page.url).toBe("https://tarusin.pro/detskiy-urolog-androlog-moskva/");
    expect(page.author).toEqual({ "@id": "https://tarusin.pro/#person" });
    const physician = schema["@graph"].find((n: any) => n["@type"] === "Physician");
    expect(physician.worksFor).toEqual([{ "@id": "https://tarusin.pro/#clinic-matara" }]);
    expect(physician.location).toEqual(physician.worksFor);
    expect(schema["@graph"].filter((n: any) => n["@type"] === "MedicalClinic")).toHaveLength(1);
    expect(schema["@graph"].find((n: any) => n["@type"] === "BreadcrumbList").itemListElement[1].item).toBe(page.url);
    expect(JSON.stringify(schema)).not.toContain("AggregateRating");
  });
});