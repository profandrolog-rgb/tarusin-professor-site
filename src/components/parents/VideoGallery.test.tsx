import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import VideoGallery from "./VideoGallery";
import { runtimeBackendBase } from "@/lib/backendEndpoints";
import { supabase } from "@/integrations/supabase/client";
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

const attachStream = vi.fn((_video: HTMLVideoElement, _url: string, _options: { onFail: (position?: number) => void; startAt?: number }) => vi.fn());
const preloadStreamPlayer = vi.fn();
vi.mock("@/lib/video/hlsPlayer", () => ({
  preloadStreamPlayer: () => preloadStreamPlayer(),
  attachStream: (video: HTMLVideoElement, url: string, options: { onFail: (position?: number) => void }) => attachStream(video, url, options),
}));

beforeEach(() => {
  attachStream.mockClear();
  preloadStreamPlayer.mockClear();
  vi.mocked(supabase.functions.invoke).mockClear();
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
    // До открытия — только сведения о ролике, целиком качается лишь открытый.
    expect(prepared?.preload).toBe("metadata");
    fireEvent.click(screen.getByRole("button", { name: /Открыть видео 1/i }));
    expect(container.querySelector("video")).toBe(prepared);
    expect(prepared?.preload).toBe("auto");
  });

  it("видео Яндекса идёт прямо из хранилища, без api3", async () => {
    const direct = "https://storage.yandexcloud.net/bucket/article-videos/direct.mp4?X-Amz-Signature=abc";
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({ data: { url: direct, expiresIn: 3600 }, error: null } as never);
    const { container } = render(
      <VideoGallery caption="Прямо" entries={[entry("article-videos/direct.mp4")]} options={options()} />,
    );
    await vi.waitFor(() => expect(container.querySelector("video")?.getAttribute("src")).toBe(direct));
  });

  it("прямая ссылка не ответила — переход на путь через сайт с той же позиции", async () => {
    const direct = "https://storage.yandexcloud.net/bucket/article-videos/fallback.mp4?X-Amz-Signature=abc";
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({ data: { url: direct, expiresIn: 3600 }, error: null } as never);
    const { container } = render(
      <VideoGallery caption="Запас" entries={[entry("article-videos/fallback.mp4")]} options={options()} />,
    );
    await vi.waitFor(() => expect(container.querySelector("video")?.getAttribute("src")).toBe(direct));
    const video = container.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "currentTime", { value: 42, writable: true, configurable: true });
    fireEvent.error(video);
    await vi.waitFor(() => expect(video.getAttribute("src")).toContain("operation=stream"));
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(42);
  });

  it("не подгружает закрытое медицинское видео до согласия", () => {
    const { container } = render(
      <VideoGallery caption="Закрытая" entries={[entry("article-videos/restricted-prebuffer.mp4")]} options={options({ restricted: true })} />,
    );
    expect(container.querySelector("video")).toBeNull();
  });
});


describe("VideoGallery — потоковая версия (Yandex Cloud Video)", () => {
  const hls = "https://packman.video.cloud.yandex.net/vod/x/ysign1=abc/master.m3u8";
  const file = "https://storage.yandexcloud.net/bucket/article-videos/s.mp4?X-Amz-Signature=abc";
  const stream = () => ({ data: { ok: true, kind: "hls", url: hls }, error: null }) as never;

  it("до согласия со шторкой нет ни одного запроса к видео или потоку", async () => {
    render(<VideoGallery caption="Закрытая" entries={[entry("article-videos/s.mp4")]} options={options({ restricted: true })} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(supabase.functions.invoke).not.toHaveBeenCalled();
    expect(attachStream).not.toHaveBeenCalled();
    expect(preloadStreamPlayer).not.toHaveBeenCalled();
  });

  it("после шторки модуль потока грузится заранее, до нажатия на ролик", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce(stream());
    render(<VideoGallery caption="Закрытая" entries={[entry("article-videos/s.mp4")]} options={options({ restricted: true })} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(preloadStreamPlayer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Открыть клиническую галерею/i }));
    await vi.waitFor(() => expect(preloadStreamPlayer).toHaveBeenCalledTimes(1));
    expect(attachStream).not.toHaveBeenCalled();
  });

  it("готовая включённая копия: открытый ролик играет поток в том же плеере", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce(stream());
    const { container } = render(<VideoGallery caption="Поток" entries={[entry("article-videos/s.mp4")]} options={options()} />);
    await vi.waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith("article-video-signurl", {
      body: { operation: "play", objectKey: "article-videos/s.mp4" },
    }));
    // До открытия поток не подключается: куски видео заранее не качаются.
    expect(attachStream).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Открыть видео 1/i }));
    await vi.waitFor(() => expect(attachStream).toHaveBeenCalledTimes(1));
    const video = container.querySelector("video") as HTMLVideoElement;
    expect(attachStream.mock.calls[0][0]).toBe(video);
    expect(attachStream.mock.calls[0][1]).toBe(hls);
    expect(video.getAttribute("src")).toBeNull();
    expect(video.getAttribute("controlslist")).toBe("nodownload");
    expect(screen.getByTestId("video-player-watermark")).toBeTruthy();
  });

  it("поток не запустился: тот же ролик исходным файлом с того же места", async () => {
    vi.mocked(supabase.functions.invoke)
      .mockResolvedValueOnce(stream())
      .mockResolvedValueOnce({ data: { url: file, expiresIn: 3600 }, error: null } as never);
    const { container } = render(<VideoGallery caption="Отказ" entries={[entry("article-videos/s.mp4")]} options={options()} />);
    await vi.waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(screen.getByRole("button", { name: /Открыть видео 1/i }));
    await vi.waitFor(() => expect(attachStream).toHaveBeenCalledTimes(1));
    const video = container.querySelector("video") as HTMLVideoElement;
    // Отключение потока сбрасывает плеер в начало: позицию передаёт сам отказ.
    attachStream.mock.calls[0][2].onFail(17);
    await vi.waitFor(() => expect(video.getAttribute("src")).toBe(file));
    expect(supabase.functions.invoke).toHaveBeenLastCalledWith("article-video-signurl", {
      body: { operation: "get", objectKey: "article-videos/s.mp4" },
    });
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(17);
    expect(attachStream).toHaveBeenCalledTimes(1);
  });

  it("переключатель выключен: сервер отдаёт исходный файл, поток не подключается", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce({ data: { ok: true, kind: "file", url: file }, error: null } as never);
    const { container } = render(<VideoGallery caption="Файл" entries={[entry("article-videos/s.mp4")]} options={options()} />);
    await vi.waitFor(() => expect(container.querySelector("video")?.getAttribute("src")).toBe(file));
    fireEvent.click(screen.getByRole("button", { name: /Открыть видео 1/i }));
    await screen.findByRole("button", { name: /Закрыть/i });
    expect(attachStream).not.toHaveBeenCalled();
    // Без потоковой версии модуль потока не нужен и не грузится.
    expect(preloadStreamPlayer).not.toHaveBeenCalled();
  });

  it("закрытие и повторное открытие продолжают поток с прежнего места", async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValueOnce(stream());
    const { container } = render(<VideoGallery caption="Повтор" entries={[entry("article-videos/s.mp4")]} options={options()} />);
    fireEvent.click(screen.getByRole("button", { name: /Открыть видео 1/i }));
    await vi.waitFor(() => expect(attachStream).toHaveBeenCalledTimes(1));
    const video = container.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "currentTime", { value: 33, writable: true, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: /Закрыть/i }));
    fireEvent.click(screen.getByRole("button", { name: /Открыть видео 1/i }));
    await vi.waitFor(() => expect(attachStream).toHaveBeenCalledTimes(2));
    expect(attachStream.mock.calls[1][2].startAt).toBe(33);
  });
});


describe("VideoGallery — водяной знак в открытом плеере", () => {
  it.each(["popup", "overlay"] as const)("знак привязан к области видео в режиме %s", async (mode) => {
    render(
      <VideoGallery
        caption="Видео"
        entries={[entry("article-videos/watermark.mp4")]}
        options={options({ mode })}
      />,
    );
    expect(screen.queryByTestId("video-player-watermark")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Открыть видео 1/i }));
    await screen.findByRole("button", { name: /Закрыть/i });
    const mark = screen.getByTestId("video-player-watermark");
    expect(mark).toHaveStyle({ pointerEvents: "none", top: "64px", right: "12px" });
    expect(mark.parentElement?.className).toContain("relative");
    expect(mark.parentElement?.querySelector("video")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Закрыть/i }));
    expect(screen.queryByTestId("video-player-watermark")).toBeNull();
  });
});
