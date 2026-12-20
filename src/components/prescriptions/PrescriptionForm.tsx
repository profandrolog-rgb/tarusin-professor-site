import { useState, useEffect, useRef } from "react";
import { printHtml, collectRxBlanksHtml, buildRxSheetsHtml, RX_SHEETS_CSS } from "@/lib/prescriptions/printHtml";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CalendarIcon, Printer, Plus, Trash2, Eye, Info, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { toast } from "sonner";
import { PatientSelect } from "./PatientSelect";
import { MedicationSearch } from "./MedicationSearch";
import { PrescriptionPreview } from "./PrescriptionPreview";
import { RxBlankPager } from "./RxBlankPager";
import { RxPagerNav } from "./RxPagerNav";
import { popAllPendingRxItems, popRxBatch, type ParsedRxItem } from "@/lib/protocolBridge";
import { standardRepeatItems, repeatBannerTitle } from "@/lib/prescriptions/repeat";

interface PrescriptionItem {
  medication_latin_name: string;
  dosage_form: string;
  dose: string;
  quantity: number;
  frequency: string;
  duration: string;
}

const DOCTOR_NAME = "Профессор, д.м.н. Тарусин Дмитрий Игоревич";
const noLatin = (v: string) => /[А-Яа-яЁё]/.test(v) || !v.trim();
const fromQueue = (it: ParsedRxItem): PrescriptionItem => ({
  medication_latin_name: it.medication_latin_name,
  dosage_form: it.dosage_form,
  dose: it.dose,
  quantity: it.quantity || 1,
  frequency: it.frequency,
  duration: it.duration,
});

interface Patient {
  id: string;
  full_name: string;
  birth_date: string;
}

interface PrescriptionFormProps {
  repeatPrescriptionId?: string | null;
  repeatWithoutPatient?: boolean;
  /** Повтор закончен: рецепт сохранён или повтор отменён. */
  onRepeatEnd?: () => void;
  onSaved: () => void;
}

export function PrescriptionForm({ repeatPrescriptionId, repeatWithoutPatient, onRepeatEnd, onSaved }: PrescriptionFormProps) {
  const [patient, setPatient] = useState<Patient | null>(null);
  const [prescriptionDate, setPrescriptionDate] = useState<Date>(new Date());
  // Каждый элемент — отдельный бланк 107-1/у со своими препаратами.
  const [blanks, setBlanks] = useState<PrescriptionItem[][]>([[]]);
  const [current, setCurrent] = useState(0);
  const shown = Math.min(current, blanks.length - 1);
  const items = blanks[shown] ?? [];
  const setItems = (next: PrescriptionItem[]) =>
    setBlanks((all) => all.map((b, i) => (i === shown ? next : b)));
  const filled = blanks.filter((b) => b.length > 0);
  const [saving, setSaving] = useState(false);
  // Исходный рецепт повтора: только для подписи над формой, сам он не меняется.
  const [repeatSource, setRepeatSource] = useState<{ id: string; date: string; withoutPatient: boolean } | null>(null);
  // Копия для другого пациента: пациент действителен, только если врач сам выбрал его в этой копии.
  const [copyChoice, setCopyChoice] = useState<{ source: string; patientId: string } | null>(null);
  const copySourceId = repeatPrescriptionId && repeatWithoutPatient
    ? repeatPrescriptionId
    : repeatSource?.withoutPatient ? repeatSource.id : null;
  const copyMode = copySourceId !== null;
  const activePatient = !copyMode
    ? patient
    : patient && copyChoice?.source === copySourceId && copyChoice.patientId === patient.id ? patient : null;
  const selectPatient = (p: Patient | null) => {
    setPatient(p);
    setCopyChoice(copySourceId && p ? { source: copySourceId, patientId: p.id } : null);
  };
  const repeatRun = useRef(0);
  const [savedList, setSavedList] = useState<any[] | null>(null);
  const savedSoFar = useRef<any[]>([]);
  const [savedCurrent, setSavedCurrent] = useState(0);
  const [savedChecked, setSavedChecked] = useState<boolean[]>([]);
  const printRef = useRef<HTMLDivElement>(null);
  const [searchParams] = useSearchParams();
  const queryPatientId = searchParams.get("patientId");

  // Load repeat prescription data
  useEffect(() => {
    // Новый повтор, смена исходника или конец повтора: прежний выбор пациента для копии не действует,
    // а ответ на прежний запрос отбрасывается.
    const run = ++repeatRun.current;
    setCopyChoice(null);
    if (!repeatPrescriptionId) return;
    if (repeatWithoutPatient) setPatient(null);
    loadRepeatPrescription(repeatPrescriptionId, !!repeatWithoutPatient, () => run !== repeatRun.current);
  }, [repeatPrescriptionId, repeatWithoutPatient]);

  // Auto-load patient by ?patientId= (from Cabinet). В копии для другого пациента не работает.
  useEffect(() => {
    if (!queryPatientId || patient || copyMode) return;
    let stale = false;
    (async () => {
      const { data, error } = await supabase
        .from("patients")
        .select("id, full_name, birth_date")
        .eq("id", queryPatientId)
        .maybeSingle();
      if (stale) return; // началась копия или пациент уже выбран вручную
      if (error) toast.error("Пациент не подставился из-за сбоя связи — выберите его вручную", { description: error.message });
      if (data) setPatient(data as Patient);
    })();
    return () => { stale = true; };
  }, [queryPatientId, patient, copyMode]);

  // Забрать из очереди сразу все выписанные препараты: один препарат — один бланк.
  const loadPendingRx = (resetWhenEmpty: boolean) => {
    const queued = popAllPendingRxItems(queryPatientId ?? undefined);
    if (queued.length === 0 && !resetWhenEmpty) return;
    setBlanks(queued.length > 0 ? queued.map((it) => [fromQueue(it)]) : [[]]);
    setCurrent(0);
  };

  useEffect(() => {
    if (repeatPrescriptionId) return;
    // First check for batch (multiple items for one prescription, e.g. homeopathic repertory)
    const batch = popRxBatch(queryPatientId ?? undefined);
    if (batch && batch.items.length > 0) {
      setBlanks([batch.items.map(fromQueue)]);
      setCurrent(0);
      return;
    }
    loadPendingRx(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadRepeatPrescription = async (id: string, withoutPatient: boolean, stale: () => boolean) => {
    const { data: prescription, error: prescriptionError } = await supabase
      .from("prescriptions")
      .select("*, patients(*)")
      .eq("id", id)
      .single();
    if (stale()) return;
    if (prescriptionError) {
      toast.error("Рецепт для повтора не загрузился — откройте повтор ещё раз", { description: prescriptionError.message });
      return;
    }

    if (prescription) {
      if (!withoutPatient) {
        setPatient({
          id: (prescription as any).patients.id,
          full_name: (prescription as any).patients.full_name,
          birth_date: (prescription as any).patients.birth_date,
        });
      } else {
        setPatient(null);
      }
      setPrescriptionDate(new Date());

      const { data: prescItems, error: itemsError } = await supabase
        .from("prescription_items")
        .select("*")
        .eq("prescription_id", id)
        .order("sort_order");
      if (stale()) return;
      if (itemsError) {
        toast.error("Препараты рецепта не загрузились — откройте повтор ещё раз", { description: itemsError.message });
        return;
      }

      if (prescItems) {
        setCurrent(0);
        setBlanks([standardRepeatItems(prescItems)]);
        setRepeatSource({ id, date: (prescription as any).prescription_date, withoutPatient });
      }
    }
  };

  const addItem = (med: { latin_name: string; dosage_form: string; dose: string }) => {
    setItems([...items, {
      medication_latin_name: med.latin_name,
      dosage_form: med.dosage_form,
      dose: med.dose,
      quantity: 1,
      frequency: "",
      duration: "",
    }]);
  };

  const updateItem = (index: number, field: keyof PrescriptionItem, value: any) => {
    const newItems = [...items];
    (newItems[index] as any)[field] = value;
    setItems(newItems);
  };

  const removeItem = (index: number) => {
    setItems(items.filter((_, i) => i !== index));
  };

  const cancelRepeat = () => {
    setRepeatSource(null);
    setCopyChoice(null);
    setPatient(null);
    setPrescriptionDate(new Date());
    setBlanks([[]]);
    setCurrent(0);
    onRepeatEnd?.();
  };

  const removeBlank = () => {
    setBlanks((all) => (all.length > 1 ? all.filter((_, i) => i !== shown) : [[]]));
    setCurrent(Math.max(0, Math.min(shown, blanks.length - 2)));
  };

  const saveOne = async (items: PrescriptionItem[], patient: Patient) => {
    const { data: prescription, error } = await supabase
      .from("prescriptions")
      .insert({
        patient_id: patient.id,
        prescription_date: format(prescriptionDate, "yyyy-MM-dd"),
        prescription_type: "standard",
      })
      .select()
      .single();

    if (error) throw error;

    const { error: itemsError } = await supabase
      .from("prescription_items")
      .insert(items.map((item, idx) => ({
        prescription_id: prescription.id,
        medication_latin_name: item.medication_latin_name,
        dosage_form: item.dosage_form || null,
        dose: item.dose || null,
        quantity: item.quantity,
        frequency: item.frequency || null,
        duration: item.duration || null,
        sort_order: idx,
      })));

    if (itemsError) throw itemsError;

    return { ...prescription, patient, items };
  };

  // Сохраняет все заполненные бланки по очереди. При сбое уже сохранённые
  // бланки убираются из формы, чтобы повторное нажатие не создало дубликаты.
  const handleSave = async () => {
    // В копии для другого пациента подставленный пациент не годится — нужен выбор в этой копии.
    const target = activePatient;
    if (!target) { toast.error(copyMode ? "Выберите пациента для копии рецепта" : "Выберите пациента"); return; }
    if (filled.length === 0) { toast.error("Добавьте хотя бы один препарат"); return; }

    setSaving(true);
    let done = 0;
    try {
      for (const blank of filled) {
        savedSoFar.current.push(await saveOne(blank, target));
        done++;
      }
      setSavedList(savedSoFar.current);
      setSavedCurrent(0);
      setSavedChecked([]);
      savedSoFar.current = [];
      if (repeatSource) {
        if (copyMode) {
          // копия завершена: выбор пациента не переходит в следующий рецепт
          setCopyChoice(null);
          setPatient(null);
        }
        setRepeatSource(null);
        onRepeatEnd?.();
      }
      toast.success(filled.length > 1 ? `Сохранено рецептов: ${filled.length}` : "Рецепт сохранён");
    } catch (err: any) {
      setBlanks(filled.slice(done));
      setCurrent(0);
      toast.error("Ошибка сохранения: " + err.message, {
        description: filled.length > 1
          ? `Сохранено ${done} из ${filled.length}. Оставшиеся бланки на месте — нажмите «Сохранить» ещё раз.`
          : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const savedSelected = (savedList ?? []).filter((_, i) => savedChecked[i] !== false).length;

  const handlePrint = () => {
    const printed = collectRxBlanksHtml(printRef.current);
    if (printed.length === 0) { toast.error("Бланк рецепта ещё не готов к печати"); return; }
    const failed = (err: any) => toast.error("Печать не открылась: " + (err?.message || String(err)));
    if (printed.length === 1) {
      printHtml(
        "Рецепт",
        printed[0],
        "@page { size: A4 portrait; margin: 0; } body { margin: 0; padding: 0; display: flex; justify-content: flex-end; } * { box-sizing: border-box; }",
      ).catch(failed);
      return;
    }
    if (savedSelected === 0) { toast.error("Отметьте галочкой хотя бы один бланк для печати"); return; }
    printHtml("Рецепт", buildRxSheetsHtml(printed, savedChecked), RX_SHEETS_CSS).catch(failed);
  };

  const handleNewPrescription = () => {
    setSavedList(null);
    // подхватить бланки, отправленные из назначений за это время
    loadPendingRx(true);
  };

  if (savedList) {
    return (
      <div className="space-y-4">
        <div className="flex gap-2 flex-wrap">
          <Button onClick={handlePrint}>
            <Printer className="h-4 w-4 mr-2" />
            {savedList.length > 1 ? `Печать выбранных (${savedSelected})` : "Печать рецепта"}
          </Button>
          <Button variant="outline" onClick={handleNewPrescription}>
            Новый рецепт
          </Button>
          <Button variant="outline" onClick={onSaved}>
            К истории
          </Button>
        </div>
        <RxBlankPager
          prescriptions={savedList}
          editable
          current={Math.min(savedCurrent, savedList.length - 1)}
          onCurrentChange={setSavedCurrent}
          checked={savedChecked}
          onCheckedChange={setSavedChecked}
          containerRef={printRef}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <Card>
        <CardHeader>
          <CardTitle>Форма 107/у — Стандартный рецепт</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Repeat banner */}
          {repeatSource && (
            <div className="flex items-start gap-3 p-3 rounded-lg bg-accent/50 border border-accent" data-testid="rx-repeat-banner">
              <Info className="h-5 w-5 text-primary mt-0.5 shrink-0" />
              <div className="text-sm flex-1">
                <p className="font-medium">{repeatBannerTitle(repeatSource.date)}</p>
                <p className="text-muted-foreground">
                  {repeatSource.withoutPatient
                    ? "Копия для другого пациента — выберите пациента. "
                    : ""}
                  Все поля можно исправить. Сохранение создаст новый рецепт, исходный не изменится.
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={cancelRepeat}>
                Отменить повтор
              </Button>
            </div>
          )}

          {blanks.length > 1 && (
            <div className="space-y-3 p-3 rounded-lg bg-primary/5 border border-primary/20">
              <div className="flex items-start gap-3">
                <FileText className="h-5 w-5 text-primary mt-0.5 shrink-0" />
                <div className="text-sm">
                  <p className="font-medium">Выписано бланков: {blanks.length} — все уже здесь</p>
                  <p className="text-muted-foreground">
                    Листайте и правьте каждый. Сохранение записывает все бланки сразу; какие печатать — отметите галочками в предпросмотре.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <RxPagerNav
                  count={blanks.length}
                  current={shown}
                  onChange={setCurrent}
                  noun="Бланк"
                  chipClass={(i) => (i !== shown && blanks[i].some((it) => noLatin(it.medication_latin_name)) ? "border-amber-500 text-amber-700 dark:text-amber-400" : undefined)}
                />
                <Button type="button" variant="ghost" size="sm" onClick={removeBlank}>
                  <Trash2 className="h-4 w-4 mr-1 text-destructive" /> Убрать этот бланк
                </Button>
              </div>
            </div>
          )}


          {/* Date */}
          <div className="space-y-2">
            <Label>Дата рецепта</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className={cn("w-[240px] justify-start text-left")}>
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {format(prescriptionDate, "dd.MM.yyyy")}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={prescriptionDate}
                  onSelect={(d) => d && setPrescriptionDate(d)}
                  className="p-3 pointer-events-auto"
                />
              </PopoverContent>
            </Popover>
          </div>

          {/* Patient */}
          <PatientSelect selectedPatient={activePatient} onSelect={selectPatient} />
          {copyMode && !activePatient && (
            <p className="text-sm text-amber-600 dark:text-amber-400" data-testid="rx-copy-patient-required">
              Пациент для копии не выбран — выберите его вручную, иначе рецепт не сохранится.
            </p>
          )}

          {/* Doctor (readonly) */}
          <div className="space-y-2">
            <Label>Врач</Label>
            <Input value={DOCTOR_NAME} readOnly className="bg-secondary/30" />
          </div>

          {/* Medications */}
          <div className="space-y-4">
            <h3 className="font-semibold text-lg">Rp: Препараты</h3>
            <MedicationSearch onSelect={addItem} />

            {items.map((item, idx) => (
              <Card key={idx} className="p-4">
                <div className="flex justify-between items-start mb-3 gap-3">
                  <div className="flex-1 space-y-1">
                    <Label className="text-xs">Rp: латинское наименование</Label>
                    <Input
                      value={item.medication_latin_name}
                      onChange={(e) => updateItem(idx, "medication_latin_name", e.target.value)}
                      placeholder="Tabulettas Tamsulosini 0,4"
                      className={/[А-Яа-яЁё]/.test(item.medication_latin_name) || !item.medication_latin_name.trim() ? "border-amber-500 font-medium" : "font-medium"}
                    />
                    {(/[А-Яа-яЁё]/.test(item.medication_latin_name) || !item.medication_latin_name.trim()) && (
                      <p className="text-xs text-amber-600 dark:text-amber-400">
                        Латинское наименование не заполнено — бланк 107-1/у нельзя печатать по-русски.
                      </p>
                    )}
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => removeItem(idx)}>
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">

                  <div className="space-y-1">
                    <Label className="text-xs">Форма выпуска</Label>
                    <Input value={item.dosage_form} onChange={(e) => updateItem(idx, "dosage_form", e.target.value)} placeholder="таблетки" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Доза</Label>
                    <Input value={item.dose} onChange={(e) => updateItem(idx, "dose", e.target.value)} placeholder="500 мг" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Количество (D.t.d. N)</Label>
                    <Input type="number" min={1} value={item.quantity} onChange={(e) => updateItem(idx, "quantity", parseInt(e.target.value) || 1)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Кратность приёма</Label>
                    <Input value={item.frequency} onChange={(e) => updateItem(idx, "frequency", e.target.value)} placeholder="по 1 табл. 3 р/день" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Длительность</Label>
                    <Input value={item.duration} onChange={(e) => updateItem(idx, "duration", e.target.value)} placeholder="7 дней" />
                  </div>
                </div>
              </Card>
            ))}
          </div>

          <div className="flex gap-3">
            {activePatient && filled.length > 0 && (
              <PrescriptionPreview
                prescriptions={filled.map((blankItems) => ({
                  prescription_date: format(prescriptionDate, "yyyy-MM-dd"),
                  doctor_name: DOCTOR_NAME,
                  prescription_type: "standard",
                  patient: activePatient,
                  items: blankItems,
                }))}
                initialIndex={Math.max(0, filled.indexOf(items))}
                trigger={
                  <Button variant="outline" type="button">
                    <Eye className="h-4 w-4 mr-2" /> Предпросмотр{filled.length > 1 ? ` (${filled.length})` : ""}
                  </Button>
                }
              />
            )}
            <Button onClick={handleSave} disabled={saving || !activePatient || filled.length === 0} className="flex-1">
              {saving ? "Сохранение..." : filled.length > 1 ? `Сохранить все рецепты (${filled.length})` : "Сохранить рецепт"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
