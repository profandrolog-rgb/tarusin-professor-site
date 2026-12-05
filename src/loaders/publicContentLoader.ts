// Build-time/SPA loaders for public lists and detail pages. They use REST directly
// (как diseaseLoader), чтобы SSG получал реальные данные без клиентских запросов.
import { loaderBase } from "@/lib/backendEndpoints";
import { allChecklists } from "@/data/checklists";
import type { ChecklistDefinition } from "@/data/checklists/types";

const SUPABASE_ANON = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

const headers = () => ({
  apikey: SUPABASE_ANON,
  Authorization: `Bearer ${SUPABASE_ANON}`,
  Accept: "application/json",
});

/** GET к REST; при любой ошибке/не-JSON — null (страница догрузит данные в браузере). */
export async function restRows<T = any>(tag: string, query: string): Promise<T[] | null> {
  const url = `${loaderBase()}/rest/v1/${query}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: headers() });
  } catch (e) {
    console.warn(`[publicContentLoader:${tag}] network error:`, (e as Error)?.message || e);
    return null;
  }
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (!res.ok || !ct.includes("application/json")) {
    console.warn(`[publicContentLoader:${tag}] HTTP ${res.status} (ct=${ct || "n/a"})`);
    return null;
  }
  try {
    const data = await res.json();
    return Array.isArray(data) ? (data as T[]) : null;
  } catch {
    return null;
  }
}

const enc = encodeURIComponent;

// ---------- Памятки /for-parents/materials/:slug ----------
export interface MaterialLoaderData {
  item: any | null;
  related: any[];
}

export async function materialLoader({ params }: { params: { slug?: string } }): Promise<MaterialLoaderData> {
  const slug = params.slug;
  if (!slug) return { item: null, related: [] };
  const rows = await restRows("material", `parents_materials?slug=eq.${enc(slug)}&kind=eq.handout&is_published=eq.true&select=*&limit=1`);
  const item = rows?.[0] ?? null;
  if (!item) return { item: null, related: [] };
  const aud = enc(item.audience ?? "parent");
  let related =
    (await restRows("material-related", `parents_materials?kind=eq.handout&is_published=eq.true&id=neq.${item.id}&audience=eq.${aud}&select=*&order=sort_order.asc&limit=3`)) ?? [];
  if (related.length < 3) {
    const extra =
      (await restRows("material-fallback", `parents_materials?kind=eq.handout&is_published=eq.true&id=neq.${item.id}&select=*&order=created_at.desc&limit=${3 - related.length}`)) ?? [];
    related = [...related, ...extra.filter((r) => !related.some((x) => x.id === r.id))].slice(0, 3);
  }
  return { item, related };
}

export async function materialSlugs(): Promise<string[]> {
  const rows = await restRows<{ slug: string | null }>("material-paths", "parents_materials?kind=eq.handout&is_published=eq.true&select=slug");
  return (rows ?? []).map((r) => r.slug).filter((s): s is string => !!s);
}
export const materialStaticPaths = async () => (await materialSlugs()).map((s) => `/for-parents/materials/${s}/`);
export const materialStaticPathsEn = async () => (await materialSlugs()).map((s) => `/en/for-parents/materials/${s}/`);

// ---------- Тесты /self-check/:slug ----------
export interface SelfCheckLoaderData {
  checklists: ChecklistDefinition[];
}

export function checklistRowToDefinition(r: any): ChecklistDefinition {
  return {
    slug: r.slug,
    title: r.title,
    shortTitle: r.short_title || r.title,
    description: r.description,
    icon: r.icon,
    intro: r.intro,
    consentLabel: "",
    questions: Array.isArray(r.questions) ? r.questions : [],
    results: Array.isArray(r.results) ? r.results : [],
  };
}

export async function selfCheckLoader(): Promise<SelfCheckLoaderData> {
  const rows = await restRows("checklists", "checklists?is_active=eq.true&select=*&order=sort_order.asc");
  if (!rows || rows.length === 0) return { checklists: allChecklists };
  return { checklists: rows.map(checklistRowToDefinition) };
}

export const selfCheckStaticPaths = () => allChecklists.map((c) => `/self-check/${c.slug}/`);
export const selfCheckStaticPathsEn = () => allChecklists.map((c) => `/en/self-check/${c.slug}/`);

// ---------- Списки для «тонких» страниц ----------
export const blogLoader = async () => ({
  posts: await restRows("blog", "blog_posts?select=*&order=sort_order.asc"),
});

export const teamLoader = async () => ({
  members: await restRows("team", "team_members?select=*&order=sort_order.asc"),
});

export const qaLoader = async () => ({
  questions: await restRows(
    "qa",
    "questions_public?select=*&is_published=eq.true&answer_text=not.is.null&order=answered_at.desc",
  ),
});

export const clinicalCasesLoader = async () => ({
  cases: await restRows("clinical-cases", "clinical_cases?select=*&order=created_at.desc"),
});

export const travelNotesLoader = async () => ({
  photos: await restRows("travel", "travel_photos?select=*&order=sort_order.asc,created_at.desc"),
});

export async function videoCasesLoader() {
  const rows = await restRows("video-cases", "video_cases?select=*&order=sort_order.asc,created_at.desc");
  if (!rows) return { cases: null };
  const totals = (await restRows<{ video_case_id: string; reaction_type: string; count: number }>(
    "video-case-reactions",
    "video_case_reaction_counts?select=video_case_id,reaction_type,count",
  )) ?? [];
  const countOf = (id: string, type: string) =>
    Number(totals.find((r) => r.video_case_id === id && r.reaction_type === type)?.count || 0);
  return {
    cases: rows.map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description,
      video_path: c.video_path,
      thumbnail_path: c.thumbnail_path || null,
      category: c.category,
      created_at: c.created_at,
      likes: countOf(c.id, "like"),
      dislikes: countOf(c.id, "dislike"),
      user_reaction: null,
    })),
  };
}
