import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Row = { created_at: string; error_kind: string; asset_url: string | null; page_path: string; browser: string | null };

/** Записи роботов помечены в поле browser префиксом «bot:» (с 24.12.2026). */
export const isBotRow = (r: { browser: string | null }) => !!r.browser && r.browser.startsWith("bot:");

/** Имя файла без хеша: всё до первого дефиса (Cabinet-DjcZAGtM.js → Cabinet). */
export function assetName(url: string | null): string {
  if (!url) return "—";
  const file = url.split("/").pop() || url;
  const i = file.indexOf("-");
  return i > 0 ? file.slice(0, i) : file;
}

const AdminLoadErrors = () => {
  const { user, isAdmin, loading } = useAuth();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [showBots, setShowBots] = useState(false);

  useEffect(() => {
    if (!loading && (!user || !isAdmin)) navigate("/auth", { state: { from: "/admin/load-errors" } });
  }, [user, isAdmin, loading, navigate]);

  useEffect(() => {
    if (!isAdmin) return;
    const since = new Date(Date.now() - 7 * 864e5).toISOString();
    supabase
      .from("client_load_errors")
      .select("created_at, error_kind, asset_url, page_path, browser")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(10000)
      .then(({ data, error }) => {
        if (error) setError("Не удалось загрузить данные: " + error.message);
        else setRows((data as Row[]) ?? []);
      });
  }, [isAdmin]);

  const { groups, last24, people, bots, bots24 } = useMemo(() => {
    const m = new Map<string, { day: string; kind: string; asset: string; page: string; n: number }>();
    let last24 = 0, people = 0, bots = 0, bots24 = 0;
    const cutoff = Date.now() - 864e5;
    for (const r of rows ?? []) {
      const bot = isBotRow(r);
      const recent = new Date(r.created_at).getTime() >= cutoff;
      if (bot) { bots++; if (recent) bots24++; } else people++;
      if (bot !== showBots) continue;
      if (recent) last24++;
      const day = new Date(r.created_at).toLocaleDateString("ru-RU");
      const asset = assetName(r.asset_url);
      const key = [day, r.error_kind, asset, r.page_path].join("|");
      const g = m.get(key) ?? { day, kind: r.error_kind, asset, page: r.page_path, n: 0 };
      g.n++;
      m.set(key, g);
    }
    return { groups: [...m.values()].sort((a, b) => b.n - a.n), last24, people, bots, bots24 };
  }, [rows, showBots]);

  if (loading || !user || !isAdmin) {
    return <div className="min-h-screen flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  }

  return (
    <div className="container mx-auto px-4 py-8 max-w-6xl">
      <Link to="/admin"><Button variant="ghost" size="sm"><ArrowLeft className="h-4 w-4 mr-2" />В админку</Button></Link>
      <h1 className="text-2xl font-bold my-4">Сбои загрузки сайта у посетителей</h1>
      {error && <p className="text-destructive">{error}</p>}
      {!rows && !error && <Loader2 className="h-6 w-6 animate-spin" />}
      {rows && (
        <>
          <Card className="mb-6">
            <CardHeader><CardTitle>{showBots ? "Роботы" : "Посетители"} за последние сутки: {last24}</CardTitle></CardHeader>
            <CardContent className="text-sm text-muted-foreground space-y-2">
              <p>За 7 дней: посетители {people}, поисковые роботы и автоматические браузеры {bots} (за сутки {bots24}).</p>
              <p>Роботы часто бросают тяжёлые файлы, не дождавшись загрузки; для пациентов это не сбой. Записи до 24.12.2026 не размечены и считаются посетителями.</p>
              <Button variant="outline" size="sm" onClick={() => setShowBots((v) => !v)}>
                {showBots ? "Показать посетителей" : "Показать роботов"}
              </Button>
            </CardContent>
          </Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm border">
              <thead className="bg-muted">
                <tr><th className="p-2 text-left">День</th><th className="p-2 text-left">Тип</th><th className="p-2 text-left">Файл</th><th className="p-2 text-left">Страница</th><th className="p-2 text-right">Кол-во</th></tr>
              </thead>
              <tbody>
                {groups.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">Сбоев не зафиксировано</td></tr>}
                {groups.map((g) => (
                  <tr key={`${g.day}|${g.kind}|${g.asset}|${g.page}`} className="border-t">
                    <td className="p-2">{g.day}</td><td className="p-2">{g.kind}</td><td className="p-2 font-mono">{g.asset}</td><td className="p-2 break-all">{g.page}</td><td className="p-2 text-right">{g.n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

export default AdminLoadErrors;
