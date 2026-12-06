import { restRows } from "./publicContentLoader";
import { selectLandingDiseases, type LandingDisease } from "@/lib/pediatricLanding";

async function publishedLandingArticles() {
  const rows = await restRows<LandingDisease>("pediatric-landing", "disease_articles?is_published=eq.true&select=slug,title");
  // Fail the SSG rather than silently publishing a page with invented/stale links.
  if (!rows) throw new Error("Не удалось загрузить опубликованные статьи для страницы детского уролога");
  return rows;
}
export async function pediatricLandingLoader() {
  return { diseases: selectLandingDiseases(await publishedLandingArticles()) };
}

export async function adultLandingLoader() {
  return { diseases: await publishedLandingArticles() };
}
