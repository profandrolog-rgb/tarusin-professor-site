import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { loadErrorText } from "@/lib/loadResult";

/**
 * Плашка «не загрузилось» с кнопкой повтора. Ставится там, где раньше при сбое
 * показывалось «ничего нет»: пустой список должен означать «действительно пусто».
 */
export function LoadError({
  error,
  what = "Данные",
  onRetry,
  retrying = false,
  className = "",
}: {
  error: unknown;
  what?: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={`flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm ${className}`}
    >
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-destructive" />
      <div className="flex-1 min-w-0">
        <div className="font-medium text-destructive">{what} не загрузились — это сбой связи, данные не потеряны.</div>
        <div className="text-xs text-muted-foreground break-words">{loadErrorText(error)}</div>
      </div>
      {onRetry && (
        <Button type="button" size="sm" variant="outline" onClick={onRetry} disabled={retrying}>
          <RefreshCw className={`h-3.5 w-3.5 mr-1 ${retrying ? "animate-spin" : ""}`} />
          Повторить
        </Button>
      )}
    </div>
  );
}
