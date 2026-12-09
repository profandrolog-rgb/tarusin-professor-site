# Рецепты: все бланки сразу, листание, правка и выборочная печать

## Что изменится (и только это)

1. **Окно «Формирование рецептов» (уточнение латыни).** Вверху появляются «Назад», номера 1…N, «Вперёд» и надпись «Рецепт 3 из 10». Рецепт показан один, крупно, со всеми полями для правки. Кнопка «Показать все списком» возвращает прежний список; списку добавлена прокрутка до конца (почему в окне были видны только два рецепта, на живой странице я ещё не проверял — это предположение по коду).
2. **Страница выписки.** Все выписанные препараты приходят сразу — каждый на своём бланке, а не по одному после сохранения предыдущего. Над формой — то же листание; номер бланка без латыни подсвечен. Кнопка «Убрать этот бланк». «Сохранить все рецепты (N)» записывает все бланки разом.
3. **Предпросмотр.** Открывает все бланки, листание «Назад/Вперёд», текст правится прямо на бланке, правки не теряются при листании. У каждого бланка галочка «Печатать этот бланк», есть «Выбрать все» / «Снять все». Кнопка «Печать выбранных (N)» отправляет только отмеченные, каждый бланк на своём листе А4 в правом верхнем углу.
4. **После сохранения.** Те же листание, правка на бланке и галочки; «Печать выбранных (N)».

## Что НЕ меняется

- Один рецепт (ручной ввод, повтор, история, экстемпоральный) выглядит и печатается как раньше.
- Рецепт из реперторий (несколько препаратов на одном бланке) — как раньше.
- База данных, функции, сеть, сам бланк 107-1/у, остальные страницы.

## Файлы

- `src/components/cabinet/RxItemsPreviewDialog.tsx` — листание в окне уточнения
- `src/components/prescriptions/PrescriptionForm.tsx` — все бланки сразу, сохранение всех
- `src/components/prescriptions/PrescriptionPreview.tsx` — листание, галочки, печать выбранных
- `src/components/prescriptions/RxPagerNav.tsx` — новый: кнопки листания
- `src/components/prescriptions/RxBlankPager.tsx` — новый: бланки с галочками
- `src/lib/protocolBridge.ts` — забрать из очереди все рецепты пациента
- `src/lib/prescriptions/printHtml.ts` — сбор отмеченных бланков для печати
- `src/test/rxBatch.test.ts`, `src/test/rxBatchPreview.test.tsx` — новые проверки

## Уже проверено на черновой копии (рабочий код не тронут)

- 12 проверок прошли: 10 рецептов приходят разом; листание в обоих окнах; правка сохраняется при листании; в печать ушли 9 из 10 отмеченных; один рецепт печатается по-старому.
- Проверка типов без ошибок.
- Не проверено: живая страница под вашей учётной записью и реальный лист из принтера — сделаю после внесения.

## Точный diff

```diff
--- a/src/lib/protocolBridge.ts
+++ b/src/lib/protocolBridge.ts
@@ -305,6 +305,22 @@
   }
 }
 
+/** Забрать сразу все бланки очереди для пациента (чужие остаются в очереди). */
+export function popAllPendingRxItems(patientId?: string): ParsedRxItem[] {
+  try {
+    const raw = localStorage.getItem(RX_QUEUE_KEY);
+    if (!raw) return [];
+    const queue: { item: ParsedRxItem; patientId?: string; pushedAt: number }[] = JSON.parse(raw);
+    const now = Date.now();
+    const fresh = queue.filter((q) => now - q.pushedAt < 60 * 60 * 1000);
+    const mine = (q: { patientId?: string }) => !patientId || !q.patientId || q.patientId === patientId;
+    localStorage.setItem(RX_QUEUE_KEY, JSON.stringify(fresh.filter((q) => !mine(q))));
+    return fresh.filter(mine).map((q) => q.item);
+  } catch {
+    return [];
+  }
+}
+
 export function getPendingRxCount(): number {
   try {
     const raw = localStorage.getItem(RX_QUEUE_KEY);
--- a/src/lib/prescriptions/printHtml.ts
+++ b/src/lib/prescriptions/printHtml.ts
@@ -62,6 +62,26 @@
   return "iframe";
 }
 
+/** Печать нескольких бланков: каждый — на своём листе А4, в правом верхнем углу. */
+export const RX_SHEETS_CSS =
+  "@page{size:A4 portrait;margin:0}body{margin:0;padding:0}*{box-sizing:border-box}" +
+  ".rx-sheet{display:flex;justify-content:flex-end;break-after:page;page-break-after:always}" +
+  ".rx-sheet:last-child{break-after:auto;page-break-after:auto}";
+
+/** HTML всех бланков из контейнера листания — в том виде, как их отредактировал врач. */
+export function collectRxBlanksHtml(container: ParentNode | null): string[] {
+  if (!container) return [];
+  return Array.from(container.querySelectorAll("[data-rx-blank]")).map((el) => el.innerHTML);
+}
+
+/** В печать идут только отмеченные галочкой бланки, в исходном порядке. */
+export function buildRxSheetsHtml(blanksHtml: string[], checked: boolean[]): string {
+  return blanksHtml
+    .filter((_, i) => checked[i] !== false)
+    .map((html) => `<div class="rx-sheet">${html}</div>`)
+    .join("");
+}
+
 /**
  * Открыть вкладку выписки рецептов. В отличие от window.open(…, "noopener"),
  * который всегда возвращает null, здесь видно, заблокировал ли браузер окно.
--- a/src/components/prescriptions/PrescriptionPreview.tsx
+++ b/src/components/prescriptions/PrescriptionPreview.tsx
@@ -1,21 +1,36 @@
 import { useRef, useState, useMemo, useEffect } from "react";
-import { printHtml } from "@/lib/prescriptions/printHtml";
+import { printHtml, collectRxBlanksHtml, buildRxSheetsHtml, RX_SHEETS_CSS } from "@/lib/prescriptions/printHtml";
 import { toast } from "sonner";
 import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
 import { Button } from "@/components/ui/button";
 import { Input } from "@/components/ui/input";
 import { Eye, Printer, FileDown } from "lucide-react";
-import { PrescriptionPrint, type PrescriptionLang } from "./PrescriptionPrint";
+import type { PrescriptionLang } from "./PrescriptionPrint";
+import { RxBlankPager } from "./RxBlankPager";
 import { exportNodeToPdf } from "@/lib/exportPdf";
 import { transliterateGOST } from "@/lib/transliterateGOST";
 
 interface PrescriptionPreviewProps {
-  prescription: any;
+  prescription?: any;
+  /** Несколько бланков сразу: листание, правка каждого и выборочная печать. */
+  prescriptions?: any[];
+  /** С какого бланка открыть предпросмотр. */
+  initialIndex?: number;
   trigger?: React.ReactNode;
 }
 
-export function PrescriptionPreview({ prescription, trigger }: PrescriptionPreviewProps) {
+export function PrescriptionPreview({ prescription: single, prescriptions, initialIndex = 0, trigger }: PrescriptionPreviewProps) {
+  const list = useMemo<any[]>(
+    () => (prescriptions && prescriptions.length > 0 ? prescriptions : single ? [single] : []),
+    [prescriptions, single],
+  );
+  const prescription = list[0];
+  const many = list.length > 1;
   const [revision, setRevision] = useState(0);
+  const [current, setCurrent] = useState(0);
+  const [checked, setChecked] = useState<boolean[]>([]);
+  const shown = Math.min(current, Math.max(list.length - 1, 0));
+  const selectedCount = list.filter((_, i) => checked[i] !== false).length;
   const printRef = useRef<HTMLDivElement>(null);
   const [lang, setLang] = useState<PrescriptionLang>("ru");
 
@@ -30,27 +45,32 @@
     setLatinName(autoLatin);
   }, [autoLatin]);
 
-  const prescriptionForPrint = useMemo(() => {
-    if (lang !== "en") return prescription;
-    return {
-      ...prescription,
-      patient: { ...prescription.patient, full_name_latin: latinName || autoLatin },
-    };
-  }, [prescription, lang, latinName, autoLatin]);
+  const listForPrint = useMemo(() => {
+    if (lang !== "en") return list;
+    return list.map((p) => ({
+      ...p,
+      patient: { ...p.patient, full_name_latin: latinName || autoLatin },
+    }));
+  }, [list, lang, latinName, autoLatin]);
 
   const handlePrint = () => {
-    const printContent = printRef.current;
-    if (!printContent) { toast.error("Бланк рецепта ещё не готов к печати"); return; }
+    const blanks = collectRxBlanksHtml(printRef.current);
+    if (blanks.length === 0) { toast.error("Бланк рецепта ещё не готов к печати"); return; }
     const title = lang === "en" ? "Prescription" : "Рецепт";
     try {
-      printHtml(title, printContent.innerHTML, "@page{size:A4 portrait;margin:0}body{margin:0;padding:0;display:flex;justify-content:flex-end}*{box-sizing:border-box}");
+      if (!many) {
+        printHtml(title, blanks[0], "@page{size:A4 portrait;margin:0}body{margin:0;padding:0;display:flex;justify-content:flex-end}*{box-sizing:border-box}");
+        return;
+      }
+      if (selectedCount === 0) { toast.error("Отметьте галочкой хотя бы один бланк для печати"); return; }
+      printHtml(title, buildRxSheetsHtml(blanks, checked), RX_SHEETS_CSS);
     } catch (err: any) {
       toast.error("Печать не открылась: " + (err?.message || String(err)));
     }
   };
 
   return (
-    <Dialog onOpenChange={(open) => { if (open) setRevision((v) => v + 1); }}>
+    <Dialog onOpenChange={(open) => { if (open) { setRevision((v) => v + 1); setCurrent(initialIndex); setChecked([]); } }}>
       <DialogTrigger asChild>
         {trigger || (
           <Button variant="outline">
@@ -86,19 +106,24 @@
           <Button variant="outline" onClick={() => setRevision((v) => v + 1)}>Сбросить к оригиналу</Button>
           <Button onClick={handlePrint}>
             <Printer className="h-4 w-4 mr-2" />
-            {lang === "en" ? "Print" : "Печать"}
+            {many
+              ? (lang === "en" ? `Print selected (${selectedCount})` : `Печать выбранных (${selectedCount})`)
+              : (lang === "en" ? "Print" : "Печать")}
           </Button>
           <Button
             variant="outline"
             onClick={async () => {
-              if (!printRef.current) return;
+              const node = printRef.current?.querySelector<HTMLElement>(`[data-rx-blank="${shown}"]`);
+              if (!node) return;
               const name = prescription?.patient_name?.replace(/\s+/g, "_") || "prescription";
               const suffix = lang === "en" ? "prescription" : "рецепт";
-              await exportNodeToPdf(printRef.current, `${name}_${suffix}.pdf`);
+              await exportNodeToPdf(node, `${name}_${suffix}${many ? `_${shown + 1}` : ""}.pdf`);
             }}
           >
             <FileDown className="h-4 w-4 mr-2" />
-            {lang === "en" ? "Download PDF" : "Скачать PDF"}
+            {many
+              ? (lang === "en" ? "Download PDF (this form)" : "Скачать PDF (этот бланк)")
+              : (lang === "en" ? "Download PDF" : "Скачать PDF")}
           </Button>
           {lang === "en" && (
             <span className="text-[11px] text-muted-foreground ml-1">
@@ -122,9 +147,17 @@
             </div>
           </div>
         )}
-        <div ref={printRef} className="flex justify-center">
-          <PrescriptionPrint key={`${prescription.id || "draft"}-${lang}-${revision}`} prescription={prescriptionForPrint} lang={lang} editable />
-        </div>
+        <RxBlankPager
+          prescriptions={listForPrint}
+          lang={lang}
+          editable
+          resetKey={revision}
+          current={shown}
+          onCurrentChange={setCurrent}
+          checked={checked}
+          onCheckedChange={setChecked}
+          containerRef={printRef}
+        />
       </DialogContent>
     </Dialog>
   );
--- a/src/components/prescriptions/PrescriptionForm.tsx
+++ b/src/components/prescriptions/PrescriptionForm.tsx
@@ -1,5 +1,5 @@
 import { useState, useEffect, useRef } from "react";
-import { printHtml } from "@/lib/prescriptions/printHtml";
+import { printHtml, collectRxBlanksHtml, buildRxSheetsHtml, RX_SHEETS_CSS } from "@/lib/prescriptions/printHtml";
 import { useSearchParams } from "react-router-dom";
 import { supabase } from "@/integrations/supabase/client";
 import { Button } from "@/components/ui/button";
@@ -14,9 +14,10 @@
 import { toast } from "sonner";
 import { PatientSelect } from "./PatientSelect";
 import { MedicationSearch } from "./MedicationSearch";
-import { PrescriptionPrint } from "./PrescriptionPrint";
 import { PrescriptionPreview } from "./PrescriptionPreview";
-import { popNextPendingRxItem, getPendingRxCount, popRxBatch } from "@/lib/protocolBridge";
+import { RxBlankPager } from "./RxBlankPager";
+import { RxPagerNav } from "./RxPagerNav";
+import { popAllPendingRxItems, popRxBatch, type ParsedRxItem } from "@/lib/protocolBridge";
 
 interface PrescriptionItem {
   medication_latin_name: string;
@@ -27,6 +28,17 @@
   duration: string;
 }
 
+const DOCTOR_NAME = "Профессор, д.м.н. Тарусин Дмитрий Игоревич";
+const noLatin = (v: string) => /[А-Яа-яЁё]/.test(v) || !v.trim();
+const fromQueue = (it: ParsedRxItem): PrescriptionItem => ({
+  medication_latin_name: it.medication_latin_name,
+  dosage_form: it.dosage_form,
+  dose: it.dose,
+  quantity: it.quantity || 1,
+  frequency: it.frequency,
+  duration: it.duration,
+});
+
 interface Patient {
   id: string;
   full_name: string;
@@ -42,10 +54,19 @@
 export function PrescriptionForm({ repeatPrescriptionId, repeatWithoutPatient, onSaved }: PrescriptionFormProps) {
   const [patient, setPatient] = useState<Patient | null>(null);
   const [prescriptionDate, setPrescriptionDate] = useState<Date>(new Date());
-  const [items, setItems] = useState<PrescriptionItem[]>([]);
+  // Каждый элемент — отдельный бланк 107-1/у со своими препаратами.
+  const [blanks, setBlanks] = useState<PrescriptionItem[][]>([[]]);
+  const [current, setCurrent] = useState(0);
+  const shown = Math.min(current, blanks.length - 1);
+  const items = blanks[shown] ?? [];
+  const setItems = (next: PrescriptionItem[]) =>
+    setBlanks((all) => all.map((b, i) => (i === shown ? next : b)));
+  const filled = blanks.filter((b) => b.length > 0);
   const [saving, setSaving] = useState(false);
-  const [savedPrescription, setSavedPrescription] = useState<any>(null);
-  const [pendingRxRemaining, setPendingRxRemaining] = useState<number>(0);
+  const [savedList, setSavedList] = useState<any[] | null>(null);
+  const savedSoFar = useRef<any[]>([]);
+  const [savedCurrent, setSavedCurrent] = useState(0);
+  const [savedChecked, setSavedChecked] = useState<boolean[]>([]);
   const printRef = useRef<HTMLDivElement>(null);
   const [searchParams] = useSearchParams();
   const queryPatientId = searchParams.get("patientId");
@@ -70,23 +91,12 @@
     })();
   }, [queryPatientId, patient]);
 
-  // Pull next queued Rx item (one drug per blank)
-  const loadNextPendingRx = () => {
-    const next = popNextPendingRxItem(queryPatientId ?? undefined);
-    if (next) {
-      setItems([{
-        medication_latin_name: next.item.medication_latin_name,
-        dosage_form: next.item.dosage_form,
-        dose: next.item.dose,
-        quantity: next.item.quantity || 1,
-        frequency: next.item.frequency,
-        duration: next.item.duration,
-      }]);
-      setPendingRxRemaining(next.remaining);
-      return true;
-    }
-    setPendingRxRemaining(0);
-    return false;
+  // Забрать из очереди сразу все выписанные препараты: один препарат — один бланк.
+  const loadPendingRx = (resetWhenEmpty: boolean) => {
+    const queued = popAllPendingRxItems(queryPatientId ?? undefined);
+    if (queued.length === 0 && !resetWhenEmpty) return;
+    setBlanks(queued.length > 0 ? queued.map((it) => [fromQueue(it)]) : [[]]);
+    setCurrent(0);
   };
 
   useEffect(() => {
@@ -94,22 +104,11 @@
     // First check for batch (multiple items for one prescription, e.g. homeopathic repertory)
     const batch = popRxBatch(queryPatientId ?? undefined);
     if (batch && batch.items.length > 0) {
-      setItems(
-        batch.items.map((it) => ({
-          medication_latin_name: it.medication_latin_name,
-          dosage_form: it.dosage_form,
-          dose: it.dose,
-          quantity: it.quantity || 1,
-          frequency: it.frequency,
-          duration: it.duration,
-        })),
-      );
-      setPendingRxRemaining(0);
+      setBlanks([batch.items.map(fromQueue)]);
+      setCurrent(0);
       return;
     }
-    if (getPendingRxCount() > 0) {
-      loadNextPendingRx();
-    }
+    loadPendingRx(false);
     // eslint-disable-next-line react-hooks/exhaustive-deps
   }, []);
 
@@ -139,14 +138,15 @@
         .order("sort_order");
 
       if (prescItems) {
-        setItems(prescItems.map((item) => ({
+        setCurrent(0);
+        setBlanks([prescItems.map((item) => ({
           medication_latin_name: item.medication_latin_name,
           dosage_form: item.dosage_form || "",
           dose: item.dose || "",
           quantity: item.quantity,
           frequency: item.frequency || "",
           duration: item.duration || "",
-        })));
+        }))]);
       }
     }
   };
@@ -172,103 +172,124 @@
     setItems(items.filter((_, i) => i !== index));
   };
 
+  const removeBlank = () => {
+    setBlanks((all) => (all.length > 1 ? all.filter((_, i) => i !== shown) : [[]]));
+    setCurrent(Math.max(0, Math.min(shown, blanks.length - 2)));
+  };
+
+  const saveOne = async (items: PrescriptionItem[]) => {
+    const { data: prescription, error } = await supabase
+      .from("prescriptions")
+      .insert({
+        patient_id: patient.id,
+        prescription_date: format(prescriptionDate, "yyyy-MM-dd"),
+        prescription_type: "standard",
+      })
+      .select()
+      .single();
+
+    if (error) throw error;
+
+    const { error: itemsError } = await supabase
+      .from("prescription_items")
+      .insert(items.map((item, idx) => ({
+        prescription_id: prescription.id,
+        medication_latin_name: item.medication_latin_name,
+        dosage_form: item.dosage_form || null,
+        dose: item.dose || null,
+        quantity: item.quantity,
+        frequency: item.frequency || null,
+        duration: item.duration || null,
+        sort_order: idx,
+      })));
+
+    if (itemsError) throw itemsError;
+
+    return { ...prescription, patient, items };
+  };
+
+  // Сохраняет все заполненные бланки по очереди. При сбое уже сохранённые
+  // бланки убираются из формы, чтобы повторное нажатие не создало дубликаты.
   const handleSave = async () => {
     if (!patient) { toast.error("Выберите пациента"); return; }
-    if (items.length === 0) { toast.error("Добавьте хотя бы один препарат"); return; }
+    if (filled.length === 0) { toast.error("Добавьте хотя бы один препарат"); return; }
 
     setSaving(true);
+    let done = 0;
     try {
-      const { data: prescription, error } = await supabase
-        .from("prescriptions")
-        .insert({
-          patient_id: patient.id,
-          prescription_date: format(prescriptionDate, "yyyy-MM-dd"),
-          prescription_type: "standard",
-        })
-        .select()
-        .single();
-
-      if (error) throw error;
-
-      const { error: itemsError } = await supabase
-        .from("prescription_items")
-        .insert(items.map((item, idx) => ({
-          prescription_id: prescription.id,
-          medication_latin_name: item.medication_latin_name,
-          dosage_form: item.dosage_form || null,
-          dose: item.dose || null,
-          quantity: item.quantity,
-          frequency: item.frequency || null,
-          duration: item.duration || null,
-          sort_order: idx,
-        })));
-
-      if (itemsError) throw itemsError;
-
-      setSavedPrescription({
-        ...prescription,
-        patient,
-        items,
-      });
-
-      toast.success("Рецепт сохранён");
+      for (const blank of filled) {
+        savedSoFar.current.push(await saveOne(blank));
+        done++;
+      }
+      setSavedList(savedSoFar.current);
+      setSavedCurrent(0);
+      setSavedChecked([]);
+      savedSoFar.current = [];
+      toast.success(filled.length > 1 ? `Сохранено рецептов: ${filled.length}` : "Рецепт сохранён");
     } catch (err: any) {
-      toast.error("Ошибка сохранения: " + err.message);
+      setBlanks(filled.slice(done));
+      setCurrent(0);
+      toast.error("Ошибка сохранения: " + err.message, {
+        description: filled.length > 1
+          ? `Сохранено ${done} из ${filled.length}. Оставшиеся бланки на месте — нажмите «Сохранить» ещё раз.`
+          : undefined,
+      });
     } finally {
       setSaving(false);
     }
   };
 
+  const savedSelected = (savedList ?? []).filter((_, i) => savedChecked[i] !== false).length;
+
   const handlePrint = () => {
-    const printContent = printRef.current;
-    if (!printContent) { toast.error("Бланк рецепта ещё не готов к печати"); return; }
+    const printed = collectRxBlanksHtml(printRef.current);
+    if (printed.length === 0) { toast.error("Бланк рецепта ещё не готов к печати"); return; }
     try {
-      printHtml(
-        "Рецепт",
-        printContent.innerHTML,
-        "@page { size: A4 portrait; margin: 0; } body { margin: 0; padding: 0; display: flex; justify-content: flex-end; } * { box-sizing: border-box; }",
-      );
+      if (printed.length === 1) {
+        printHtml(
+          "Рецепт",
+          printed[0],
+          "@page { size: A4 portrait; margin: 0; } body { margin: 0; padding: 0; display: flex; justify-content: flex-end; } * { box-sizing: border-box; }",
+        );
+        return;
+      }
+      if (savedSelected === 0) { toast.error("Отметьте галочкой хотя бы один бланк для печати"); return; }
+      printHtml("Рецепт", buildRxSheetsHtml(printed, savedChecked), RX_SHEETS_CSS);
     } catch (err: any) {
       toast.error("Печать не открылась: " + (err?.message || String(err)));
     }
   };
 
   const handleNewPrescription = () => {
-    setSavedPrescription(null);
-    setItems([]);
-    // try to auto-load next queued Rx blank
-    setTimeout(() => loadNextPendingRx(), 0);
+    setSavedList(null);
+    // подхватить бланки, отправленные из назначений за это время
+    loadPendingRx(true);
   };
 
-  if (savedPrescription) {
+  if (savedList) {
     return (
       <div className="space-y-4">
-        {pendingRxRemaining > 0 && (
-          <div className="flex items-center gap-3 p-3 rounded-lg bg-accent/50 border border-accent text-sm">
-            <FileText className="h-4 w-4 text-primary shrink-0" />
-            <span>В очереди ещё <b>{pendingRxRemaining}</b> бланк(ов) из ассистента — нажмите «Следующий бланк», чтобы продолжить.</span>
-          </div>
-        )}
         <div className="flex gap-2 flex-wrap">
           <Button onClick={handlePrint}>
-            <Printer className="h-4 w-4 mr-2" /> Печать рецепта
+            <Printer className="h-4 w-4 mr-2" />
+            {savedList.length > 1 ? `Печать выбранных (${savedSelected})` : "Печать рецепта"}
+          </Button>
+          <Button variant="outline" onClick={handleNewPrescription}>
+            Новый рецепт
           </Button>
-          {pendingRxRemaining > 0 ? (
-            <Button onClick={handleNewPrescription}>
-              <FileText className="h-4 w-4 mr-2" /> Следующий бланк ({pendingRxRemaining})
-            </Button>
-          ) : (
-            <Button variant="outline" onClick={handleNewPrescription}>
-              Новый рецепт
-            </Button>
-          )}
           <Button variant="outline" onClick={onSaved}>
             К истории
           </Button>
         </div>
-        <div ref={printRef}>
-          <PrescriptionPrint prescription={savedPrescription} />
-        </div>
+        <RxBlankPager
+          prescriptions={savedList}
+          editable
+          current={Math.min(savedCurrent, savedList.length - 1)}
+          onCurrentChange={setSavedCurrent}
+          checked={savedChecked}
+          onCheckedChange={setSavedChecked}
+          containerRef={printRef}
+        />
       </div>
     );
   }
@@ -297,14 +318,28 @@
             </div>
           )}
 
-          {pendingRxRemaining > 0 && !repeatPrescriptionId && (
-            <div className="flex items-start gap-3 p-3 rounded-lg bg-primary/5 border border-primary/20">
-              <FileText className="h-5 w-5 text-primary mt-0.5 shrink-0" />
-              <div className="text-sm">
-                <p className="font-medium">Бланк из AI-ассистента — препарат уже подставлен</p>
-                <p className="text-muted-foreground">
-                  После сохранения откроется следующий бланк. Осталось в очереди: <b>{pendingRxRemaining}</b>.
-                </p>
+          {blanks.length > 1 && (
+            <div className="space-y-3 p-3 rounded-lg bg-primary/5 border border-primary/20">
+              <div className="flex items-start gap-3">
+                <FileText className="h-5 w-5 text-primary mt-0.5 shrink-0" />
+                <div className="text-sm">
+                  <p className="font-medium">Выписано бланков: {blanks.length} — все уже здесь</p>
+                  <p className="text-muted-foreground">
+                    Листайте и правьте каждый. Сохранение записывает все бланки сразу; какие печатать — отметите галочками в предпросмотре.
+                  </p>
+                </div>
+              </div>
+              <div className="flex flex-wrap items-center gap-2">
+                <RxPagerNav
+                  count={blanks.length}
+                  current={shown}
+                  onChange={setCurrent}
+                  noun="Бланк"
+                  chipClass={(i) => (i !== shown && blanks[i].some((it) => noLatin(it.medication_latin_name)) ? "border-amber-500 text-amber-700 dark:text-amber-400" : undefined)}
+                />
+                <Button type="button" variant="ghost" size="sm" onClick={removeBlank}>
+                  <Trash2 className="h-4 w-4 mr-1 text-destructive" /> Убрать этот бланк
+                </Button>
               </div>
             </div>
           )}
@@ -337,7 +372,7 @@
           {/* Doctor (readonly) */}
           <div className="space-y-2">
             <Label>Врач</Label>
-            <Input value="Профессор, д.м.н. Тарусин Дмитрий Игоревич" readOnly className="bg-secondary/30" />
+            <Input value={DOCTOR_NAME} readOnly className="bg-secondary/30" />
           </div>
 
           {/* Medications */}
@@ -394,24 +429,25 @@
           </div>
 
           <div className="flex gap-3">
-            {patient && items.length > 0 && (
+            {patient && filled.length > 0 && (
               <PrescriptionPreview
-                prescription={{
+                prescriptions={filled.map((blankItems) => ({
                   prescription_date: format(prescriptionDate, "yyyy-MM-dd"),
-                  doctor_name: "Профессор, д.м.н. Тарусин Дмитрий Игоревич",
+                  doctor_name: DOCTOR_NAME,
                   prescription_type: "standard",
                   patient,
-                  items,
-                }}
+                  items: blankItems,
+                }))}
+                initialIndex={Math.max(0, filled.indexOf(items))}
                 trigger={
                   <Button variant="outline" type="button">
-                    <Eye className="h-4 w-4 mr-2" /> Предпросмотр
+                    <Eye className="h-4 w-4 mr-2" /> Предпросмотр{filled.length > 1 ? ` (${filled.length})` : ""}
                   </Button>
                 }
               />
             )}
-            <Button onClick={handleSave} disabled={saving || !patient || items.length === 0} className="flex-1">
-              {saving ? "Сохранение..." : "Сохранить рецепт"}
+            <Button onClick={handleSave} disabled={saving || !patient || filled.length === 0} className="flex-1">
+              {saving ? "Сохранение..." : filled.length > 1 ? `Сохранить все рецепты (${filled.length})` : "Сохранить рецепт"}
             </Button>
           </div>
         </CardContent>
--- a/src/components/cabinet/RxItemsPreviewDialog.tsx
+++ b/src/components/cabinet/RxItemsPreviewDialog.tsx
@@ -10,6 +10,7 @@
 import { toast } from "sonner";
 import type { ParsedRxItem, ActivePatientContext } from "@/lib/protocolBridge";
 import { PatientConfirmationBanner } from "./PatientConfirmationBanner";
+import { RxPagerNav } from "@/components/prescriptions/RxPagerNav";
 import type { PatientSelection } from "./PatientPickerPopover";
 import {
   normalizeRxItems, needsRxLookup, hasCyrillicLatinName, type RxSource,
@@ -51,6 +52,11 @@
 }: Props) {
   const [normalizing, setNormalizing] = useState<string[]>([]);
   const autoDone = useRef(false);
+  // Листание: по одному рецепту крупно либо все списком.
+  const [view, setView] = useState<"one" | "list">("one");
+  const [page, setPage] = useState(0);
+  const cur = Math.min(page, Math.max(items.length - 1, 0));
+  useEffect(() => { if (open) setPage(0); }, [open]);
 
   const update = (id: string, patch: Partial<EditableRxItem>) => {
     onItemsChange(items.map((it) => (it._id === id ? { ...it, ...patch } : it)));
@@ -198,9 +204,35 @@
                 Нажмите «Уточнить» или впишите латынь вручную.
               </div>
             )}
-            <ScrollArea className="flex-1 pr-3 -mr-3">
+            <div className="flex flex-wrap items-center gap-2">
+              {view === "one" && (
+                <RxPagerNav
+                  count={items.length}
+                  current={cur}
+                  onChange={setPage}
+                  noun="Рецепт"
+                  chipClass={(i) =>
+                    i === cur ? undefined
+                      : !items[i]._selected ? "opacity-50 line-through"
+                      : hasCyrillicLatinName(items[i].medication_latin_name) ? "border-amber-500 text-amber-700 dark:text-amber-400"
+                      : undefined}
+                />
+              )}
+              {items.length > 1 && (
+                <Button
+                  type="button"
+                  variant="ghost"
+                  size="sm"
+                  className="h-8 text-xs ml-auto"
+                  onClick={() => setView(view === "one" ? "list" : "one")}
+                >
+                  {view === "one" ? "Показать все списком" : "Листать по одному"}
+                </Button>
+              )}
+            </div>
+            <ScrollArea className="flex-1 min-h-0 pr-3 -mr-3">
               <div className="space-y-3 py-2">
-                {items.map((it, idx) => (
+                {items.map((it, idx) => view === "one" && idx !== cur ? null : (
                   <div key={it._id} className="border rounded-md p-3 bg-card space-y-2 text-sm">
                     <div className="flex items-start gap-2">
                       <Checkbox
--- /dev/null
+++ b/src/components/prescriptions/RxPagerNav.tsx
@@ -0,0 +1,45 @@
+import { Button } from "@/components/ui/button";
+import { ChevronLeft, ChevronRight } from "lucide-react";
+import { cn } from "@/lib/utils";
+
+interface RxPagerNavProps {
+  count: number;
+  current: number;
+  onChange: (index: number) => void;
+  /** Что листаем: «Бланк» или «Рецепт». */
+  noun: string;
+  /** Дополнительные классы номера (например, пометка «нет латыни»). */
+  chipClass?: (index: number) => string | undefined;
+}
+
+/** Листание «Назад / номера / Вперёд». Скрыто, когда листать нечего. */
+export function RxPagerNav({ count, current, onChange, noun, chipClass }: RxPagerNavProps) {
+  if (count <= 1) return null;
+  return (
+    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`Листание: ${noun}`}>
+      <Button type="button" variant="outline" size="sm" disabled={current <= 0} onClick={() => onChange(current - 1)}>
+        <ChevronLeft className="h-4 w-4 mr-1" /> Назад
+      </Button>
+      {Array.from({ length: count }, (_, i) => (
+        <button
+          type="button"
+          key={i}
+          aria-label={`${noun} ${i + 1}`}
+          aria-current={i === current ? "true" : undefined}
+          onClick={() => onChange(i)}
+          className={cn(
+            "h-8 min-w-8 px-2 rounded-md border text-xs font-medium transition",
+            i === current ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted",
+            chipClass?.(i),
+          )}
+        >
+          {i + 1}
+        </button>
+      ))}
+      <Button type="button" variant="outline" size="sm" disabled={current >= count - 1} onClick={() => onChange(current + 1)}>
+        Вперёд <ChevronRight className="h-4 w-4 ml-1" />
+      </Button>
+      <span className="text-xs text-muted-foreground ml-1">{noun} {current + 1} из {count}</span>
+    </div>
+  );
+}
--- /dev/null
+++ b/src/components/prescriptions/RxBlankPager.tsx
@@ -0,0 +1,81 @@
+import type { RefObject } from "react";
+import { Checkbox } from "@/components/ui/checkbox";
+import { Button } from "@/components/ui/button";
+import { PrescriptionPrint, type PrescriptionLang } from "./PrescriptionPrint";
+import { RxPagerNav } from "./RxPagerNav";
+
+interface RxBlankPagerProps {
+  prescriptions: any[];
+  lang?: PrescriptionLang;
+  editable?: boolean;
+  /** Смена значения сбрасывает правки на бланках к исходным данным. */
+  resetKey?: string | number;
+  current: number;
+  onCurrentChange: (index: number) => void;
+  /** Галочки «печатать этот бланк». */
+  checked: boolean[];
+  onCheckedChange: (checked: boolean[]) => void;
+  containerRef: RefObject<HTMLDivElement>;
+}
+
+/**
+ * Все бланки сразу: показан один, остальные скрыты, но остаются в DOM,
+ * поэтому правки на каждом бланке сохраняются при листании и попадают в печать.
+ */
+export function RxBlankPager({
+  prescriptions, lang = "ru", editable = false, resetKey = 0,
+  current, onCurrentChange, checked, onCheckedChange, containerRef,
+}: RxBlankPagerProps) {
+  const many = prescriptions.length > 1;
+  const selectedCount = prescriptions.filter((_, i) => checked[i] !== false).length;
+  const setAll = (value: boolean) => onCheckedChange(prescriptions.map(() => value));
+  const toggle = (index: number, value: boolean) =>
+    onCheckedChange(prescriptions.map((_, i) => (i === index ? value : checked[i] !== false)));
+
+  return (
+    <div className="space-y-3">
+      {many && (
+        <div className="space-y-2 rounded-md border bg-muted/30 p-2">
+          <RxPagerNav
+            count={prescriptions.length}
+            current={current}
+            onChange={onCurrentChange}
+            noun="Бланк"
+            chipClass={(i) => (checked[i] === false && i !== current ? "opacity-50 line-through" : undefined)}
+          />
+          <div className="flex flex-wrap items-center gap-3 text-sm">
+            <label className="flex items-center gap-2 cursor-pointer">
+              <Checkbox
+                checked={checked[current] !== false}
+                onCheckedChange={(v) => toggle(current, v === true)}
+                aria-label="Печатать этот бланк"
+              />
+              Печатать этот бланк
+            </label>
+            <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAll(true)}>
+              Выбрать все
+            </Button>
+            <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAll(false)}>
+              Снять все
+            </Button>
+            <span className="text-xs text-muted-foreground">
+              К печати: {selectedCount} из {prescriptions.length}
+            </span>
+          </div>
+        </div>
+      )}
+      <div ref={containerRef}>
+        {prescriptions.map((p, i) => (
+          <div
+            key={`${p.id || "draft"}-${i}-${lang}-${resetKey}`}
+            data-rx-blank={i}
+            className="justify-center"
+            style={{ display: i === current ? "flex" : "none" }}
+          >
+            <PrescriptionPrint prescription={p} lang={lang} editable={editable} />
+          </div>
+        ))}
+      </div>
+    </div>
+  );
+}
--- /dev/null
+++ b/src/test/rxBatch.test.ts
@@ -0,0 +1,40 @@
+import { describe, it, expect, beforeEach } from "vitest";
+import { buildRxSheetsHtml, collectRxBlanksHtml } from "@/lib/prescriptions/printHtml";
+import { pushPendingRxItems, popAllPendingRxItems, getPendingRxCount, type ParsedRxItem } from "@/lib/protocolBridge";
+
+const rx = (name: string): ParsedRxItem => ({
+  medication_latin_name: name, dosage_form: "tabulettae", dose: "", quantity: 1, frequency: "", duration: "",
+});
+
+describe("выписка нескольких рецептов", () => {
+  beforeEach(() => localStorage.clear());
+
+  it("в форму приходят сразу все выписанные рецепты пациента, а не по одному", () => {
+    pushPendingRxItems(Array.from({ length: 10 }, (_, i) => rx(`Drug${i + 1}`)), "p1");
+    const all = popAllPendingRxItems("p1");
+    expect(all.map((i) => i.medication_latin_name)).toEqual(Array.from({ length: 10 }, (_, i) => `Drug${i + 1}`));
+    expect(getPendingRxCount()).toBe(0);
+  });
+
+  it("рецепты другого пациента остаются в очереди", () => {
+    pushPendingRxItems([rx("A"), rx("B")], "p1");
+    pushPendingRxItems([rx("C")], "p2");
+    expect(popAllPendingRxItems("p1").map((i) => i.medication_latin_name)).toEqual(["A", "B"]);
+    expect(popAllPendingRxItems("p2").map((i) => i.medication_latin_name)).toEqual(["C"]);
+  });
+
+  it("в печать идут только отмеченные галочкой бланки, каждый на своём листе", () => {
+    const html = buildRxSheetsHtml(["<b>1</b>", "<b>2</b>", "<b>3</b>"], [true, false, true]);
+    expect(html).toBe('<div class="rx-sheet"><b>1</b></div><div class="rx-sheet"><b>3</b></div>');
+  });
+
+  it("без снятых галочек печатаются все бланки", () => {
+    expect(buildRxSheetsHtml(["a", "b"], []).match(/rx-sheet/g)).toHaveLength(2);
+  });
+
+  it("печать берёт текст бланков из окна, включая скрытые при листании", () => {
+    const box = document.createElement("div");
+    box.innerHTML = '<div data-rx-blank="0" style="display:none"><i>исправлено</i></div><div data-rx-blank="1"><i>второй</i></div>';
+    expect(collectRxBlanksHtml(box)).toEqual(["<i>исправлено</i>", "<i>второй</i>"]);
+  });
+});
--- /dev/null
+++ b/src/test/rxBatchPreview.test.tsx
@@ -0,0 +1,97 @@
+import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
+import { render, screen, fireEvent, within } from "@testing-library/react";
+import { PrescriptionPreview } from "@/components/prescriptions/PrescriptionPreview";
+import { RxItemsPreviewDialog, type EditableRxItem } from "@/components/cabinet/RxItemsPreviewDialog";
+import { useState } from "react";
+
+vi.mock("@/lib/exportPdf", () => ({ exportNodeToPdf: vi.fn() }));
+vi.mock("@/lib/prescriptions/normalizeRx", async (orig) => ({
+  ...(await orig<typeof import("@/lib/prescriptions/normalizeRx")>()),
+  normalizeRxItems: vi.fn(async () => null),
+}));
+
+const blank = (name: string) => ({
+  prescription_date: "2026-12-09",
+  doctor_name: "Профессор",
+  prescription_type: "standard",
+  patient: { full_name: "Иванов Иван", birth_date: "2010-01-01" },
+  items: [{ medication_latin_name: name, dosage_form: "", dose: "", quantity: 1, frequency: "", duration: "" }],
+});
+
+describe("предпросмотр нескольких рецептов", () => {
+  let written = "";
+  beforeEach(() => {
+    written = "";
+    vi.spyOn(window, "open").mockReturnValue({
+      document: { open: vi.fn(), write: (h: string) => { written = h; }, close: vi.fn() },
+      focus: vi.fn(), print: vi.fn(), close: vi.fn(),
+    } as any);
+  });
+  afterEach(() => vi.restoreAllMocks());
+
+  it("показывает все 10 бланков, листает вперёд-назад и печатает только отмеченные", () => {
+    const list = Array.from({ length: 10 }, (_, i) => blank(`Drug${i + 1}`));
+    render(<PrescriptionPreview prescriptions={list} trigger={<button>Предпросмотр</button>} />);
+    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр" }));
+
+    expect(screen.getByText("Бланк 1 из 10")).toBeInTheDocument();
+    expect(document.querySelectorAll("[data-rx-blank]")).toHaveLength(10);
+
+    fireEvent.click(screen.getByRole("button", { name: /Вперёд/ }));
+    expect(screen.getByText("Бланк 2 из 10")).toBeInTheDocument();
+    const second = document.querySelector<HTMLElement>('[data-rx-blank="1"]')!;
+    expect(second.style.display).toBe("flex");
+    expect(document.querySelector<HTMLElement>('[data-rx-blank="0"]')!.style.display).toBe("none");
+
+    // правка на втором бланке сохраняется при листании
+    within(second).getByRole("textbox", { name: "Препарат 1" }).textContent = "Исправлено";
+    fireEvent.click(screen.getByRole("button", { name: /Назад/ }));
+    expect(screen.getByText("Бланк 1 из 10")).toBeInTheDocument();
+
+    // снять галочку с первого бланка
+    fireEvent.click(screen.getByRole("checkbox", { name: "Печатать этот бланк" }));
+    expect(screen.getByText("К печати: 9 из 10")).toBeInTheDocument();
+    fireEvent.click(screen.getByRole("button", { name: "Печать выбранных (9)" }));
+
+    expect(written.match(/class="rx-sheet"/g)).toHaveLength(9);
+    expect(written).not.toContain("Drug1<");
+    expect(written).toContain("Исправлено");
+    expect(written).toContain("Drug10");
+  });
+
+  it("один рецепт — предпросмотр без листания, как раньше", () => {
+    render(<PrescriptionPreview prescription={blank("Solo")} trigger={<button>Предпросмотр</button>} />);
+    fireEvent.click(screen.getByRole("button", { name: "Предпросмотр" }));
+    expect(screen.queryByRole("button", { name: /Вперёд/ })).toBeNull();
+    fireEvent.click(screen.getByRole("button", { name: "Печать" }));
+    expect(written).toContain("Solo");
+    expect(written).not.toContain("rx-sheet");
+  });
+});
+
+describe("окно уточнения рецептов", () => {
+  function Host() {
+    const [items, setItems] = useState<EditableRxItem[]>(
+      Array.from({ length: 10 }, (_, i) => ({
+        _id: `id${i}`, _selected: true, _needsLookup: false,
+        medication_ru_name: `Препарат ${i + 1}`, medication_latin_name: `Drug${i + 1}`,
+        dosage_form: "tabulettae", dose: "", quantity: 1, frequency: "", duration: "", signa: null,
+      })),
+    );
+    return <RxItemsPreviewDialog open onOpenChange={() => {}} items={items} onItemsChange={setItems} onConfirm={() => {}} />;
+  }
+
+  it("листает все 10 рецептов и даёт править любой", () => {
+    render(<Host />);
+    expect(screen.getByText("Рецепт 1 из 10")).toBeInTheDocument();
+    expect(screen.getByDisplayValue("Drug1")).toBeInTheDocument();
+    fireEvent.click(screen.getByRole("button", { name: "Рецепт 10" }));
+    expect(screen.getByText("Рецепт 10 из 10")).toBeInTheDocument();
+    fireEvent.change(screen.getByDisplayValue("Drug10"), { target: { value: "Tamsulosini" } });
+    fireEvent.click(screen.getByRole("button", { name: /Назад/ }));
+    expect(screen.getByDisplayValue("Drug9")).toBeInTheDocument();
+    fireEvent.click(screen.getByRole("button", { name: "Показать все списком" }));
+    expect(screen.getByDisplayValue("Tamsulosini")).toBeInTheDocument();
+    expect(screen.getByDisplayValue("Drug1")).toBeInTheDocument();
+  });
+});
```
