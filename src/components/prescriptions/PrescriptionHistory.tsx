import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { format } from "date-fns";
import { Printer, Copy, Search, Loader2, Trash2, UserPlus } from "lucide-react";
import { PrescriptionPreview } from "./PrescriptionPreview";
import { toast } from "sonner";
import { LoadError } from "@/components/ui/load-error";
import { rowsOrThrow, withRetry } from "@/lib/loadResult";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface PrescriptionHistoryProps {
  onRepeat: (prescriptionId: string, prescriptionType?: string) => void;
  onRepeatForOther: (prescriptionId: string, prescriptionType?: string) => void;
}

export function PrescriptionHistory({ onRepeat, onRepeatForOther }: PrescriptionHistoryProps) {
  const [prescriptions, setPrescriptions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [all, setAll] = useState<any[]>([]);
  const [loadError, setLoadError] = useState<unknown>(null);

  // Один запрос со всеми строками рецептов. Раньше на каждый рецепт уходил отдельный
  // запрос, и всё это повторялось на каждую букву в поиске; сбой молча давал пустой список.
  const fetchPrescriptions = async () => {
    setLoading(true);
    try {
      const rows = await withRetry(async () =>
        rowsOrThrow(
          (await supabase
            .from("prescriptions")
            .select("*, patients(*), prescription_items(*), extemporaneous_ingredients(*)")
            .order("created_at", { ascending: false })) as any,
          "История рецептов",
        ),
      );
      const bySort = (a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0);
      setAll(
        rows.map((p: any) =>
          p.prescription_type === "standard"
            ? { ...p, patient: p.patients, items: [...(p.prescription_items || [])].sort(bySort) }
            : { ...p, patient: p.patients, ingredients: [...(p.extemporaneous_ingredients || [])].sort(bySort) },
        ),
      );
      setLoadError(null);
    } catch (e) {
      setLoadError(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!search.trim()) {
      setPrescriptions(all);
      return;
    }
    const s = search.toLowerCase();
    setPrescriptions(
      all.filter((p) =>
        p.patient?.full_name?.toLowerCase().includes(s) ||
        p.items?.some((i: any) => i.medication_latin_name?.toLowerCase().includes(s)) ||
        p.ingredients?.some((i: any) => i.ingredient_name?.toLowerCase().includes(s))
      ),
    );
  }, [all, search]);

  useEffect(() => {
    fetchPrescriptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDelete = async () => {
    if (!deleteId) return;
    setDeleting(true);
    // Delete related items first, then the prescription
    const r1 = await supabase.from("prescription_items").delete().eq("prescription_id", deleteId);
    const r2 = r1.error ? r1 : await supabase.from("extemporaneous_ingredients").delete().eq("prescription_id", deleteId);
    const { error } = r2.error ? r2 : await supabase.from("prescriptions").delete().eq("id", deleteId);
    if (error) {
      toast.error("Ошибка при удалении рецепта");
    } else {
      toast.success("Рецепт удалён");
      fetchPrescriptions();
    }
    setDeleteId(null);
    setDeleting(false);
  };

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="relative max-w-md">
        <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Поиск по ФИО, препарату..."
          className="pl-9"
        />
      </div>

      {loadError && (
        <LoadError what="Рецепты" error={loadError} onRetry={fetchPrescriptions} retrying={loading} />
      )}
      {prescriptions.length === 0 ? (
        loadError ? null :
        (<div className="text-center py-12 text-muted-foreground">
          Рецепты не найдены
        </div>)
      ) : (
        prescriptions.map((p) => (
          <Card key={p.id}>
            <CardContent className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="font-medium">{p.patient?.full_name}</span>
                    <span className="text-xs px-2 py-0.5 rounded bg-secondary text-muted-foreground">
                      {p.prescription_type === "standard" ? "Стандартный" : "Экстемпоральный"}
                    </span>
                  </div>
                  <p className="text-sm text-muted-foreground mb-2">
                    Дата: {format(new Date(p.prescription_date), "dd.MM.yyyy")} · 
                    Д.р.: {p.patient?.birth_date ? format(new Date(p.patient.birth_date), "dd.MM.yyyy") : "—"}
                  </p>
                  {p.items && p.items.length > 0 && (
                    <div className="text-sm">
                      {p.items.map((item: any, idx: number) => (
                        <div key={idx}>
                          Rp: {item.medication_latin_name} {item.dosage_form && `(${item.dosage_form})`} {item.dose} — N{item.quantity}
                          {item.frequency && `, ${item.frequency}`}
                          {item.duration && `, ${item.duration}`}
                        </div>
                      ))}
                    </div>
                  )}
                  {p.ingredients && p.ingredients.length > 0 && (
                    <div className="text-sm">
                      {p.ingredients.map((ing: any, idx: number) => (
                        <div key={idx}>
                          {ing.ingredient_name} {ing.amount} {ing.unit}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex gap-1 shrink-0">
                  <PrescriptionPreview prescription={p} trigger={<Button variant="outline" size="sm" title="Печать">
                    <Printer className="h-4 w-4" />
                  </Button>} />
                  <Button variant="outline" size="sm" onClick={() => onRepeat(p.id, p.prescription_type)} title="Повторить тому же пациенту">
                    <Copy className="h-4 w-4" />
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => onRepeatForOther(p.id, p.prescription_type)} title="Копировать для другого пациента">
                    <UserPlus className="h-4 w-4" />
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setDeleteId(p.id)} title="Удалить рецепт" className="text-destructive hover:text-destructive">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        ))
      )}

      <AlertDialog open={!!deleteId} onOpenChange={(open) => !open && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить рецепт?</AlertDialogTitle>
            <AlertDialogDescription>
              Это действие необратимо. Рецепт и все связанные данные будут удалены из базы.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} disabled={deleting} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Удалить"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
