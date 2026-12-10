# Вкладка «Протокол амбулаторной операции»

Рабочий сайт и база не изменены. Ниже — что появится после подтверждения.

## Что увидите

- При создании приёма — новая плитка **«Протокол амбулаторной операции»**.
- ФИО, дата рождения и возраст (на день операции) подставляются из карточки.
- Поля: диагноз до операции, диагноз после операции, показания, оценка противопоказаний (сразу «Противопоказаний нет»), аллергические реакции на анестетики (сразу «Не отмечены»), дата операции (сразу дата приёма), время начала и окончания, название операции, обезболивание, хирург (сразу Вы), ассистент, протокол операции, осложнения, гистология (Да / Нет).
- Рекомендации: «Смена повязки ежедневно» (отмечено сразу), обработка шва галочками (перекись водорода 3%, хлоргексидин 0,05% водный, бетадин, бриллиантовый зелёный 1% спиртовой, фукорцин), снятие швов на … сутки, нурофен 50 / 100 / 200 мг и «до … раз в сутки», дополнительные рекомендации. В печать идёт только отмеченное и заполненное.
- Печать — на общем бланке, заголовок «Протокол амбулаторной операции».
- Журнал операций: при сохранении протокола запись создаётся автоматически, при повторном сохранении обновляется та же запись (дублей нет). Нужны название операции и диагноз; без них протокол сохранится, а Вы увидите подсказку. Поля журнала «течение после операции» и заметки не затрагиваются.

## Изменение в базе

Одна правка: в списке разрешённых видов протокола приёма добавляется `ambulatory_surgery`. Существующие приёмы не меняются.

```sql
ALTER TABLE public.patient_visits DROP CONSTRAINT patient_visits_protocol_type_check;
ALTER TABLE public.patient_visits ADD CONSTRAINT patient_visits_protocol_type_check CHECK (protocol_type = ANY (ARRAY[
  'ultrashort','primary_short','dynamic','dynamic_with_uzi','repeat_with_labs','uzi_reproductive','uzi_urinary','uzi_bladder','postop_day3','postop_day7','postop_day10','repeat_with_uzi','online_consult','peptide_program','unknown','girl_urology','uzi_abdominal','physio_session','postop_dressing','ambulatory_surgery'
]::text[]));
```

## Что проверено в черновике

- 14 проверок правил (значения по умолчанию, текст рекомендаций, дата операции, запись для журнала) — прошли.
- Проверка типов — без ошибок.
- В браузере не проверялось: до правки базы приём такого вида создать нельзя. Проверю после подтверждения.

## Правки существующих файлов

```diff
--- src/lib/visits/protocolTypes.ts
+++ src/lib/visits/protocolTypes.ts
@@ -14,7 +14,8 @@
   | "girl_urology"
   | "uzi_abdominal"
   | "physio_session"
-  | "postop_dressing";
+  | "postop_dressing"
+  | "ambulatory_surgery";
 
 
 export interface ProtocolDef {
@@ -47,6 +48,7 @@
   uzi_abdominal: "Ультразвуковое исследование органов брюшной полости",
   physio_session: "Протокол физиолечения",
   postop_dressing: "Послеоперационная перевязка",
+  ambulatory_surgery: "Протокол амбулаторной операции",
   dynamic: "Динамический осмотр",
   unknown: "Осмотр",
 };
@@ -74,6 +76,7 @@
   uzi_abdominal: "УЗИ брюшной полости",
   physio_session: "Физиолечение",
   postop_dressing: "Перевязка",
+  ambulatory_surgery: "Амб. операция",
   dynamic: "Динамический",
   unknown: "Осмотр",
 };
@@ -96,6 +99,7 @@
   "peptide_program",
   "physio_session",
   "postop_dressing",
+  "ambulatory_surgery",
 ].map((key) => ({
   key: key as ProtocolType,
   title: PROTOCOL_LABELS[key],
--- src/lib/visits/protocolSchemas.ts
+++ src/lib/visits/protocolSchemas.ts
@@ -1,5 +1,6 @@
 import { GIRL_LOCAL_FIELDS, GIRL_PELVIS_FIELDS, defaultsOf } from "./girlExam";
 import { DEFAULT_POSTOP_DRESSING } from "./postopDressing";
+import { DEFAULT_AMBULATORY_SURGERY } from "./ambulatorySurgery";
 import { ProtocolType } from "./protocolTypes";
 import { DEFAULT_SOMATIC, SomaticStatusData } from "@/components/visits/sections/SomaticStatus";
 import { DEFAULT_LOCAL_STATUS, LocalStatusData } from "@/components/visits/sections/LocalStatusAndrology";
@@ -278,4 +279,5 @@
   },
   physio_session: { indications: "", procedures: [{}], sessions_total: 10, per_week: 2 },
   postop_dressing: DEFAULT_POSTOP_DRESSING,
+  ambulatory_surgery: DEFAULT_AMBULATORY_SURGERY,
 };
--- src/components/visits/ProtocolForm.tsx
+++ src/components/visits/ProtocolForm.tsx
@@ -14,6 +14,7 @@
 import { GirlUrologyForm } from "./forms/GirlUrologyForm";
 import { AbdominalUziForm } from "./forms/AbdominalUziForm";
 import { PostopDressingForm } from "./forms/PostopDressingForm";
+import { AmbulatorySurgeryForm } from "./forms/AmbulatorySurgeryForm";
 import { PhysioSessionForm } from "./forms/PhysioSessionForm";
 import { AbdominalUziSection } from "./sections/AbdominalUziSection";
 import { VoidingDiarySection } from "./sections/VoidingDiarySection";
@@ -70,6 +71,10 @@
     </div>;
   }
 
+  if (type === "ambulatory_surgery") {
+    return <AmbulatorySurgeryForm data={data || {}} onChange={patch} patientName={patientName} birthDate={birthDate} visitDate={visitDate} />;
+  }
+
   const renderForm = () => {
     switch (type) {
       case "ultrashort":
--- src/components/visits/ProtocolPrintLayout.tsx
+++ src/components/visits/ProtocolPrintLayout.tsx
@@ -1,5 +1,6 @@
 import { format } from "date-fns";
 import { DRESSING_LOCAL_FIELDS, DRESSING_ACTION_FIELDS, dressingActionText } from "@/lib/visits/postopDressing";
+import { ambOperationDate, ambRecommendationLines, ambTimeText } from "@/lib/visits/ambulatorySurgery";
 import { filledPhysioRows } from "@/lib/visits/physio";
 import { formatNextVisitDate } from "@/lib/visits/nextVisit";
 import { ru } from "date-fns/locale";
@@ -462,7 +463,7 @@
   "print_labs_table","print_labs_dynamics","include_consent","include_understanding","metabolic_map_checklist",
   "testis_asymmetry_percent","epididymis_asymmetry_percent","show_sexual_formula","show_sexual_constitution",
   "procedures","sessions_total","per_week",
-  "next_visit_none","dressing_number","dressing_local","dressing_actions",
+  "next_visit_none","dressing_number","dressing_local","dressing_actions","amb",
 ]);
 
 function pushUnknownScalars(rows: React.ReactNode[], d: any) {
@@ -745,6 +746,29 @@
     rows.push(<Field key="dr" label="Рекомендовано" value={dressingActionText(d.dressing_actions || {}, "recommendations")} />);
   }
 
+  if (t === "ambulatory_surgery") {
+    const amb = d.amb || {};
+    const opDate = ambOperationDate(d, visit.visit_date);
+    rows.push(<Field key="ab" label="Диагноз до операции" value={amb.diagnosis_before} />);
+    rows.push(<Field key="aa" label="Диагноз после операции" value={amb.diagnosis_after} />);
+    rows.push(<Field key="ai" label="Показания к операции" value={amb.indications} />);
+    rows.push(<Field key="ac" label="Оценка противопоказаний" value={amb.contraindications} />);
+    rows.push(<Field key="al" label="Аллергические реакции на анестетики в прошлом" value={amb.anesthetic_allergy} />);
+    rows.push(<Section key="ao" title="Операция">
+      <Field label="Дата операции" value={opDate ? format(new Date(opDate), "dd.MM.yyyy") : ""} />
+      <Field label="Время операции" value={ambTimeText(amb)} />
+      <Field label="Название операции" value={d.operation_name} />
+      <Field label="Обезболивание" value={amb.anesthesia} />
+      <Field label="Хирург" value={amb.surgeon} />
+      <Field label="Ассистент" value={amb.assistant} />
+      <Field label="Протокол операции" value={amb.operation_protocol} />
+      <Field label="Осложнения" value={amb.complications} />
+      <Field label="Материал направлен на гистологическое исследование" value={amb.histology} />
+    </Section>);
+    const recs = ambRecommendationLines(amb);
+    if (recs.length) rows.push(<Section key="ar" title="Рекомендации"><Field label="Рекомендации" value={recs.join("\n")} /></Section>);
+  }
+
   if (t === "physio_session") {
     rows.push(<Field key="pi" label="Показания к проведению процедур" value={d.indications} />);
     filledPhysioRows(d.procedures).forEach((r: any, i: number) => {
@@ -1324,7 +1348,7 @@
 
         {/* TITLE */}
         <div className="ppl-title">
-          <div className="sub">Протокол медицинского осмотра</div>
+          {visit.protocol_type !== "ambulatory_surgery" && <div className="sub">Протокол медицинского осмотра</div>}
           <div className="main">{(() => {
             const base = def?.title || visit.protocol_type;
             if (visit.protocol_type === "postop_day7" || visit.protocol_type === "postop_day3") {
--- src/pages/AdminPatientVisitDetail.tsx
+++ src/pages/AdminPatientVisitDetail.tsx
@@ -22,6 +22,7 @@
 import { PROTOCOL_TYPE_MAP, ProtocolType } from "@/lib/visits/protocolTypes";
 import { DEFAULT_PROTOCOL_DATA } from "@/lib/visits/protocolSchemas";
 import { ProtocolForm } from "@/components/visits/ProtocolForm";
+import { syncAmbulatorySurgeryJournal } from "@/lib/visits/ambulatorySurgeryJournal";
 import { IcdAutocomplete } from "@/components/visits/IcdAutocomplete";
 import { useAutoSave } from "@/hooks/useAutoSave";
 import { normalizeImportedProtocolData, NORMALIZATION_VERSION } from "@/lib/visits/normalizeProtocolData";
@@ -270,12 +271,37 @@
       () => setSaveElapsed(Math.round((performance.now() - startedAt) / 1000)),
       500,
     );
+    // Амбулаторная операция: заносим её в журнал операций до записи протокола,
+    // чтобы номер строки журнала сохранился вместе с протоколом и не было дублей.
+    let protocolData = visit.protocol_data;
+    let journalNote: { title: string; description: string } | null = null;
+    if (visit.protocol_type === "ambulatory_surgery" && isProtocolRecord(visit.protocol_data)) {
+      const pd = visit.protocol_data as Record<string, any>;
+      const sync = await syncAmbulatorySurgeryJournal({
+        patientName: visit.patient?.full_name, birthDate: visit.patient?.birth_date,
+        visitDate: visit.visit_date, visitDiagnosis: visit.diagnosis, data: pd,
+      });
+      if (sync.status === "saved") {
+        if (pd.amb?.journal_entry_id !== sync.id) {
+          protocolData = { ...pd, amb: { ...(pd.amb || {}), journal_entry_id: sync.id } } as Json;
+          setVisit((v) => {
+            if (!v || !isProtocolRecord(v.protocol_data)) return v;
+            const cur = v.protocol_data as Record<string, any>;
+            return { ...v, protocol_data: { ...cur, amb: { ...(cur.amb || {}), journal_entry_id: sync.id } } as Json };
+          });
+        }
+      } else if (sync.status === "incomplete") {
+        journalNote = { title: "В журнал операций не занесено", description: "Укажите название операции и диагноз, затем сохраните ещё раз." };
+      } else {
+        journalNote = { title: "Журнал операций не обновлён", description: `${sync.message}. Протокол сохраняется отдельно; нажмите «Сохранить» ещё раз.` };
+      }
+    }
     const payload = {
       visit_date: visit.visit_date,
       diagnosis: visit.diagnosis,
       icd_code: visit.icd_code,
       next_visit_date: visit.next_visit_date,
-      protocol_data: visit.protocol_data,
+      protocol_data: protocolData,
     };
 
     // Жёсткий предел на попытку: висящий запрос лучше оборвать и повторить,
@@ -343,12 +369,13 @@
       });
     } else {
       clearDraft();
-      setBaseline(serializeVisit(visit));
+      setBaseline(serializeVisit({ ...visit, protocol_data: protocolData }));
       // Запоминаем все формулировки назначений в библиотеку (не блокирует сохранение).
       if (isProtocolRecord(visit.protocol_data)) {
         void rememberAssignments((visit.protocol_data as any).assignments);
       }
       toast({ title: "Сохранено", description: `${(tookMs / 1000).toFixed(1)} с` });
+      if (journalNote) toast({ ...journalNote, variant: "destructive" });
     }
     // Правки, сделанные во время сохранения, сохраняем следующим запросом —
     // уже после завершения текущего, с актуальным состоянием формы.
```

## Новые файлы

### src/lib/visits/ambulatorySurgery.ts
```ts
/** Протокол амбулаторной операции: поля, рекомендации и запись для журнала операций. */

export const AMB_ANTISEPTICS = [
  "раствором перекиси водорода 3%",
  "водным раствором хлоргексидина 0,05%",
  "бетадином",
  "спиртовым раствором бриллиантового зеленого 1%",
  "фукорцином",
] as const;

export const AMB_NUROFEN_DOSES = [50, 100, 200] as const;

export const AMB_DEFAULT_SURGEON = "Профессор, д.м.н. Тарусин Дмитрий Игоревич";

export interface AmbulatorySurgeryData {
  diagnosis_before?: string;
  diagnosis_after?: string;
  indications?: string;
  contraindications?: string;
  anesthetic_allergy?: string;
  time_start?: string;
  time_end?: string;
  anesthesia?: string;
  surgeon?: string;
  assistant?: string;
  operation_protocol?: string;
  complications?: string;
  histology?: "" | "Да" | "Нет";
  rec_daily_dressing?: boolean;
  rec_antiseptics?: string[];
  suture_removal_day?: number | null;
  nurofen_dose?: number | null;
  nurofen_times?: number | null;
  rec_extra?: string;
  journal_entry_id?: string | null;
}

/** Название и дата операции лежат на верхнем уровне протокола: их читают перевязки и осмотры после операции. */
export const DEFAULT_AMBULATORY_SURGERY = {
  operation_name: "",
  operation_date: "",
  amb: {
    diagnosis_before: "",
    diagnosis_after: "",
    indications: "",
    contraindications: "Противопоказаний нет",
    anesthetic_allergy: "Не отмечены",
    time_start: "",
    time_end: "",
    anesthesia: "",
    surgeon: AMB_DEFAULT_SURGEON,
    assistant: "",
    operation_protocol: "",
    complications: "",
    histology: "",
    rec_daily_dressing: true,
    rec_antiseptics: [],
    suture_removal_day: null,
    nurofen_dose: null,
    nurofen_times: null,
    rec_extra: "",
    journal_entry_id: null,
  } as AmbulatorySurgeryData,
};

export function parsePositiveInt(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Дата операции; пока не указана — дата приёма. */
export function ambOperationDate(data: Record<string, unknown> | null | undefined, visitDate?: string | null): string {
  return text(data?.operation_date) || (visitDate || "").slice(0, 10);
}

/** Время операции одной строкой для печати. */
export function ambTimeText(amb: AmbulatorySurgeryData): string {
  const start = text(amb.time_start);
  const end = text(amb.time_end);
  if (start && end) return `${start} – ${end}`;
  if (start) return `начало ${start}`;
  if (end) return `окончание ${end}`;
  return "";
}

/** Рекомендации: в печать попадает только отмеченное и заполненное. */
export function ambRecommendationLines(amb: AmbulatorySurgeryData): string[] {
  const lines: string[] = [];
  if (amb.rec_daily_dressing) lines.push("Смена повязки ежедневно.");
  const antiseptics = AMB_ANTISEPTICS.filter((a) => (amb.rec_antiseptics || []).includes(a));
  if (antiseptics.length) lines.push(`Обработка шва (раны) ${antiseptics.join(", ")}.`);
  if (amb.suture_removal_day) lines.push(`Снятие швов на ${amb.suture_removal_day} сутки.`);
  if (amb.nurofen_dose) {
    const times = amb.nurofen_times ? ` до ${amb.nurofen_times} раз в сутки` : "";
    lines.push(`При болях — нурофен ${amb.nurofen_dose} мг${times}.`);
  }
  const extra = text(amb.rec_extra);
  if (extra) lines.push(extra);
  return lines;
}

export interface AmbJournalPayload {
  operation_date: string;
  patient_name: string;
  patient_birth_date: string;
  diagnosis: string;
  operation_name: string;
  protocol_notes: string | null;
  surgeon_name: string;
  assistant_name: string | null;
  complications: string | null;
}

/**
 * Запись для журнала операций. Возвращает null, пока нет обязательного для журнала:
 * ФИО, даты рождения, названия операции и диагноза.
 */
export function buildAmbJournalPayload(input: {
  patientName?: string | null;
  birthDate?: string | null;
  visitDate?: string | null;
  visitDiagnosis?: string | null;
  data: Record<string, unknown> | null | undefined;
}): AmbJournalPayload | null {
  const data = input.data || {};
  const amb = ((data.amb as AmbulatorySurgeryData) || {}) as AmbulatorySurgeryData;
  const patient_name = text(input.patientName);
  const patient_birth_date = text(input.birthDate);
  const operation_name = text(data.operation_name);
  const diagnosis = text(amb.diagnosis_after) || text(amb.diagnosis_before) || text(input.visitDiagnosis);
  const operation_date = ambOperationDate(data, input.visitDate);
  if (!patient_name || !patient_birth_date || !operation_name || !diagnosis || !operation_date) return null;
  return {
    operation_date,
    patient_name,
    patient_birth_date,
    diagnosis,
    operation_name,
    protocol_notes: text(amb.operation_protocol) || null,
    surgeon_name: text(amb.surgeon) || AMB_DEFAULT_SURGEON,
    assistant_name: text(amb.assistant) || null,
    complications: text(amb.complications) || null,
  };
}
```

### src/lib/visits/ambulatorySurgeryJournal.ts
```ts
import { supabase } from "@/integrations/supabase/client";
import { buildAmbJournalPayload, type AmbulatorySurgeryData } from "./ambulatorySurgery";

export type AmbJournalSync =
  | { status: "saved"; id: string }
  | { status: "incomplete" }
  | { status: "error"; message: string };

/**
 * Заносит операцию из протокола в журнал операций: первая запись создаётся,
 * дальше обновляется та же строка (её id хранится в протоколе), чтобы повторное
 * сохранение не плодило дубли. Никогда не бросает исключение.
 */
export async function syncAmbulatorySurgeryJournal(input: {
  patientName?: string | null;
  birthDate?: string | null;
  visitDate?: string | null;
  visitDiagnosis?: string | null;
  data: Record<string, unknown> | null | undefined;
}): Promise<AmbJournalSync> {
  try {
    const payload = buildAmbJournalPayload(input);
    if (!payload) return { status: "incomplete" };
    const amb = ((input.data?.amb as AmbulatorySurgeryData) || {}) as AmbulatorySurgeryData;
    if (amb.journal_entry_id) {
      const { data, error } = await supabase.from("operations_journal")
        .update(payload).eq("id", amb.journal_entry_id).select("id");
      if (error) return { status: "error", message: error.message };
      if (data && data.length > 0) return { status: "saved", id: data[0].id };
      // Строку удалили из журнала — создаём заново.
    }
    const { data, error } = await supabase.from("operations_journal").insert(payload).select("id").single();
    if (error || !data) return { status: "error", message: error?.message || "Журнал не подтвердил запись" };
    return { status: "saved", id: data.id };
  } catch (caught) {
    return { status: "error", message: caught instanceof Error ? caught.message : "Сетевая ошибка" };
  }
}
```

### src/components/visits/forms/AmbulatorySurgeryForm.tsx
```ts
import { format } from "date-fns";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { calcAgeText } from "@/lib/surgery/referral";
import {
  AMB_ANTISEPTICS, AMB_NUROFEN_DOSES, ambOperationDate, parsePositiveInt, type AmbulatorySurgeryData,
} from "@/lib/visits/ambulatorySurgery";

export function AmbulatorySurgeryForm({ data, onChange, patientName, birthDate, visitDate }: {
  data: Record<string, any>;
  onChange: (patch: Record<string, any>) => void;
  patientName?: string | null;
  birthDate?: string | null;
  visitDate?: string | null;
}) {
  const amb: AmbulatorySurgeryData = data.amb || {};
  const set = (patch: Partial<AmbulatorySurgeryData>) => onChange({ amb: { ...amb, ...patch } });
  const operationDate = ambOperationDate(data, visitDate);
  const antiseptics = amb.rec_antiseptics || [];

  const area = (id: keyof AmbulatorySurgeryData, label: string, rows = 2) => (
    <div className="space-y-1">
      <Label htmlFor={`amb-${id}`}>{label}</Label>
      <Textarea id={`amb-${id}`} rows={rows} value={(amb[id] as string) || ""} onChange={(e) => set({ [id]: e.target.value })} />
    </div>
  );
  const line = (id: keyof AmbulatorySurgeryData, label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`amb-${id}`}>{label}</Label>
      <Input id={`amb-${id}`} value={(amb[id] as string) || ""} onChange={(e) => set({ [id]: e.target.value })} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-2 rounded-md border bg-muted/40 p-3 text-sm md:grid-cols-3">
        <div><span className="text-muted-foreground">ФИО:</span> {patientName || "—"}</div>
        <div><span className="text-muted-foreground">Дата рождения:</span> {birthDate ? format(new Date(birthDate), "dd.MM.yyyy") : "—"}</div>
        <div><span className="text-muted-foreground">Возраст:</span> {calcAgeText(birthDate, operationDate || visitDate) || "—"}</div>
      </div>

      {area("diagnosis_before", "Диагноз до операции")}
      {area("diagnosis_after", "Диагноз после операции")}
      {area("indications", "Показания к операции")}
      <div className="grid gap-4 md:grid-cols-2">
        {line("contraindications", "Оценка противопоказаний")}
        {line("anesthetic_allergy", "Аллергические реакции на анестетики в прошлом")}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="amb-date">Дата операции</Label>
          <Input id="amb-date" type="date" value={operationDate} onChange={(e) => onChange({ operation_date: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="amb-start">Время начала</Label>
          <Input id="amb-start" type="time" value={amb.time_start || ""} onChange={(e) => set({ time_start: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="amb-end">Время окончания</Label>
          <Input id="amb-end" type="time" value={amb.time_end || ""} onChange={(e) => set({ time_end: e.target.value })} />
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="amb-operation">Название операции</Label>
        <Input id="amb-operation" value={data.operation_name || ""} onChange={(e) => onChange({ operation_name: e.target.value })} />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {line("anesthesia", "Обезболивание")}
        {line("surgeon", "Хирург")}
        {line("assistant", "Ассистент")}
      </div>
      {area("operation_protocol", "Протокол операции", 8)}
      {area("complications", "Осложнения")}

      <div className="space-y-1 md:w-1/2">
        <Label htmlFor="amb-histology">Материал направлен на гистологическое исследование</Label>
        <Select value={amb.histology || "empty"} onValueChange={(v) => set({ histology: v === "empty" ? "" : (v as "Да" | "Нет") })}>
          <SelectTrigger id="amb-histology"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="empty">— не выбрано —</SelectItem>
            <SelectItem value="Да">Да</SelectItem>
            <SelectItem value="Нет">Нет</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <h3 className="font-semibold">Рекомендации</h3>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={amb.rec_daily_dressing === true} onCheckedChange={(v) => set({ rec_daily_dressing: v === true })} />
        Смена повязки ежедневно
      </label>
      <div className="space-y-2">
        <div className="text-sm">Обработка шва (раны):</div>
        <div className="grid gap-2 md:grid-cols-2">
          {AMB_ANTISEPTICS.map((name) => (
            <label key={name} className="flex items-center gap-2 text-sm">
              <Checkbox checked={antiseptics.includes(name)}
                onCheckedChange={(v) => set({ rec_antiseptics: v === true ? [...antiseptics, name] : antiseptics.filter((a) => a !== name) })} />
              {name}
            </label>
          ))}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="amb-sutures">Снятие швов на … сутки</Label>
          <Input id="amb-sutures" type="number" min={1} step={1} value={amb.suture_removal_day ?? ""}
            onChange={(e) => set({ suture_removal_day: parsePositiveInt(e.target.value) })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="amb-nurofen">При болях — нурофен, мг</Label>
          <Select value={amb.nurofen_dose ? String(amb.nurofen_dose) : "empty"}
            onValueChange={(v) => set({ nurofen_dose: v === "empty" ? null : Number(v) })}>
            <SelectTrigger id="amb-nurofen"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="empty">— не назначен —</SelectItem>
              {AMB_NUROFEN_DOSES.map((dose) => <SelectItem key={dose} value={String(dose)}>{dose} мг</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="amb-nurofen-times">До … раз в сутки</Label>
          <Input id="amb-nurofen-times" type="number" min={1} step={1} value={amb.nurofen_times ?? ""}
            onChange={(e) => set({ nurofen_times: parsePositiveInt(e.target.value) })} />
        </div>
      </div>
      {area("rec_extra", "Дополнительные рекомендации")}
    </div>
  );
}
```

### src/lib/visits/ambulatorySurgery.test.ts
```ts
import { describe, expect, it } from "vitest";
import {
  DEFAULT_AMBULATORY_SURGERY, ambOperationDate, ambRecommendationLines, ambTimeText, buildAmbJournalPayload, parsePositiveInt,
} from "./ambulatorySurgery";

describe("Амбулаторная операция", () => {
  it("по умолчанию: противопоказаний нет, аллергия на анестетики не отмечена", () => {
    expect(DEFAULT_AMBULATORY_SURGERY.amb.contraindications).toBe("Противопоказаний нет");
    expect(DEFAULT_AMBULATORY_SURGERY.amb.anesthetic_allergy).toBe("Не отмечены");
  });
  it("по умолчанию рекомендована только ежедневная смена повязки", () => {
    expect(ambRecommendationLines(DEFAULT_AMBULATORY_SURGERY.amb)).toEqual(["Смена повязки ежедневно."]);
  });
  it("в рекомендации идут только отмеченные растворы, срок швов и нурофен с кратностью", () => {
    expect(ambRecommendationLines({
      rec_daily_dressing: true,
      rec_antiseptics: ["фукорцином", "раствором перекиси водорода 3%"],
      suture_removal_day: 7, nurofen_dose: 100, nurofen_times: 3, rec_extra: " Покой 3 дня. ",
    })).toEqual([
      "Смена повязки ежедневно.",
      "Обработка шва (раны) раствором перекиси водорода 3%, фукорцином.",
      "Снятие швов на 7 сутки.",
      "При болях — нурофен 100 мг до 3 раз в сутки.",
      "Покой 3 дня.",
    ]);
  });
  it("нурофен без кратности печатается одной дозой", () => {
    expect(ambRecommendationLines({ nurofen_dose: 200 })).toEqual(["При болях — нурофен 200 мг."]);
  });
  it("дата операции — указанная, иначе дата приёма", () => {
    expect(ambOperationDate({ operation_date: "2026-12-09" }, "2026-12-10T09:00:00Z")).toBe("2026-12-09");
    expect(ambOperationDate({ operation_date: "" }, "2026-12-10T09:00:00Z")).toBe("2026-12-10");
  });
  it("время операции печатается интервалом", () => {
    expect(ambTimeText({ time_start: "10:00", time_end: "10:40" })).toBe("10:00 – 10:40");
    expect(ambTimeText({})).toBe("");
  });
  it.each(["", "0", "-1", "1.5", "abc"])("не принимает недопустимое число %s", (value) => {
    expect(parsePositiveInt(value)).toBeNull();
  });

  const base = { patientName: "Иванов Иван", birthDate: "2015-03-01", visitDate: "2026-12-10" };
  it("в журнал не заносится без названия операции или диагноза", () => {
    expect(buildAmbJournalPayload({ ...base, data: { operation_name: "", amb: { diagnosis_after: "Фимоз" } } })).toBeNull();
    expect(buildAmbJournalPayload({ ...base, data: { operation_name: "Циркумцизия", amb: {} } })).toBeNull();
  });
  it("в журнал идёт диагноз после операции, протокол, хирург, ассистент и осложнения", () => {
    expect(buildAmbJournalPayload({
      ...base,
      data: { operation_name: "Циркумцизия", operation_date: "2026-12-09",
        amb: { diagnosis_before: "Фимоз?", diagnosis_after: "Рубцовый фимоз", operation_protocol: "Ход операции", assistant: "Петров", complications: "" } },
    })).toEqual({
      operation_date: "2026-12-09", patient_name: "Иванов Иван", patient_birth_date: "2015-03-01",
      diagnosis: "Рубцовый фимоз", operation_name: "Циркумцизия", protocol_notes: "Ход операции",
      surgeon_name: "Профессор, д.м.н. Тарусин Дмитрий Игоревич", assistant_name: "Петров", complications: null,
    });
  });
  it("без диагноза после операции в журнал идёт диагноз до операции", () => {
    expect(buildAmbJournalPayload({ ...base, data: { operation_name: "Циркумцизия", amb: { diagnosis_before: "Фимоз" } } })?.diagnosis).toBe("Фимоз");
  });
});
```
