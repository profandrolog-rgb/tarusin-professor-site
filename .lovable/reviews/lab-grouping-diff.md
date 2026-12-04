# Группировка распознанных анализов — точный diff

## Что меняется
- В осмотре, предпросмотре и печати появляются отдельные группы по названиям исследований из распознавания.
- Группы и показатели сохраняют порядок распознавания (сохранения), без алфавитной сортировки.
- Исследования с разными датами или исходными файлами не объединяются.
- При новом распознавании название исследования записывается в существующее поле `test_group`, вместо первого слова названия показателя.
- Значения, единицы, референсы, сопоставление со справочником, даты и права доступа не меняются. Миграций, изменений маршрутов и зависимостей нет.

## Ограничение старых результатов
В старых записях и кэше название исследования могло уже потеряться. Этим diff не угадываются медицинские группы, не переписываются старые данные и не запускается повторное платное распознавание. Для результатов без названия группы показывается «Группа не указана»; прежние непустые названия остаются как сохранены. Новое извлечение названий групп заработает после отдельно разрешённой выкладки функции распознавания.

## Точный объём
10 файлов: один общий помощник группировки, таблица осмотра, общий печатный макет, две страницы загрузки анализов для предпросмотра/печати, два файла распознавания, два файла тестов и правило в `AGENTS.md`.

После подтверждения: применить только приведённый diff; проверить группы и порядок, сохранность чисел и дат, разные источники, осмотр, предпросмотр и печать на синтетических данных. Не публиковать сайт, не выкладывать функцию и не вызывать платное ИИ-распознавание без отдельной команды.

## Diff

```diff
--- /dev/null
+++ b/src/lib/visits/recognizedLabs.ts
@@ -0,0 +1,19 @@
+interface GroupedLabRow {
+  test_group?: string | null;
+  test_date?: string | null;
+  source_document?: string | null;
+}
+
+// Keep source order within each study; never merge different dates or documents.
+export function groupRecognizedLabs<T extends GroupedLabRow>(rows: readonly T[]) {
+  const groups = new Map<string, { key: string; title: string; rows: T[] }>();
+  for (const row of rows) {
+    const stored = row.test_group?.trim();
+    const title = stored && stored !== "Загружено" ? stored : "Группа не указана";
+    const key = JSON.stringify([title, row.test_date || "", row.source_document || ""]);
+    const existing = groups.get(key);
+    if (existing) existing.rows.push(row);
+    else groups.set(key, { key, title, rows: [row] });
+  }
+  return Array.from(groups.values());
+}

--- a/supabase/functions/parse-medical-pdf/normalizeExtraction.ts
+++ b/supabase/functions/parse-medical-pdf/normalizeExtraction.ts
@@ -1,4 +1,8 @@
 // Preserve page dates and every extracted row; do not invent missing measurements.
+export function extractedLabGroup(value: unknown): string {
+  return typeof value === 'string' && value.trim() ? value.trim() : 'Группа не указана';
+}
+
 export function findLabMatch<T extends { _norm: string[] }>(catalog: T[], target: string): T | undefined {
   const exact = catalog.find((c) => c._norm.includes(target));
   if (exact) return exact;

--- a/supabase/functions/parse-medical-pdf/index.ts
+++ b/supabase/functions/parse-medical-pdf/index.ts
@@ -1,5 +1,5 @@
 import { createClient } from 'npm:@supabase/supabase-js@2';
-import { findLabMatch, normalizeExtraction } from './normalizeExtraction.ts';
+import { extractedLabGroup, findLabMatch, normalizeExtraction } from './normalizeExtraction.ts';
 
 const corsHeaders = {
   'Access-Control-Allow-Origin': '*',
@@ -21,7 +21,7 @@
   "document_type": "lab" | "ultrasound" | "consultation" | "other",
   "document_date": "YYYY-MM-DD" | null,
   "lab_results": [
-    { "analyte": string, "value": number, "unit": string | null,
+    { "analyte": string, "test_group": string | null, "value": number, "unit": string | null,
       "ref_low": number | null, "ref_high": number | null,
       "ref_text": string | null,
       "comment": string | null,
@@ -33,6 +33,10 @@
   ],
   "conclusion_text": string | null
 }
+ГРУППИРОВКА И ПОРЯДОК:
+- test_group — название вида исследования или раздела из исходного бланка: «Клинический анализ крови», «Общий анализ мочи», «Биохимия», «Гормональный профиль», «Аминокислоты», «Анализ кала», «Посевы» и другие названия, явно указанные в источнике.
+- Сохраняй порядок исследований и показателей внутри них ровно как в исходном документе; НЕ сортируй показатели по алфавиту и НЕ объединяй разные исследования.
+- Для каждого показателя повторяй название его исследования в test_group; не заменяй его названием показателя. Если название исследования не указано и нельзя прочитать — test_group=null, не угадывай его по одному показателю.
 ПРАВИЛА ПО РЕФЕРЕНСУ (колонка «Референсные значения»):
 - «A - B», «A – B», «A..B», «A—B» → ref_low=A, ref_high=B (десятичный разделитель — точка или запятая, приведи к точке).
 - «< B», «≤ B», «до B», «менее B» → ref_low=null, ref_high=B.
@@ -420,7 +424,7 @@
         patient_id: patient_id || null,
         consultation_case_id: consultation_case_id || null,
         visit_id: visit_id || null,
-        test_group: match?.name?.split(' ')[0] || 'Загружено',
+        test_group: extractedLabGroup(lr.test_group),
         test_name: match?.name || lr.analyte,
         test_code: null,
         value: lr.value,

--- a/src/components/medical/VisitRecognizedLabs.tsx
+++ b/src/components/medical/VisitRecognizedLabs.tsx
@@ -3,11 +3,14 @@
 import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
 import { Button } from "@/components/ui/button";
 import { Badge } from "@/components/ui/badge";
+import { groupRecognizedLabs } from "@/lib/visits/recognizedLabs";
 import { RefreshCw, FlaskConical } from "lucide-react";
 
 interface LabRow {
   id: string;
   test_name: string;
+  test_group: string | null;
+  source_document: string | null;
   value: number | null;
   unit: string | null;
   reference_min: number | null;
@@ -36,10 +39,9 @@
     setLoading(true);
     const { data } = await supabase
       .from("lab_results")
-      .select("id, test_name, value, unit, reference_min, reference_max, test_date, needs_review")
+      .select("id, test_group, source_document, test_name, value, unit, reference_min, reference_max, test_date, needs_review")
       .eq("visit_id", visitId)
-      .order("test_group", { ascending: true })
-      .order("test_name", { ascending: true });
+      .order("created_at", { ascending: true });
     const list = (data as LabRow[]) || [];
     setRows(list);
     onRowsLoadedRef.current?.(list.map((r) => r.id));
@@ -78,8 +80,12 @@
                   <th className="text-left py-1 pl-2"></th>
                 </tr>
               </thead>
-              <tbody>
-                {rows.map((r) => {
+              {groupRecognizedLabs(rows).map((group) => (
+              <tbody key={group.key}>
+                <tr className="border-b bg-muted/50">
+                  <th colSpan={6} scope="rowgroup" className="py-2 text-left font-semibold">{group.title}</th>
+                </tr>
+                {group.rows.map((r) => {
                   const out = r.value != null && (
                     (r.reference_min != null && r.value < r.reference_min) ||
                     (r.reference_max != null && r.value > r.reference_max)
@@ -102,6 +108,7 @@
                   );
                 })}
               </tbody>
+              ))}
             </table>
           </div>
         )}

--- a/src/pages/AdminPatientVisitDetail.tsx
+++ b/src/pages/AdminPatientVisitDetail.tsx
@@ -117,9 +117,9 @@
       if (!v?.id) return;
       const { data: labRows } = await supabase
         .from("lab_results")
-        .select("test_name, value, unit, reference_min, reference_max, test_date")
+        .select("test_group, source_document, test_name, value, unit, reference_min, reference_max, test_date")
         .eq("visit_id", v.id)
-        .order("test_name");
+        .order("created_at", { ascending: true });
       const labs = labRows || [];
       let dynamics: any[] = [];
       if (v.patient_id && labs.length) {

--- a/src/pages/AdminPatientVisitPrint.tsx
+++ b/src/pages/AdminPatientVisitPrint.tsx
@@ -30,9 +30,9 @@
       if (data?.id) {
         const { data: labRows } = await supabase
           .from("lab_results")
-          .select("test_name, value, unit, reference_min, reference_max, test_date")
+          .select("test_group, source_document, test_name, value, unit, reference_min, reference_max, test_date")
           .eq("visit_id", data.id)
-          .order("test_name");
+          .order("created_at", { ascending: true });
         labs = labRows || [];
 
         // Динамика: сравниваем текущие показатели с последними предыдущими у пациента

--- a/src/components/visits/ProtocolPrintLayout.tsx
+++ b/src/components/visits/ProtocolPrintLayout.tsx
@@ -9,8 +9,11 @@
 import { calcDiary, fmtMin, isNight, type DiaryRow } from "@/lib/visits/voidingDiary";
 import { GIRL_LOCAL_FIELDS, GIRL_PELVIS_FIELDS } from "@/lib/visits/girlExam";
 import { abdominalPrintFields } from "@/lib/visits/abdominalUzi";
+import { groupRecognizedLabs } from "@/lib/visits/recognizedLabs";
 
 interface RecognizedLab {
+  test_group?: string | null;
+  source_document?: string | null;
   test_name: string;
   value: number | null;
   unit: string | null;
@@ -485,8 +488,10 @@
             <th style={{ textAlign: "left", padding: "2px 4px" }}>Дата</th>
           </tr>
         </thead>
-        <tbody>
-          {labs.map((r, i) => {
+        {groupRecognizedLabs(labs).map((group) => (
+        <tbody key={group.key}>
+          <tr><th colSpan={5} scope="rowgroup" className="py-1 text-left font-semibold">{group.title}</th></tr>
+          {group.rows.map((r, i) => {
             const out = r.value != null && (
               (r.reference_min != null && r.value < r.reference_min) ||
               (r.reference_max != null && r.value > r.reference_max)
@@ -502,6 +507,7 @@
             );
           })}
         </tbody>
+        ))}
       </table>
     </Section>
   );

--- a/src/test/medicalExtraction.test.ts
+++ b/src/test/medicalExtraction.test.ts
@@ -1,7 +1,27 @@
 import { describe, expect, it } from 'vitest';
-import { findLabMatch, normalizeExtraction } from '../../supabase/functions/parse-medical-pdf/normalizeExtraction';
+import { extractedLabGroup, findLabMatch, normalizeExtraction } from '../../supabase/functions/parse-medical-pdf/normalizeExtraction';
 
 describe('medical import page normalization', () => {
+  it('keeps each source study name instead of deriving it from an analyte', () => {
+    const names = ['Клинический анализ крови', 'Общий анализ мочи', 'Биохимия', 'Гормональный профиль', 'Аминокислоты', 'Анализ кала', 'Посевы'];
+    for (const name of names) expect(extractedLabGroup(name)).toBe(name);
+  });
+  it('does not invent a study type when recognition did not provide one', () => {
+    expect(extractedLabGroup(null)).toBe('Группа не указана');
+    expect(extractedLabGroup(undefined)).toBe('Группа не указана');
+    expect(extractedLabGroup('   ')).toBe('Группа не указана');
+  });
+  it('retains recognition groups and row order across documents', () => {
+    const result = normalizeExtraction({ documents: [
+      { document_date: '2026-11-01', lab_results: [{ analyte: 'Эритроциты', value: 4.5, test_group: 'Клинический анализ крови' }, { analyte: 'Гемоглобин', value: 135, test_group: 'Клинический анализ крови' }] },
+      { document_date: '2026-11-02', lab_results: [{ analyte: 'Белок', value: 0, test_group: 'Общий анализ мочи' }] },
+    ] });
+    expect(result.lab_results.map((r) => [r.analyte, r.test_group, r.value, r.document_date])).toEqual([
+      ['Эритроциты', 'Клинический анализ крови', 4.5, '2026-11-01'],
+      ['Гемоглобин', 'Клинический анализ крови', 135, '2026-11-01'],
+      ['Белок', 'Общий анализ мочи', 0, '2026-11-02'],
+    ]);
+  });
   it('does not overwrite total testosterone with free testosterone through fuzzy matching', () => {
     const catalog = [{ name: 'free', _norm: ['тестостеронсвободный'] }, { name: 'total', _norm: ['тестостерон'] }];
     expect(findLabMatch(catalog, 'тестостерон')?.name).toBe('total');

--- /dev/null
+++ b/src/test/recognizedLabGroups.test.ts
@@ -0,0 +1,34 @@
+import { describe, expect, it } from "vitest";
+import { groupRecognizedLabs } from "@/lib/visits/recognizedLabs";
+
+describe("recognized visit study grouping", () => {
+  it("keeps clinical studies separate in first-recognized order", () => {
+    const studies = ["Клинический анализ крови", "Общий анализ мочи", "Биохимия", "Гормональный профиль", "Аминокислоты", "Анализ кала", "Посевы", "Иммунологическое исследование"];
+    const rows = studies.map((test_group, i) => ({ test_group, value: i }));
+    expect(groupRecognizedLabs(rows).map((g) => g.title)).toEqual(studies);
+    expect(groupRecognizedLabs(rows).map((g) => g.rows[0].value)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
+  });
+  it("groups interleaved rows without alphabetizing indicators or changing values", () => {
+    const rows = [
+      { test_group: "Клинический анализ крови", test_name: "Эритроциты", value: 4.5 },
+      { test_group: "Биохимия", test_name: "Глюкоза", value: 5.1 },
+      { test_group: "Клинический анализ крови", test_name: "Гемоглобин", value: 135 },
+      { test_group: "Биохимия", test_name: "Альбумин", value: 42 },
+    ];
+    expect(groupRecognizedLabs(rows).map((g) => g.rows.map((r) => [r.test_name, r.value]))).toEqual([
+      [["Эритроциты", 4.5], ["Гемоглобин", 135]], [["Глюкоза", 5.1], ["Альбумин", 42]],
+    ]);
+    expect(rows.map((r) => r.value)).toEqual([4.5, 5.1, 135, 42]);
+  });
+  it("does not merge studies from different dates", () => {
+    const rows = [{ test_group: "Биохимия", test_date: "2026-11-01" }, { test_group: "Биохимия", test_date: "2026-11-02" }];
+    expect(groupRecognizedLabs(rows)).toHaveLength(2);
+  });
+  it("does not merge separate source documents of the same study type", () => {
+    const rows = [{ test_group: "Посевы", source_document: "urine.pdf" }, { test_group: "Посевы", source_document: "stool.pdf" }];
+    expect(groupRecognizedLabs(rows)).toHaveLength(2);
+  });
+  it("does not guess missing groups for old cached results", () => {
+    expect(groupRecognizedLabs([{ test_group: "Загружено" }, { test_group: null }]).map((g) => g.title)).toEqual(["Группа не указана"]);
+  });
+});

--- a/AGENTS.md
+++ b/AGENTS.md
@@ -1,4 +1,6 @@
 # Project rules
+
+- Group recognized visit labs through one shared helper for screen and print, preserving insertion order and separating study type, date and source document, so clinical studies do not become one alphabetical list.
 
 - Track Minsk VPS deployments through the public GitHub Actions `deploy-minsk.yml` workflow, not the retired Timeweb API; workflow completion reflects deployment, not independent uptime.
 - Enforce price-parsing pause at both existing function entrypoints and remove only their named schedules, so all callers are blocked without changing stored prices.

```
