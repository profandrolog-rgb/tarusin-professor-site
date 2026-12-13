import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { PosterPicker } from "@/components/gallery/VideoGalleryEditorDialog";
import { POSTER_STALL_MS, posterSourceCandidates } from "@/lib/video/posterSource";

const API3_URL = "https://api3.tarusin.pro/functions/v1/article-video-signurl?operation=stream&objectKey=article-videos%2Fa.mp4";
const API2_URL = "https://api2.tarusin.pro/functions/v1/article-video-signurl?operation=stream&objectKey=article-videos%2Fa.mp4";
const item = { id: "1", key: API3_URL, caption: "", poster: "", cloud: "yandex" as const };

async function open() {
  render(<PosterPicker item={item as never} ownerSlug="test" onOpenChange={() => {}} onPick={() => {}} />);
  await act(async () => { await Promise.resolve(); });
  return () => document.querySelector("video") as HTMLVideoElement;
}

describe("Запасной адрес видео в окне обложки", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("для прямого api3 вторым идёт тот же путь через api2, остальные адреса не меняются", () => {
    expect(posterSourceCandidates(API3_URL)).toEqual([API3_URL, API2_URL]);
    expect(posterSourceCandidates("https://example.test/v.mp4")).toEqual(["https://example.test/v.mp4"]);
    expect(posterSourceCandidates("")).toEqual([]);
  });

  it("при ошибке загрузки переключается на второй адрес, после второй ошибки показывает сообщение", async () => {
    const video = await open();
    expect(video().getAttribute("src")).toBe(API3_URL);
    fireEvent.error(video());
    expect(video().getAttribute("src")).toBe(API2_URL);
    expect(screen.queryByText(/Видео не загружается/)).toBeNull();
    fireEvent.error(video());
    expect(screen.getByText(/Видео не загружается/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Свой файл обложки/ })).toBeEnabled();
  });

  it("если первый кадр не пришёл за отведённое время, переключается на второй адрес", async () => {
    const video = await open();
    act(() => { vi.advanceTimersByTime(POSTER_STALL_MS - 1); });
    expect(video().getAttribute("src")).toBe(API3_URL);
    act(() => { vi.advanceTimersByTime(1); });
    expect(video().getAttribute("src")).toBe(API2_URL);
    act(() => { vi.advanceTimersByTime(POSTER_STALL_MS); });
    expect(screen.getByText(/Видео не загружается/)).toBeTruthy();
  });

  it("загрузившееся видео не переключается и не показывает ошибку", async () => {
    const video = await open();
    fireEvent.loadedData(video());
    act(() => { vi.advanceTimersByTime(POSTER_STALL_MS * 3); });
    expect(video().getAttribute("src")).toBe(API3_URL);
    expect(screen.queryByText(/Видео не загружается/)).toBeNull();
  });
});
