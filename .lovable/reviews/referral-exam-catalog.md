# Путёвка: пустой перечень обследований

## Что нашёл

- Данные целы: в справочнике 15 обследований, 7 отмечены по умолчанию; права доступа в порядке.
- Окно выдачи загружает перечень один раз при открытии и **не проверяет ошибку**. Если запрос не прошёл (обрыв связи, сбой маршрута, просроченный вход), окно пишет «Справочник обследований пуст», а «Создать и печатать» останавливается на «Отметьте хотя бы одно обследование» — до печати дело не доходит.
- Почему запрос не проходит именно у вас, по журналам установить не могу: они хранят только последний час, и ваших обращений к перечню в них нет. У меня на tarusin.pro перечень загружается.

## Что меняю (только окно выдачи путёвки)

1. Перечень загружается с тремя попытками; пустой ответ тоже считается сбоем.
2. Пока идёт загрузка — надпись «Загружаю перечень обследований…».
3. При сбое — красная плашка с причиной и кнопкой «Повторить» вместо «Справочник пуст». Вручную добавленные пункты при повторе сохраняются.
4. Если нажать «Создать и печатать» при незагруженном перечне — подсказка нажать «Повторить».

Печать, сохранение путёвки, справочник и остальные окна не затрагиваются.

## Новый файл `src/lib/surgery/examCatalogLoader.ts`

```ts
/**
 * Загрузка справочника обследований для путёвки с повтором.
 * Пустой ответ и ошибка считаются сбоем: справочник в рабочей базе не бывает пустым,
 * а молчаливо пустой список не даёт выдать путёвку.
 */
export interface CatalogFetchResult<T> {
  data: T[] | null;
  error: { message?: string } | null;
}

export class ExamCatalogLoadError extends Error {
  constructor(public readonly reason: string) {
    super(reason);
    this.name = "ExamCatalogLoadError";
  }
}

export async function loadWithRetry<T>(
  fetchOnce: () => PromiseLike<CatalogFetchResult<T>>,
  { attempts = 3, delayMs = 700 }: { attempts?: number; delayMs?: number } = {},
): Promise<T[]> {
  let reason = "пустой ответ сервера";
  for (let i = 0; i < attempts; i++) {
    if (i > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    try {
      const { data, error } = await fetchOnce();
      if (error) reason = error.message || "ошибка сервера";
      else if (data && data.length > 0) return data;
      else reason = "пустой ответ сервера";
    } catch (e: any) {
      reason = e?.message || String(e);
    }
  }
  throw new ExamCatalogLoadError(reason);
}
```

## Новый тест `src/test/examCatalogLoader.test.ts` (3 проверки, проходят)

## Правка `src/components/visits/SurgeryReferralDialog.tsx`

```diff
diff --git a/src/components/visits/SurgeryReferralDialog.tsx b/src/components/visits/SurgeryReferralDialog.tsx
index 92cd269c..4b08d7f0 100644
--- a/src/components/visits/SurgeryReferralDialog.tsx
+++ b/src/components/visits/SurgeryReferralDialog.tsx
@@ -1,6 +1,6 @@
 import { useEffect, useMemo, useState } from "react";
 import { useNavigate } from "react-router-dom";
-import { CalendarIcon, Loader2, Plus, Stethoscope, Trash2, Wand2 } from "lucide-react";
+import { CalendarIcon, Loader2, Plus, RefreshCw, Stethoscope, Trash2, Wand2 } from "lucide-react";
 import { toast } from "sonner";
 import { supabase } from "@/integrations/supabase/client";
 import { Button } from "@/components/ui/button";
@@ -23,6 +23,7 @@ import {
 } from "@/components/ui/dialog";
 import { cn } from "@/lib/utils";
 import { calcAgeText, DEFAULT_MEMO_BODY, plannedDateText, joinOperations } from "@/lib/surgery/referral";
+import { loadWithRetry } from "@/lib/surgery/examCatalogLoader";
 
 interface Props {
   patientId?: string | null;
@@ -62,6 +63,8 @@ export function SurgeryReferralDialog({ patientId, patientName, birthDate, visit
   const [dateFrom, setDateFrom] = useState<Date | undefined>();
   const [dateTo, setDateTo] = useState<Date | undefined>();
   const [exams, setExams] = useState<ExamRow[]>([]);
+  const [catalogState, setCatalogState] = useState<"loading" | "ready" | "error">("loading");
+  const [catalogError, setCatalogError] = useState("");
   const [newExam, setNewExam] = useState("");
   const [memoTitle, setMemoTitle] = useState("Памятка пациенту, которому предстоит оперативное лечение");
   const [memoBody, setMemoBody] = useState(DEFAULT_MEMO_BODY);
@@ -100,6 +103,35 @@ export function SurgeryReferralDialog({ patientId, patientName, birthDate, visit
       .toLowerCase();
   }, [protocolData]);
 
+  /** Справочник обследований: с повтором; сбой показывается в окне, а не пустым списком */
+  const loadExamCatalog = async (keepCustom = false) => {
+    setCatalogState("loading");
+    setCatalogError("");
+    try {
+      const catalog = await loadWithRetry<any>(() =>
+        supabase.from("surgery_exam_catalog").select("*").eq("is_active", true).order("sort_order"),
+      );
+      setExams((prev) => [
+        ...catalog.map((c: any) => ({
+          id: c.id,
+          name: c.name,
+          note: c.note,
+          group_name: c.group_name,
+          valid_days: c.valid_days,
+          is_default: c.is_default,
+          sort_order: c.sort_order,
+          checked: !!c.is_default,
+        })),
+        // при «Повторить» добавленные вручную пункты не теряются
+        ...(keepCustom ? prev.filter((e) => e.custom) : []),
+      ]);
+      setCatalogState("ready");
+    } catch (e: any) {
+      setCatalogError(e?.message || String(e));
+      setCatalogState("error");
+    }
+  };
+
   useEffect(() => {
     if (!open) return;
     setFullName(patientName || "");
@@ -109,24 +141,12 @@ export function SurgeryReferralDialog({ patientId, patientName, birthDate, visit
     // Путёвка обычно выдаётся в день консультации — подставляем сегодняшнюю дату
     setDateFrom((prev) => prev || new Date());
     if (protocolOperation.length) setOpList(protocolOperation);
+    void loadExamCatalog();
     (async () => {
-      const [{ data: catalog }, { data: memo }, { data: ops }] = await Promise.all([
-        supabase.from("surgery_exam_catalog").select("*").eq("is_active", true).order("sort_order"),
+      const [{ data: memo }, { data: ops }] = await Promise.all([
         supabase.from("surgery_memo_templates").select("*").eq("is_active", true).maybeSingle(),
         supabase.from("surgery_catalog").select("name").order("name").limit(300),
       ]);
-      setExams(
-        (catalog || []).map((c: any) => ({
-          id: c.id,
-          name: c.name,
-          note: c.note,
-          group_name: c.group_name,
-          valid_days: c.valid_days,
-          is_default: c.is_default,
-          sort_order: c.sort_order,
-          checked: !!c.is_default,
-        }))
-      );
       if (memo) {
         setMemoTitle(memo.title || memoTitle);
         setMemoBody(memo.body || DEFAULT_MEMO_BODY);
@@ -204,7 +224,12 @@ export function SurgeryReferralDialog({ patientId, patientName, birthDate, visit
     }
     const chosen = exams.filter((e) => e.checked);
     if (chosen.length === 0) {
-      toast.error("Отметьте хотя бы одно обследование");
+      toast.error(
+        catalogState === "ready" ? "Отметьте хотя бы одно обследование" : "Перечень обследований ещё не загрузился",
+        catalogState === "ready"
+          ? undefined
+          : { description: "Нажмите «Повторить» в блоке «Перечень обследований» и затем создайте путёвку." },
+      );
       return;
     }
 
@@ -420,6 +445,21 @@ export function SurgeryReferralDialog({ patientId, patientName, birthDate, visit
             <Label>Перечень обследований</Label>
             <ScrollArea className="h-64 pr-3">
               <div className="space-y-3">
+                {catalogState === "loading" ? (
+                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
+                    <Loader2 className="h-4 w-4 animate-spin" /> Загружаю перечень обследований…
+                  </div>
+                ) : null}
+                {catalogState === "error" ? (
+                  <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm">
+                    <div className="text-destructive">
+                      Перечень обследований не загрузился ({catalogError}). Данные в базе на месте — нажмите «Повторить».
+                    </div>
+                    <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => void loadExamCatalog(true)}>
+                      <RefreshCw className="h-4 w-4" /> Повторить
+                    </Button>
+                  </div>
+                ) : null}
                 {groups.map(([group, rows]) => (
                   <div key={group} className="space-y-1">
                     <div className="text-xs font-semibold text-muted-foreground uppercase">{group}</div>
@@ -453,11 +493,6 @@ export function SurgeryReferralDialog({ patientId, patientName, birthDate, visit
                     ))}
                   </div>
                 ))}
-                {exams.length === 0 ? (
-                  <div className="text-sm text-muted-foreground">
-                    Справочник обследований пуст — добавьте пункты ниже или заполните его в админке.
-                  </div>
-                ) : null}
               </div>
             </ScrollArea>
             <div className="flex gap-2">
```
