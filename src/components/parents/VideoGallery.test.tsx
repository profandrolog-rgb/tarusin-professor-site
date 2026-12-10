import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import VideoGallery from "./VideoGallery";
import { runtimeBackendBase } from "@/lib/backendEndpoints";
import type { VideoGalleryEntry, VideoGalleryOptions } from "@/lib/markdown/videoGalleryMarkers";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: {
      invoke: vi.fn(async () => ({
        data: { url: "https://example.test/video.mp4", expiresIn: 3600 },
        error: null,
      })),
    },
    storage: {
      from: () => ({
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://example.test/${path}` } }),
      }),
    },
  },
}));

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const entry = (key: string, caption = ""): VideoGalleryEntry => ({
  key,
  caption,
  poster: "",
  cloud: "yandex",
});

const options = (over: Partial<VideoGalleryOptions> = {}): VideoGalleryOptions => ({
  ratio: "16:9",
  mode: "popup",
  restricted: false,
  ...over,
});

describe("VideoGallery — медицинская шторка", () => {
  it("с галочкой 18+ галерея закрыта шторкой, плитки недоступны", () => {
    const { container } = render(
      <VideoGallery
        caption="Клинический случай"
        entries={[entry("article-videos/a.mp4"), entry("article-videos/b.mp4")]}
        options={options({ restricted: true })}
      />,
    );
    expect(screen.getByRole("button", { name: /Открыть клиническую галерею/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Открыть видео 1/i })).toBeNull();
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it("без галочки шторки нет и плитки доступны", () => {
    render(
      <VideoGallery
        caption="Как проходит консультация"
        entries={[entry("article-videos/a.mp4", "Первый кадр")]}
        options={options()}
      />,
    );
    expect(screen.queryByRole("button", { name: /Открыть клиническую галерею/i })).toBeNull();
    expect(screen.getByRole("button", { name: /Открыть видео 1/i })).toBeTruthy();
    // Подпись есть и над плитками, и в заранее подготовленном (скрытом) плеере.
    expect(screen.getAllByText("Как проходит консультация").length).toBeGreaterThan(0);
    expect(screen.getByText("Первый кадр")).toBeTruthy();
  });
});

describe("VideoGallery — запуск ролика", () => {
  it("нажатие на плитку открывает плеер со ссылкой на видео", async () => {
    render(
      <VideoGallery
        caption="Видео"
        entries={[entry("article-videos/a.mp4")]}
        options={options({ mode: "popup" })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Открыть видео 1/i }));
    expect(await screen.findByRole("button", { name: /Закрыть/i })).toBeTruthy();
    await vi.waitFor(() => {
      const url = new URL(`${runtimeBackendBase()}/functions/v1/article-video-signurl`);
      url.searchParams.set("operation", "stream");
      url.searchParams.set("objectKey", "article-videos/a.mp4");
      expect(document.querySelector("video")?.getAttribute("src")).toBe(url.toString());
    });
  });

  it("в режиме плеера поверх страницы ролик закрывается по завершении", async () => {
    render(
      <VideoGallery
        caption="Видео"
        entries={[entry("article-videos/a.mp4")]}
        options={options({ mode: "overlay" })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Открыть видео 1/i }));
    await screen.findByRole("button", { name: /Закрыть/i });
    const video = document.querySelector("video");
    expect(video).not.toBeNull();
    // конец воспроизведения должен закрыть плеер сам
    video!.dispatchEvent(new Event("ended"));
    // Плеер остаётся в разметке для предзагрузки, закрытие = скрытие контейнера.
    const container = screen.getByRole("button", { name: /Закрыть/i }).parentElement!;
    await vi.waitFor(() => {
      expect(container.className).toBe("hidden");
    });
  });
});


describe("VideoGallery — предварительная загрузка", () => {
  it("начинает загрузку открытой галереи до нажатия и использует тот же плеер", async () => {
    const { container } = render(
      <VideoGallery caption="Проверка" entries={[entry("article-videos/prebuffer.mp4")]} options={options()} />,
    );
    await vi.waitFor(() => expect(container.querySelector("video")?.getAttribute("src")).toContain("operation=stream"));
    const prepared = container.querySelector("video");
    expect(prepared?.preload).toBe("auto");
    fireEvent.click(screen.getByRole("button", { name: /Открыть видео 1/i }));
    expect(container.querySelector("video")).toBe(prepared);
  });

  it("не подгружает закрытое медицинское видео до согласия", () => {
    const { container } = render(
      <VideoGallery caption="Закрытая" entries={[entry("article-videos/restricted-prebuffer.mp4")]} options={options({ restricted: true })} />,
    );
    expect(container.querySelector("video")).toBeNull();
  });
});
