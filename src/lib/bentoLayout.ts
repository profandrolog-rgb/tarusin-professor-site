export type BentoSize = "1x1" | "2x1" | "1x2" | "2x2";

export const BENTO_SIZES: { value: BentoSize; label: string }[] = [
  { value: "1x1", label: "Малая" },
  { value: "2x1", label: "Широкая" },
  { value: "1x2", label: "Высокая" },
  { value: "2x2", label: "Большая" },
];

/** Классы сетки для размера плитки; null — старое поведение по признаку featured. */
export const bentoSizeClass = (size: string | null | undefined, featured: boolean): string => {
  switch (size) {
    case "1x1": return "min-h-[160px]";
    case "2x1": return "md:col-span-2 min-h-[160px]";
    case "1x2": return "md:row-span-2 min-h-[280px]";
    case "2x2": return "md:col-span-2 md:row-span-2 min-h-[280px]";
    default: return featured ? "md:col-span-2 md:row-span-2 min-h-[280px]" : "min-h-[160px]";
  }
};

/** Большая подача (картинки, описание) — для 2x2, либо старый featured без размера. */
export const isLargeBento = (size: string | null | undefined, featured: boolean) =>
  size ? size === "2x2" : featured;

/**
 * Новый порядок после перетаскивания внутри видимого (отфильтрованного) списка.
 * Видимые карточки занимают те же значения sort_order, что занимали до перестановки,
 * поэтому скрытые фильтром карточки не сдвигаются.
 */
export const reorderSortOrders = <T extends { id: string; sort_order: number | null }>(
  visible: T[],
  fromId: string,
  toId: string,
): { id: string; sort_order: number }[] => {
  const from = visible.findIndex((a) => a.id === fromId);
  const to = visible.findIndex((a) => a.id === toId);
  if (from < 0 || to < 0 || from === to) return [];
  const slots = visible.map((a, i) => a.sort_order ?? i).sort((a, b) => a - b);
  // одинаковые значения делаем уникальными, иначе порядок не сохранится
  for (let i = 1; i < slots.length; i++) if (slots[i] <= slots[i - 1]) slots[i] = slots[i - 1] + 1;
  const moved = [...visible];
  const [item] = moved.splice(from, 1);
  moved.splice(to, 0, item);
  return moved
    .map((a, i) => ({ id: a.id, sort_order: slots[i], prev: a.sort_order }))
    .filter((r) => r.prev !== r.sort_order)
    .map(({ id, sort_order }) => ({ id, sort_order }));
};
