import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  sync: vi.fn(),
  fetchStatuses: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/video/videoStorage", () => ({
  VIDEO_CLOUDS: [{ id: "yandex", label: "Яндекс Облако", hint: "", ready: true }],
  isPlayableVideo: (file: File) => file.type.startsWith("video/"),
  resolveVideoSrc: vi.fn(),
  uploadArticleVideo: mocks.upload,
  uploadVideoPoster: vi.fn(),
  deleteArticleVideo: vi.fn(),
}));
vi.mock("@/lib/video/streamAdmin", () => ({
  STREAM_POLL_MS: 5000,
  isStreamPending: () => false,
  streamStatusLabel: () => null,
  fetchStreamStatuses: mocks.fetchStatuses,
  syncStreams: mocks.sync,
  setStreamEnabled: vi.fn(),
  retryStream: vi.fn(),
}));

import VideoGalleryEditorDialog, { type VideoGalleryItem } from "@/components/gallery/VideoGalleryEditorDialog";

const initialEntries: VideoGalleryItem[] = [{
  id: "existing",
  cloud: "yandex",
  key: "article-videos/existing.mp4",
  caption: "Уже сохранено",
  poster: "",
  name: "existing.mp4",
  size: 100,
}];

function setup() {
  const onOpenChange = vi.fn();
  const onSave = vi.fn();
  render(
    <VideoGalleryEditorDialog
      open
      onOpenChange={onOpenChange}
      ownerSlug="test-article"
      initialCaption="Исходная подпись"
      initialEntries={initialEntries}
      onSave={onSave}
    />,
  );
  return { onOpenChange, onSave };
}

function chooseVideo() {
  const input = document.querySelector('input[accept="video/*"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(["video"], "new.mp4", { type: "video/mp4" })] } });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.upload.mockReset();
  mocks.sync.mockReset().mockReturnValue(new Promise(() => {}));
  mocks.fetchStatuses.mockReset().mockReturnValue(new Promise(() => {}));
});

describe("Защита несохранённой видеогалереи", () => {
  it("без изменений «Отмена» закрывает окно как прежде", () => {
    const { onOpenChange } = setup();
    fireEvent.click(screen.getByRole("button", { name: /^Отмена$/ }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("изменения не теряются по Esc и нажатию вне окна", () => {
    const { onOpenChange } = setup();
    fireEvent.change(screen.getByDisplayValue("Исходная подпись"), { target: { value: "Новая подпись" } });

    fireEvent.pointerDown(document.body, { button: 0 });
    fireEvent.keyDown(document, { key: "Escape" });

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("загруженный ролик требует подтверждения у крестика и «Отмены»", async () => {
    mocks.upload.mockResolvedValue({ cloud: "yandex", key: "article-videos/new.mp4" });
    const { onOpenChange } = setup();
    chooseVideo();
    await screen.findByText("new.mp4", { exact: true });

    fireEvent.click(screen.getByRole("button", { name: /^Close$/ }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Загруженные видео не сохранены в статье. Закрыть без сохранения?",
    );
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^Остаться$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Отмена$/ }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Закрыть без сохранения$/ }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("во время загрузки окно нельзя закрыть ни кнопкой, ни снаружи", async () => {
    let resolveUpload!: (value: { cloud: "yandex"; key: string }) => void;
    mocks.upload.mockReturnValue(new Promise((resolve) => { resolveUpload = resolve; }));
    const { onOpenChange } = setup();
    chooseVideo();
    await waitFor(() => expect(screen.getByRole("button", { name: /^Отмена$/ })).toBeDisabled());

    fireEvent.pointerDown(document.body, { button: 0 });
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: /^Close$/ }));

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    resolveUpload({ cloud: "yandex", key: "article-videos/new.mp4" });
    await screen.findByText("new.mp4", { exact: true });
  });
});

describe("Ошибка входа при загрузке", () => {
  it("после повторного 401 ролики и подпись остаются в окне", async () => {
    const message = "Вход на сайт потерян. Войдите заново в новой вкладке и нажмите загрузку ещё раз";
    mocks.upload.mockRejectedValue(new Error(message));
    setup();
    chooseVideo();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(`new.mp4: ${message}`));
    expect(screen.getByText("existing.mp4", { exact: true })).toBeInTheDocument();
    expect(screen.getByDisplayValue("Исходная подпись")).toBeInTheDocument();
    expect(screen.queryByText("new.mp4", { exact: true })).toBeNull();
  });
});
