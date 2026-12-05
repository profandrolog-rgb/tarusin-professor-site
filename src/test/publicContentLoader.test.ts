import { afterEach, describe, expect, it, vi } from "vitest";
import {
  materialLoader,
  materialStaticPaths,
  materialStaticPathsEn,
  selfCheckLoader,
  selfCheckStaticPaths,
  selfCheckStaticPathsEn,
  blogLoader,
} from "@/loaders/publicContentLoader";
import { allChecklists } from "@/data/checklists";
import { hasEnglishTranslation, TRANSLATED_EN_PATHS } from "@/lib/englishSeo";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

function mockFetch(impl: (url: string) => Response) {
  globalThis.fetch = vi.fn(async (input: any) => impl(typeof input === "string" ? input : input.url)) as any;
}

describe("static paths", () => {
  it("material paths exist for RU and EN branches", async () => {
    mockFetch(() => json([{ slug: "kak-pravilno-sobrat-mochu-na-analiz" }, { slug: null }]));
    expect(await materialStaticPaths()).toEqual(["/for-parents/materials/kak-pravilno-sobrat-mochu-na-analiz/"]);
    expect(await materialStaticPathsEn()).toEqual(["/en/for-parents/materials/kak-pravilno-sobrat-mochu-na-analiz/"]);
  });

  it("covers all four self-check scales in both languages", () => {
    expect(selfCheckStaticPaths()).toHaveLength(allChecklists.length);
    expect(selfCheckStaticPaths()).toContain("/self-check/iief-5/");
    expect(selfCheckStaticPathsEn()).toContain("/en/self-check/ipss/");
  });
});

describe("loaders are resilient", () => {
  it("material loader returns empty data on HTML fallback", async () => {
    mockFetch(() => new Response("<!DOCTYPE html>", { status: 200, headers: { "content-type": "text/html" } }));
    expect(await materialLoader({ params: { slug: "x" } })).toEqual({ item: null, related: [] });
  });

  it("self-check loader falls back to built-in scales when the table is empty", async () => {
    mockFetch(() => json([]));
    expect((await selfCheckLoader()).checklists).toBe(allChecklists);
  });

  it("blog loader returns null (not throw) on network error", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("network");
    }) as any;
    expect(await blogLoader()).toEqual({ posts: null });
  });
});

describe("English SEO rules", () => {
  it("only translated pages count as English", () => {
    expect(TRANSLATED_EN_PATHS).toHaveLength(8);
    expect(hasEnglishTranslation("/en/contacts")).toBe(true);
    expect(hasEnglishTranslation("/en/")).toBe(true);
    expect(hasEnglishTranslation("/en/for-parents/some-disease/")).toBe(false);
    expect(hasEnglishTranslation("/en/blog/")).toBe(false);
  });
});
