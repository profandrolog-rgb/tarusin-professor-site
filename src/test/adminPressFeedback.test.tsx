import { render, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import AdminPressFeedback from "@/components/admin/AdminPressFeedback";

const setup = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AdminPressFeedback />
      <button>Открыть</button>
    </MemoryRouter>,
  );

describe("AdminPressFeedback", () => {
  it("сразу помечает нажатую кнопку в админке и снимает метку не позже 8 с", () => {
    vi.useFakeTimers();
    const { getByText } = setup("/admin/visits");
    const btn = getByText("Открыть");
    fireEvent.pointerDown(btn, { button: 0 });
    expect(btn.hasAttribute("data-press-busy")).toBe(true);
    act(() => { vi.advanceTimersByTime(8100); });
    expect(btn.hasAttribute("data-press-busy")).toBe(false);
    vi.useRealTimers();
  });
  it("вне админки не срабатывает", () => {
    const { getByText } = setup("/");
    const btn = getByText("Открыть");
    fireEvent.pointerDown(btn, { button: 0 });
    expect(btn.hasAttribute("data-press-busy")).toBe(false);
  });
});
