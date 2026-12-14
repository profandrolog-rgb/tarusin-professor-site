import { beforeEach, describe, expect, it, vi } from "vitest";

const rows = vi.hoisted(() => ({
  list: [] as Array<{ id: string; article_content: string }>,
  error: null as null | { message: string },
  patterns: [] as string[],
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        ilike: async (_col: string, pattern: string) => {
          rows.patterns.push(pattern);
          if (rows.error) return { data: null, error: rows.error };
          const needle = pattern.slice(1, -1);
          return { data: rows.list.filter((r) => r.article_content.includes(needle)), error: null };
        },
      }),
    }),
  },
}));

import {
  contentUsesImage,
  contentUsesVideo,
  filterUnusedImages,
  filterUnusedVideoKeys,
  galleryCaptions,
  listCopyableGalleries,
  uniqueGalleryCaption,
} from "./sharedGalleries";
import { markdownToHtml, htmlToMarkdown } from "@/lib/markdown/galleryMarkers";
import { videoMarkdownToHtml, videoHtmlToMarkdown } from "@/lib/markdown/videoGalleryMarkers";

const PHOTO =
  '[[GALLERY: caption="Ход операции" | cols=2 | clinical=restricted | op-surgery-1.jpg@crop=50,30,1.2,cover,4x3 "Разрез" | op-surgery-2.jpg]]';
const VIDEO =
  '[[VIDEO_GALLERY: caption="Видео операции" | ratio=9:16 | mode=overlay | articles/op/a.mp4@poster=articles/op/a.jpg "Этап 1"]]';

beforeEach(() => {
  rows.list = [];
  rows.error = null;
  rows.patterns = [];
});

describe("listCopyableGalleries", () => {
  it("возвращает фото- и видеогалереи в порядке текста со всеми настройками", () => {
    const list = listCopyableGalleries(`Текст\n\n${VIDEO}\n\nЕщё текст\n\n${PHOTO}`);
    expect(list.map((g) => [g.kind, g.caption, g.count])).toEqual([
      ["video", "Видео операции", 1],
      ["photo", "Ход операции", 2],
    ]);
    expect(list[1].files).toBe(
      'cols=2|clinical=restricted|op-surgery-1.jpg@crop=50,30,1.2,cover,4x3 "Разрез"|op-surgery-2.jpg',
    );
    expect(list[1].thumbs).toEqual(["op-surgery-1.jpg", "op-surgery-2.jpg"]);
    expect(list[0].files).toBe(
      'ratio=9:16 | mode=overlay | articles/op/a.mp4@poster=articles/op/a.jpg "Этап 1"',
    );
  });

  it("пустые галереи не предлагает", () => {
    expect(
      listCopyableGalleries('[[GALLERY: caption="Пусто"]]\n\n[[VIDEO_GALLERY: caption="Пусто"]]'),
    ).toEqual([]);
  });

  it("вставленная плашка редактора сохраняется той же меткой, что в источнике", () => {
    const [photo] = listCopyableGalleries(PHOTO);
    const photoDiv = `<div data-gallery-placeholder data-caption="${photo.caption}" data-files="${photo.files.replace(/"/g, "&quot;")}">Галерея</div>`;
    expect(htmlToMarkdown(photoDiv).trim()).toBe(htmlToMarkdown(markdownToHtml(PHOTO)).trim());

    const [video] = listCopyableGalleries(VIDEO);
    const videoDiv = `<div data-video-gallery-placeholder data-caption="${video.caption}" data-files="${video.files.replace(/"/g, "&quot;")}">Видеогалерея</div>`;
    expect(videoHtmlToMarkdown(videoDiv).trim()).toBe(videoHtmlToMarkdown(videoMarkdownToHtml(VIDEO)).trim());
  });
});

describe("подписи при вставке", () => {
  it("собирает подписи отдельно для фото и видео, включая пустые галереи", () => {
    expect(galleryCaptions(`${PHOTO}\n\n[[GALLERY: caption="Пусто"]]\n\n${VIDEO}`)).toEqual({
      photo: ["Ход операции", "Пусто"],
      video: ["Видео операции"],
    });
  });

  it("повторяющейся подписи добавляет «(копия)»", () => {
    expect(uniqueGalleryCaption("Ход операции", [])).toBe("Ход операции");
    expect(uniqueGalleryCaption("Ход операции", ["ход операции"])).toBe("Ход операции (копия)");
    expect(uniqueGalleryCaption("Ход операции", ["Ход операции", "Ход операции (копия)"])).toBe(
      "Ход операции (копия 2)",
    );
  });
});

describe("использование файла на странице", () => {
  it("сравнивает имя фото точно, без учёта кадрирования", () => {
    expect(contentUsesImage(PHOTO, "op-surgery-1.jpg")).toBe(true);
    expect(contentUsesImage(PHOTO, "surgery-1.jpg")).toBe(false);
    expect(contentUsesImage("В тексте упомянут op-surgery-1.jpg", "op-surgery-1.jpg")).toBe(false);
  });

  it("сравнивает ключ видео точно", () => {
    expect(contentUsesVideo(VIDEO, "articles/op/a.mp4")).toBe(true);
    expect(contentUsesVideo(VIDEO, "op/a.mp4")).toBe(false);
    expect(contentUsesVideo(VIDEO, "articles/op/a.jpg")).toBe(false);
  });
});

describe("файл стирается из хранилища, только когда не остался ни на одной странице", () => {
  it("фото, оставшееся на другой странице, не стирается", async () => {
    rows.list = [{ id: "adult", article_content: PHOTO }];
    expect(await filterUnusedImages(["op-surgery-1.jpg", "old.jpg"])).toEqual(["old.jpg"]);
  });

  it("видео, оставшееся на другой странице, не стирается", async () => {
    rows.list = [{ id: "adult", article_content: VIDEO }];
    expect(await filterUnusedVideoKeys(["articles/op/a.mp4", "articles/op/b.mp4"])).toEqual([
      "articles/op/b.mp4",
    ]);
  });

  it("сохранённый текст редактируемой статьи не считается, остальные считаются", async () => {
    rows.list = [{ id: "child", article_content: PHOTO }];
    expect(await filterUnusedImages(["op-surgery-1.jpg"], { excludeArticleId: "child" })).toEqual([
      "op-surgery-1.jpg",
    ]);
    rows.list.push({ id: "adult", article_content: PHOTO });
    expect(await filterUnusedImages(["op-surgery-1.jpg"], { excludeArticleId: "child" })).toEqual([]);
  });

  it("похожее имя на другой странице не мешает стереть файл", async () => {
    rows.list = [{ id: "adult", article_content: '[[GALLERY: caption="A" | xop-surgery-1.jpg]]' }];
    expect(await filterUnusedImages(["op-surgery-1.jpg"])).toEqual(["op-surgery-1.jpg"]);
  });

  it("если проверка не удалась, файл не стирается", async () => {
    rows.error = { message: "network" };
    expect(await filterUnusedImages(["op-surgery-1.jpg"])).toEqual([]);
    expect(await filterUnusedVideoKeys(["articles/op/a.mp4"])).toEqual([]);
  });
});
