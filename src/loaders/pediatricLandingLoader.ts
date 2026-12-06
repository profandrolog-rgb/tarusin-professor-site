import { restRows } from "./publicContentLoader";
import { selectLandingDiseases, type LandingDisease } from "@/lib/pediatricLanding";

export async function pediatricLandingLoader() {
  const rows = await restRows<LandingDisease>("pediatric-landing", "disease_articles?is_published=eq.true&select=slug,title");
  // Fail the SSG rather than silently publishing a page with invented/stale links.
  if (!rows) throw new Error("Не удалось загрузить опубликованные статьи для страницы детского уролога");
  return { diseases: selectLandingDiseases(rows) };
}