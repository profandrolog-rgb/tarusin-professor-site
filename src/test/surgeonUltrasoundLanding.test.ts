import { describe, expect, it } from "vitest";
import { surgeonPage, scrotalUltrasoundPage } from "@/lib/landingPages";
import { pediatricLandingSchema } from "@/lib/pediatricLanding";

describe("Посадочные детского хирурга и УЗИ мошонки", () => {
  it("операции у детей только после очной консультации, цена — по итогам", () => {
    expect(surgeonPage.operations?.requiresInPersonConsultation).toBe(true);
    expect(surgeonPage.operations?.pricing).toBe("after-consultation");
    expect(surgeonPage.operations?.items).toHaveLength(8);
  });
  it("description не длиннее 160 и содержит цену", () => {
    expect(surgeonPage.description.length).toBeLessThanOrEqual(160);
    expect(surgeonPage.description).toContain("10 000 ₽");
    expect(scrotalUltrasoundPage.description.length).toBeLessThanOrEqual(160);
    expect(scrotalUltrasoundPage.description).toContain("5 900 ₽");
  });
  it("JSON-LD: собственный url, #person, breadcrumb, без рейтинга", () => {
    for (const config of [surgeonPage, scrotalUltrasoundPage]) {
      const schema = JSON.parse(JSON.stringify(pediatricLandingSchema(config)));
      const page = schema["@graph"].find((n: any) => n["@type"] === "MedicalWebPage");
      expect(page.url).toBe(`https://tarusin.pro${config.path}`);
      expect(page.author).toEqual({ "@id": "https://tarusin.pro/#person" });
      expect(schema["@graph"].some((n: any) => n["@type"] === "BreadcrumbList")).toBe(true);
      expect(JSON.stringify(schema)).not.toContain("AggregateRating");
    }
  });
});
