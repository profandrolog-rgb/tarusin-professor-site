import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import pkg from "file-saver";
import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip, CartesianGrid } from "recharts";
import { Download, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  durationHistogram, durationStats, formatMinutes, gapStats, prepStats, revenuePerHour, sourceShares,
  statsByKind, statsByPeriod, timingCsv, type Grouping, type TimingRow,
} from "@/lib/analytics/visitTimingReport";
import { moscowDate } from "@/lib/visits/visitTiming";

const { saveAs } = pkg;
const selectCls = "h-10 rounded-md border border-input bg-background px-2 text-sm";
const GROUP_LABEL: Record<Grouping, string> = { day: "День", week: "Неделя (с понедельника)", month: "Месяц" };

const daysAgo = (n: number) => moscowDate(new Date(Date.now() - n * 86_400_000).toISOString());
const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const pct = (part: number, total: number) => (total ? `${Math.round((part / total) * 100)}%` : "—");
const ruDate = (d: string) => (d.length === 10 ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : `${d.slice(5, 7)}.${d.slice(0, 4)}`);

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-semibold">{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

export default function VisitTimingSection() {
  const [params, setParams] = useSearchParams();
  const from = isDate(params.get("tfrom")) ? (params.get("tfrom") as string) : daysAgo(30);
  const to = isDate(params.get("tto")) ? (params.get("tto") as string) : daysAgo(0);
  const grouping = (["day", "week", "month"].includes(params.get("tgroup") || "") ? params.get("tgroup") : "day") as Grouping;
  const gapRaw = Number(params.get("tgap"));
  const breakMinutes = Number.isFinite(gapRaw) && gapRaw >= 1 && gapRaw <= 240 ? Math.round(gapRaw) : 20;

  const setParam = (name: string, value: string) =>
    setParams((prev) => { const next = new URLSearchParams(prev); next.set(name, value); return next; }, { replace: true });

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["analytics", "visit-timing", from, to],
    queryFn: async (): Promise<TimingRow[]> => {
      const { data: rows, error: rpcError } = await supabase.rpc("analytics_visit_timing_rows", { _from: from, _to: to });
      if (rpcError) throw rpcError;
      return (Array.isArray(rows) ? rows : []) as unknown as TimingRow[];
    },
  });
  const rows = useMemo(() => data ?? [], [data]);

  const total = useMemo(() => durationStats(rows), [rows]);
  const byPeriod = useMemo(() => statsByPeriod(rows, grouping), [rows, grouping]);
  const byKind = useMemo(() => statsByKind(rows), [rows]);
  const histogram = useMemo(() => durationHistogram(rows), [rows]);
  const gaps = useMemo(() => gapStats(rows, breakMinutes), [rows, breakMinutes]);
  const shares = useMemo(() => sourceShares(rows), [rows]);
  const prep = useMemo(() => prepStats(rows), [rows]);
  const revenue = useMemo(() => revenuePerHour(rows), [rows]);

  const exportCsv = () => {
    const blob = new Blob(["\uFEFF" + timingCsv(rows)], { type: "text/csv;charset=utf-8" });
    saveAs(blob, `visit_durations_${from}_${to}.csv`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3 p-4 bg-card border rounded-lg">
        <div className="flex flex-col gap-1">
          <Label htmlFor="vt-from" className="text-xs">С (включительно)</Label>
          <Input id="vt-from" type="date" className="w-[160px]" value={from} onChange={(e) => isDate(e.target.value) && setParam("tfrom", e.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="vt-to" className="text-xs">По (включительно)</Label>
          <Input id="vt-to" type="date" className="w-[160px]" value={to} onChange={(e) => isDate(e.target.value) && setParam("tto", e.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="vt-group" className="text-xs">Группировка</Label>
          <select id="vt-group" className={selectCls} value={grouping} onChange={(e) => setParam("tgroup", e.target.value)}>
            {(Object.keys(GROUP_LABEL) as Grouping[]).map((g) => <option key={g} value={g}>{GROUP_LABEL[g]}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="vt-gap" className="text-xs">Перерыв — дольше, мин</Label>
          <Input id="vt-gap" type="number" min={1} max={240} className="w-[130px]" value={breakMinutes}
            onChange={(e) => setParam("tgap", e.target.value)} />
        </div>
        <Button variant="outline" className="ml-auto" onClick={exportCsv} disabled={!rows.length}>
          <Download className="h-4 w-4 mr-2" />Обезличенный CSV
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Сутки считаются по московскому времени. Длительность приёма — от отметки «Пациент вошёл» до окончания минус паузы;
        подготовка до прихода пациента считается отдельно. В средние и медианы входят только полные замеры
        (есть окончание и нет пометки «требует проверки»). Визиты, созданные до включения учёта, не учитываются.
      </p>

      {isLoading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div>
      ) : error ? (
        <Card><CardContent className="py-6 text-sm">
          Не удалось загрузить отчёт. <Button variant="link" className="px-1" onClick={() => void refetch()}>Повторить</Button>
        </CardContent></Card>
      ) : !rows.length ? (
        <Card><CardContent className="py-6 text-sm text-muted-foreground">За выбранный период замеров нет.</CardContent></Card>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <Tile label="Визитов с замером" value={String(total.visits)} hint={`полных: ${total.complete}`} />
            <Tile label="Суммарное время" value={formatMinutes(total.totalMinutes)} />
            <Tile label="Средняя длительность" value={formatMinutes(total.avgMinutes)} />
            <Tile label="Медиана" value={formatMinutes(total.medianMinutes)} />
            <Tile label="Подготовка (отдельно)" value={prep.withPrep ? formatMinutes(prep.avgMinutes) : "—"}
              hint={prep.withPrep ? `в среднем; всего ${formatMinutes(prep.totalMinutes)}, приёмов: ${prep.withPrep}` : "в длительность приёма не входит"} />
            <Tile label="Доход за час" value={revenue === null ? "нет данных об оплате" : `${revenue.toLocaleString("ru-RU")} ₽`}
              hint={revenue === null ? "учёт оплат не подключён" : undefined} />
          </div>

          <Card>
            <CardHeader><CardTitle className="text-lg">По периодам</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Период</TableHead><TableHead className="text-right">Визитов</TableHead>
                  <TableHead className="text-right">Полных</TableHead><TableHead className="text-right">Суммарно</TableHead>
                  <TableHead className="text-right">Средняя</TableHead><TableHead className="text-right">Медиана</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {byPeriod.map((p) => (
                    <TableRow key={p.period}>
                      <TableCell>{grouping === "week" ? `с ${ruDate(p.period)}` : ruDate(p.period)}</TableCell>
                      <TableCell className="text-right">{p.visits}</TableCell>
                      <TableCell className="text-right">{p.complete}</TableCell>
                      <TableCell className="text-right">{formatMinutes(p.totalMinutes)}</TableCell>
                      <TableCell className="text-right">{formatMinutes(p.avgMinutes)}</TableCell>
                      <TableCell className="text-right">{formatMinutes(p.medianMinutes)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">По типам визита и сравнение с планом</CardTitle>
              <CardDescription>«Факт − план»: плюс означает дольше планового интервала.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Тип визита</TableHead><TableHead className="text-right">Визитов</TableHead>
                  <TableHead className="text-right">Суммарно</TableHead><TableHead className="text-right">Средняя</TableHead>
                  <TableHead className="text-right">Медиана</TableHead><TableHead className="text-right">План (ср.)</TableHead>
                  <TableHead className="text-right">Факт − план</TableHead><TableHead className="text-right">Дольше плана</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {byKind.map((k) => (
                    <TableRow key={k.kind}>
                      <TableCell>{k.label}</TableCell>
                      <TableCell className="text-right">{k.visits}</TableCell>
                      <TableCell className="text-right">{formatMinutes(k.totalMinutes)}</TableCell>
                      <TableCell className="text-right">{formatMinutes(k.avgMinutes)}</TableCell>
                      <TableCell className="text-right">{formatMinutes(k.medianMinutes)}</TableCell>
                      <TableCell className="text-right">{formatMinutes(k.avgPlanned)}</TableCell>
                      <TableCell className="text-right">
                        {k.avgOverPlan === null ? "—" : `${k.avgOverPlan > 0 ? "+" : ""}${String(k.avgOverPlan).replace(".", ",")} мин`}
                      </TableCell>
                      <TableCell className="text-right">{k.overPlanShare === null ? "—" : `${Math.round(k.overPlanShare * 100)}%`}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader><CardTitle className="text-lg">Распределение длительности (мин)</CardTitle></CardHeader>
              <CardContent className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={histogram} margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                    <XAxis dataKey="bucket" className="text-xs" />
                    <YAxis allowDecimals={false} className="text-xs" />
                    <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))" }} />
                    <Bar dataKey="count" name="Визитов" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <div className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Интервалы между приёмами одного дня</CardTitle>
                  <CardDescription>От окончания приёма до начала следующего. Перерывы дольше {breakMinutes} мин считаются отдельно.</CardDescription>
                </CardHeader>
                <CardContent className="grid grid-cols-2 gap-3">
                  <Tile label={`Интервалы до ${breakMinutes} мин`} value={String(gaps.shortCount)}
                    hint={`всего ${formatMinutes(gaps.shortTotalMinutes)}`} />
                  <Tile label="Средний / медиана" value={`${formatMinutes(gaps.shortAvgMinutes)} / ${formatMinutes(gaps.shortMedianMinutes)}`} />
                  <Tile label={`Перерывы дольше ${breakMinutes} мин`} value={String(gaps.breakCount)}
                    hint={`всего ${formatMinutes(gaps.breakTotalMinutes)}`} />
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle className="text-lg">Как поставлены отметки</CardTitle></CardHeader>
                <CardContent className="grid grid-cols-2 gap-3">
                  <Tile label="Вручную" value={pct(shares.manual, shares.total)} hint={`${shares.manual} из ${shares.total}`} />
                  <Tile label="Автоматически" value={pct(shares.auto, shares.total)} hint={`${shares.auto} из ${shares.total}`} />
                  <Tile label="Исправлены" value={pct(shares.corrected, shares.total)} hint={`${shares.corrected} из ${shares.total}`} />
                  <Tile label="Неполные" value={pct(shares.incomplete, shares.total)} hint="нет окончания или требует проверки" />
                </CardContent>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
