import type { RefObject } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { PrescriptionPrint, type PrescriptionLang } from "./PrescriptionPrint";
import { RxPagerNav } from "./RxPagerNav";

interface RxBlankPagerProps {
  prescriptions: any[];
  lang?: PrescriptionLang;
  editable?: boolean;
  /** Смена значения сбрасывает правки на бланках к исходным данным. */
  resetKey?: string | number;
  current: number;
  onCurrentChange: (index: number) => void;
  /** Галочки «печатать этот бланк». */
  checked: boolean[];
  onCheckedChange: (checked: boolean[]) => void;
  containerRef: RefObject<HTMLDivElement>;
}

/**
 * Все бланки сразу: показан один, остальные скрыты, но остаются в DOM,
 * поэтому правки на каждом бланке сохраняются при листании и попадают в печать.
 */
export function RxBlankPager({
  prescriptions, lang = "ru", editable = false, resetKey = 0,
  current, onCurrentChange, checked, onCheckedChange, containerRef,
}: RxBlankPagerProps) {
  const many = prescriptions.length > 1;
  const selectedCount = prescriptions.filter((_, i) => checked[i] !== false).length;
  const setAll = (value: boolean) => onCheckedChange(prescriptions.map(() => value));
  const toggle = (index: number, value: boolean) =>
    onCheckedChange(prescriptions.map((_, i) => (i === index ? value : checked[i] !== false)));

  return (
    <div className="space-y-3">
      {many && (
        <div className="space-y-2 rounded-md border bg-muted/30 p-2">
          <RxPagerNav
            count={prescriptions.length}
            current={current}
            onChange={onCurrentChange}
            noun="Бланк"
            chipClass={(i) => (checked[i] === false && i !== current ? "opacity-50 line-through" : undefined)}
          />
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-2 cursor-pointer">
              <Checkbox
                checked={checked[current] !== false}
                onCheckedChange={(v) => toggle(current, v === true)}
                aria-label="Печатать этот бланк"
              />
              Печатать этот бланк
            </label>
            <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAll(true)}>
              Выбрать все
            </Button>
            <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAll(false)}>
              Снять все
            </Button>
            <span className="text-xs text-muted-foreground">
              К печати: {selectedCount} из {prescriptions.length}
            </span>
          </div>
        </div>
      )}
      <div ref={containerRef}>
        {prescriptions.map((p, i) => (
          <div
            key={`${p.id || "draft"}-${i}-${lang}-${resetKey}`}
            data-rx-blank={i}
            className="justify-center"
            style={{ display: i === current ? "flex" : "none" }}
          >
            <PrescriptionPrint prescription={p} lang={lang} editable={editable} />
          </div>
        ))}
      </div>
    </div>
  );
}
