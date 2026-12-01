import { describe, it, expect } from "vitest";
import { bentoSizeClass, reorderSortOrders } from "@/lib/bentoLayout";

describe("bento layout", () => {
  it("размер 2x1 растягивает плитку на две колонки", () => {
    expect(bentoSizeClass("2x1", false)).toContain("md:col-span-2");
    expect(bentoSizeClass("2x1", false)).not.toContain("row-span");
  });
  it("без размера — прежнее поведение featured", () => {
    expect(bentoSizeClass(null, true)).toContain("md:row-span-2");
    expect(bentoSizeClass(null, false)).not.toContain("span");
  });
  it("перетаскивание переносит карточку и меняет только сдвинутые", () => {
    const list = [
      { id: "a", sort_order: 10 }, { id: "b", sort_order: 20 }, { id: "c", sort_order: 30 },
    ];
    expect(reorderSortOrders(list, "c", "a")).toEqual([
      { id: "c", sort_order: 10 }, { id: "a", sort_order: 20 }, { id: "b", sort_order: 30 },
    ]);
  });
  it("одинаковые sort_order разводятся", () => {
    const list = [{ id: "a", sort_order: 0 }, { id: "b", sort_order: 0 }];
    expect(reorderSortOrders(list, "b", "a")).toEqual([
      { id: "a", sort_order: 1 },
    ]); // b уже 0 — переписывать не нужно
  });
});
