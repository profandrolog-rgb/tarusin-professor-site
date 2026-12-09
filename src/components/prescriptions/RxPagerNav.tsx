import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

interface RxPagerNavProps {
  count: number;
  current: number;
  onChange: (index: number) => void;
  /** Что листаем: «Бланк» или «Рецепт». */
  noun: string;
  /** Дополнительные классы номера (например, пометка «нет латыни»). */
  chipClass?: (index: number) => string | undefined;
}

/** Листание «Назад / номера / Вперёд». Скрыто, когда листать нечего. */
export function RxPagerNav({ count, current, onChange, noun, chipClass }: RxPagerNavProps) {
  if (count <= 1) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`Листание: ${noun}`}>
      <Button type="button" variant="outline" size="sm" disabled={current <= 0} onClick={() => onChange(current - 1)}>
        <ChevronLeft className="h-4 w-4 mr-1" /> Назад
      </Button>
      {Array.from({ length: count }, (_, i) => (
        <button
          type="button"
          key={i}
          aria-label={`${noun} ${i + 1}`}
          aria-current={i === current ? "true" : undefined}
          onClick={() => onChange(i)}
          className={cn(
            "h-8 min-w-8 px-2 rounded-md border text-xs font-medium transition",
            i === current ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted",
            chipClass?.(i),
          )}
        >
          {i + 1}
        </button>
      ))}
      <Button type="button" variant="outline" size="sm" disabled={current >= count - 1} onClick={() => onChange(current + 1)}>
        Вперёд <ChevronRight className="h-4 w-4 ml-1" />
      </Button>
      <span className="text-xs text-muted-foreground ml-1">{noun} {current + 1} из {count}</span>
    </div>
  );
}
