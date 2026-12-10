import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoadError } from "@/components/ui/load-error";
import { fetchVisitLabs, type VisitLabRow } from "@/lib/visits/visitLabsFetcher";
import { buildLabTables, formatLabDate, isLabValueOut, labTableHeading } from "@/lib/visits/recognizedLabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RefreshCw, FlaskConical } from "lucide-react";

interface Props {
  visitId: string;
  refreshToken?: number;
  onRowsLoaded?: (ids: string[]) => void;
}

export default function VisitRecognizedLabs({ visitId, refreshToken, onRowsLoaded }: Props) {
  const [rows, setRows] = useState<VisitLabRow[]>([]);
  const [previous, setPrevious] = useState<VisitLabRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);

  // Держим коллбэк в ref: родитель передаёт новую стрелку на каждый рендер,
  // из-за чего запрос уходил заново на каждое нажатие клавиши.
  const onRowsLoadedRef = useRef(onRowsLoaded);
  useEffect(() => { onRowsLoadedRef.current = onRowsLoaded; }, [onRowsLoaded]);

  const load = useCallback(async () => {
    if (!visitId) return;
    setLoading(true);
    try {
      const { labs: list, previous: prev } = await fetchVisitLabs(visitId);
      setPrevious(prev);
      setRows(list);
      setLoadError(null);
      onRowsLoadedRef.current?.(list.map((r) => r.id));
    } catch (e) {
      // Прежний список не стираем: сбой связи не должен «удалять» анализы с экрана.
      setLoadError(e);
    } finally {
      setLoading(false);
    }
  }, [visitId]);

  useEffect(() => { load(); }, [load, refreshToken]);

  // Таблица на каждый вид анализа; повторные результаты — столбцами по датам.
  const tables = useMemo(() => buildLabTables(rows, previous), [rows, previous]);


  if (!visitId) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-base flex items-center gap-2">
          <FlaskConical className="w-4 h-4" />
          Распознанные анализы визита ({rows.length})
        </CardTitle>
        <Button size="sm" variant="ghost" onClick={load} disabled={loading}>
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </CardHeader>
      <CardContent>
        {loadError && (
          <LoadError className="mb-3" what="Анализы визита" error={loadError} onRetry={load} retrying={loading} />
        )}
        {rows.length === 0 ? (
          loadError ? null :
          (<p className="text-sm text-muted-foreground">Нет распознанных анализов. Загрузите PDF выше.</p>)
        ) : (
          <div className="space-y-4">
            {tables.map((t) => {
              const compare = t.dates.length > 1;
              return (
                <div key={t.title} className="overflow-x-auto" data-testid="lab-group">
                  <div className="text-sm font-semibold mb-1">{labTableHeading(t)}</div>
                  <table className="w-full text-sm">
                    <thead className="text-xs text-muted-foreground">
                      <tr className="border-b">
                        <th className="text-left py-1 pr-2">Показатель</th>
                        {compare
                          ? t.dates.map((d) => (
                              <th key={d} className="text-right py-1 px-2 whitespace-nowrap">{formatLabDate(d)}</th>
                            ))
                          : <th className="text-right py-1 px-2">Значение</th>}
                        <th className="text-left py-1 px-2">Ед.</th>
                        <th className="text-left py-1 px-2">Норма</th>
                        <th className="text-left py-1 pl-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {t.rows.map((r) => (
                        <tr key={r.name} className="border-b last:border-b-0">
                          <td className="py-1 pr-2">{r.name}</td>
                          {t.dates.map((d) => (
                            <td
                              key={d}
                              className={`py-1 px-2 text-right tabular-nums ${isLabValueOut(r.cells[d], r) ? "text-destructive font-semibold" : ""}`}
                            >
                              {r.cells[d] ?? "—"}
                            </td>
                          ))}
                          <td className="py-1 px-2 text-muted-foreground">{r.unit || ""}</td>
                          <td className="py-1 px-2 text-muted-foreground">
                            {r.reference_min ?? "?"}–{r.reference_max ?? "?"}
                          </td>
                          <td className="py-1 pl-2">
                            {r.needs_review && <Badge variant="outline" className="text-xs">на проверку</Badge>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
