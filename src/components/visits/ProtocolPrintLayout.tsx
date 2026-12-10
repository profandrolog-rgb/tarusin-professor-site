import { format } from "date-fns";
import { DRESSING_LOCAL_FIELDS, DRESSING_ACTION_FIELDS, dressingActionText } from "@/lib/visits/postopDressing";
import { ambOperationDate, ambRecommendationLines, ambTimeText } from "@/lib/visits/ambulatorySurgery";
import { filledPhysioRows } from "@/lib/visits/physio";
import { formatNextVisitDate } from "@/lib/visits/nextVisit";
import { ru } from "date-fns/locale";
import { PROTOCOL_TYPE_MAP, ProtocolType } from "@/lib/visits/protocolTypes";
import { formatSexualConstitution } from "./sections/SexualConstitution";
import { RichText, hasAnyValue, isTemplateStub } from "@/lib/visits/richText";
import { calcDiary, fmtMin, isNight, type DiaryRow } from "@/lib/visits/voidingDiary";
import { GIRL_LOCAL_FIELDS, GIRL_PELVIS_FIELDS } from "@/lib/visits/girlExam";
import { abdominalPrintFields } from "@/lib/visits/abdominalUzi";
import { buildLabTables, formatLabDate, isLabValueOut, labTableHeading } from "@/lib/visits/recognizedLabs";

interface RecognizedLab {
  test_name: string;
  value: number | null;
  unit: string | null;
  reference_min: number | null;
  reference_max: number | null;
  test_date: string | null;
  test_group?: string | null;
  source_document?: string | null;
}

export interface LabDynamicsRow {
  test_name: string;
  unit: string | null;
  prev_value: number | null;
  prev_date: string | null;
  curr_value: number | null;
  curr_date: string | null;
  reference_min: number | null;
  reference_max: number | null;
}

interface VisitForPrint {
  visit_date: string;
  protocol_type: ProtocolType;
  protocol_data: any;
  diagnosis: string | null;
  icd_code: string | null;
  next_visit_date: string | null;
  patient: { full_name: string; birth_date: string; history_number: string | null } | null;
  recognizedLabs?: RecognizedLab[];
  /** Другие результаты пациента — для сравнения по датам внутри тех же исследований. */
  previousLabs?: RecognizedLab[];
  labsDynamics?: LabDynamicsRow[];
}

import { calcAgeText } from "@/lib/surgery/referral";
function calcAge(birth: string, ref: Date) {
  const b = new Date(birth);
  let age = ref.getFullYear() - b.getFullYear();
  const m = ref.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && ref.getDate() < b.getDate())) age--;
  return age;
}

function Field({ label, value }: { label: string; value?: string | number | null | boolean }) {
  if (value === undefined || value === null || value === "" || value === false) return null;
  const display = typeof value === "boolean" ? "Да" : String(value);
  // Длинный текст (анамнез и т.п.) разрешаем разрывать между страницами
  return (
    <tr className={display.length > 400 ? "ppl-long" : undefined}>
      <td className="ppl-label">{label}</td>
      <td className="ppl-value"><RichText text={display} /></td>
    </tr>
  );
}

function SideField({
  label,
  right,
  left,
}: {
  label: string;
  right?: string | number | null;
  left?: string | number | null;
}) {
  if (!right && !left) return null;
  return (
    <tr>
      <td className="ppl-label">{label}</td>
      <td className="ppl-value">
        <table className="ppl-side">
          <tbody>
            <tr>
              <td className="ppl-side-cell"><strong>Справа:</strong> {right || "—"}</td>
              <td className="ppl-side-cell"><strong>Слева:</strong> {left || "—"}</td>
            </tr>
          </tbody>
        </table>
      </td>
    </tr>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <tr>
        <td colSpan={2} className="ppl-section">{title}</td>
      </tr>
      {children}
    </>
  );
}

const UZI_LABELS: Record<string, string> = {
  device: "Аппарат", indications: "Показания", conclusion: "Заключение УЗИ",
  vessels: "Сосуды", doppler: "ЦДК", free_fluid: "Свободная жидкость",
  ureters: "Мочеточники", residual_urine: "Остаточная моча",
  bladder_volume: "Объём мочевого пузыря, мл",
  bladder_walls: "Стенки мочевого пузыря", bladder_contents: "Содержимое мочевого пузыря",
  right_testis_size: "Правое яичко (размеры)", left_testis_size: "Левое яичко (размеры)",
  right_testis_volume: "Правое яичко, V мл", left_testis_volume: "Левое яичко, V мл",
  right_testis_structure: "Правое яичко (структура)", left_testis_structure: "Левое яичко (структура)",
  right_epididymis: "Правый придаток", left_epididymis: "Левый придаток",
  right_epididymis_volume: "Правый придаток, V см³", left_epididymis_volume: "Левый придаток, V см³",
  right_kidney_size: "Правая почка (размеры)", left_kidney_size: "Левая почка (размеры)",
  right_kidney_parenchyma: "Правая почка (паренхима)", left_kidney_parenchyma: "Левая почка (паренхима)",
  right_kidney_pelvis: "Правая почка (лоханка)", left_kidney_pelvis: "Левая почка (лоханка)",
  right_kidney_structure: "Правая почка (структура)", left_kidney_structure: "Левая почка (структура)",
  testes: "Яички", epididymis: "Придатки", kidneys: "Почки",
  bladder: "Мочевой пузырь", prostate: "Предстательная железа", scrotum: "Мошонка",
  size: "Размеры", volume: "Объём, мл", structure: "Структура",
  parenchyma: "Паренхима", pelvis: "Лоханка",
  penis_exam: "Исследование полового члена",
  right_cavernous_diameter: "Ø правого кавернозного тела, мм",
  left_cavernous_diameter: "Ø левого кавернозного тела, мм",
  spongious_diameter: "Ø спонгиозного тела, мм",
  tunica: "Белочная оболочка и фасции",
  dorsal_bundle: "Дорзальный пучок",
  dorsal_artery_vmax: "Дорзальная артерия, Vmax (см/с)",
  cavernous_arteries: "Кавернозные артерии",
  right_cavernous_artery: "Правая кавернозная артерия",
  left_cavernous_artery: "Левая кавернозная артерия",
  urethra: "Уретра",
  position: "Положение", syntopy: "Синтопия с органами таза",
  pelvic_effusion: "Выпот в углублениях таза",
  prostate_volume: "Объём предстательной железы, см³",
  middle_lobe_volume: "Средняя доля, объём, см³",
  infravesical_obstruction: "Косвенные признаки инфравезикальной обструкции",
  urethra_internal_opening: "Внутреннее отверстие уретры",
  elastography_right: "Эластография (правая доля)",
  elastography_left: "Эластография (левая доля)",
  micturition_urge: "Позыв на микцию, баллов",
  residual_urine_volume: "Остаточная моча, мл",
  residual_urine_percent: "Остаточная моча, %",
  testis_asymmetry_percent: "Асимметрия яичек, %",
  epididymis_asymmetry_percent: "Асимметрия придатков, %",
  paraprostatic_veins: "Парапростатические вены",
  diameter: "Диаметр, мм", reflux: "Рефлюкс",
  // Аорто-мезентериальный конфликт
  aorto_mesenteric: "Зона аорто-мезентериального конфликта",
  aorta_structure: "Структура и ход аорты",
  sma_origin: "Отхождение верхней брыжеечной артерии",
  left_renal_vein_position: "Положение левой почечной вены",
  retroaortic_component: "Ретроаортальный компонент левой почечной вены",
  diameter_premesenteric: "Премезентериальный диаметр ЛПВ, мм",
  diameter_intramesenteric: "Интрамезентериальный диаметр ЛПВ, мм",
  diameter_postmesenteric: "Постмезентериальный диаметр ЛПВ, мм",
  ratio_pre_intra: "Соотношение премезентериальный : интрамезентериальный",
  stenosis_flow_velocity: "Скорость потока в зоне сужения, см/с",
  // Илиакальный конфликт (Мей–Тернера)
  iliac_may_thurner: "Зона илиакального конфликта (Мей–Тернера)",
  may_thurner_anatomy: "Анатомия зоны Мей–Тернера",
  left_common_iliac_diameter: "Диаметр левой общей подвздошной вены, мм",
  flow_videographically: "Видеографически",
  compression_flow_velocity: "Скорость потока в зоне компрессии, см/с",
};
const humanize = (k: string) => UZI_LABELS[k] || k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const isPlainObject = (v: any): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);
const hasRightLeft = (v: any) => isPlainObject(v) && ("right" in v || "left" in v);
const renderScalar = (v: any): string => {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "boolean") return v ? "Да" : "Нет";
  return String(v);
};

const ARTERIAL_LABELS: Record<string, string> = {
  vmax: "Vmax (см/с)", vmin: "Vmin (см/с)", vmed: "Vmed/T (см/с)",
  ri: "RI", pi: "PI", acc: "Acc (см/с²)",
};
const VENOUS_LABELS: Record<string, string> = {
  v_dir: "V dir (см/с)", v_red: "V red (см/с)", v_rev: "V rev / Вальсальва (см/с)",
  t_ref: "T ref (сек)", acc_ref: "Acc ref (см/с²)", diameter: "Диаметр вен (мм)",
};

function pushSideFlow(
  rows: React.ReactNode[],
  data: any,
  keyPrefix: string,
  title: string,
  labels: Record<string, string>,
) {
  if (!isPlainObject(data)) return;
  const r = data.right || {};
  const l = data.left || {};
  const params = Object.keys(labels).filter((k) => r[k] || l[k]);
  if (params.length === 0) return;
  rows.push(
    <tr key={`${keyPrefix}-h`}>
      <td colSpan={2} className="ppl-subsection">{title}</td>
    </tr>
  );
  params.forEach((k) => {
    rows.push(
      <SideField key={`${keyPrefix}-${k}`} label={labels[k]} right={r[k]} left={l[k]} />
    );
  });
}

function pushArterialFlow(rows: React.ReactNode[], af: any, keyPrefix: string) {
  pushSideFlow(rows, af, keyPrefix, "Артериальный кровоток", ARTERIAL_LABELS);
}

// Поддерживает и новую (right/left), и старую (плоскую) схему венозного кровотока
function pushVenousFlow(rows: React.ReactNode[], vf: any, keyPrefix: string) {
  if (!isPlainObject(vf)) return;
  if (hasRightLeft(vf)) {
    pushSideFlow(rows, vf, keyPrefix, "Венозный кровоток", VENOUS_LABELS);
    return;
  }
  // legacy plain shape
  const params = Object.keys(VENOUS_LABELS).filter((k) => k !== "diameter" && vf[k]);
  const hasDiam = vf.diameter_right || vf.diameter_left;
  if (params.length === 0 && !hasDiam) return;
  rows.push(
    <tr key={`${keyPrefix}-h`}>
      <td colSpan={2} className="ppl-subsection">Венозный кровоток</td>
    </tr>
  );
  params.forEach((k) => {
    rows.push(<Field key={`${keyPrefix}-${k}`} label={VENOUS_LABELS[k]} value={vf[k]} />);
  });
  if (hasDiam) {
    rows.push(
      <SideField key={`${keyPrefix}-diam`} label="Диаметр вен (мм)" right={vf.diameter_right} left={vf.diameter_left} />
    );
  }
}

function pushPenisExam(rows: React.ReactNode[], pe: any, keyPrefix: string) {
  if (!isPlainObject(pe)) return;
  const order: (keyof import("./sections/UziReproductive").PenisExamData)[] = [
    "structure",
    "right_cavernous_diameter",
    "left_cavernous_diameter",
    "spongious_diameter",
    "tunica",
    "dorsal_bundle",
    "dorsal_artery_vmax",
    "cavernous_arteries",
    "right_cavernous_artery",
    "left_cavernous_artery",
    "urethra",
    "conclusion",
  ];
  const visible = order.filter((k) => pe[k] !== undefined && pe[k] !== null && pe[k] !== "");
  if (visible.length === 0) return;
  rows.push(
    <tr key={`${keyPrefix}-h`}>
      <td colSpan={2} className="ppl-subsection">Исследование полового члена</td>
    </tr>
  );
  visible.forEach((k) => {
    rows.push(<Field key={`${keyPrefix}-${k}`} label={humanize(k as string)} value={renderScalar(pe[k])} />);
  });
}

// Желаемый порядок секций при выводе УЗИ репродуктивной системы
const UZI_FIELD_ORDER = [
  "device",
  "indications",
  "right_testis_size", "right_testis_volume", "right_testis_structure",
  "left_testis_size", "left_testis_volume", "left_testis_structure",
  "right_epididymis", "right_epididymis_volume",
  "left_epididymis", "left_epididymis_volume",
  "testis_asymmetry_percent", "epididymis_asymmetry_percent",
  "arterial_flow",
  "venous_flow",
  "prostate",
  "perineum",
  "penis_exam",
  "aorto_mesenteric",
  "iliac_may_thurner",
  "vessels",
  "doppler",
  "free_fluid",
  "conclusion",
];

// Поля-флаги в данных УЗИ, которые управляют видимостью разделов и не должны печататься
const UZI_HIDDEN_KEYS = new Set(["show_penis_exam", "show_prostate", "enabled"]);

function orderedEntries(obj: Record<string, any>): [string, any][] {
  const keys = Object.keys(obj);
  const idx = (k: string) => {
    const i = UZI_FIELD_ORDER.indexOf(k);
    return i === -1 ? UZI_FIELD_ORDER.length : i;
  };
  return keys
    .slice()
    .sort((a, b) => idx(a) - idx(b))
    .map((k) => [k, obj[k]] as [string, any]);
}

function UziRenderer({ uzi, title }: { uzi: Record<string, any>; title: string }) {
  const rows: React.ReactNode[] = [];
  const showPenis = uzi.show_penis_exam !== false;
  const showProstate = uzi.show_prostate !== false;
  const walk = (obj: Record<string, any>, prefix = "", ordered = false) => {
    const entries = ordered ? orderedEntries(obj) : Object.entries(obj);
    entries.forEach(([k, v]) => {
      if (v === null || v === undefined || v === "") return;
      if (ordered && UZI_HIDDEN_KEYS.has(k)) return;
      if (ordered && k === "penis_exam" && !showPenis) return;
      if (ordered && k === "prostate" && !showProstate) return;
      const rk = `${prefix}${k}`;
      if (k === "arterial_flow") {
        pushArterialFlow(rows, v, rk);
        return;
      }
      if (k === "venous_flow") {
        pushVenousFlow(rows, v, rk);
        return;
      }
      if (k === "penis_exam") {
        pushPenisExam(rows, v, rk);
        return;
      }
      if (hasRightLeft(v)) {
        rows.push(<SideField key={rk} label={humanize(k)} right={renderScalar(v.right)} left={renderScalar(v.left)} />);
      } else if (isPlainObject(v)) {
        rows.push(<tr key={`${rk}-h`}><td colSpan={2} className="ppl-subsection">{humanize(k)}</td></tr>);
        walk(v, `${rk}.`);
      } else {
        rows.push(<Field key={rk} label={humanize(k)} value={renderScalar(v)} />);
      }
    });
  };
  walk(uzi, "", true);
  if (rows.length === 0) return null;
  return <Section title={title}>{rows}</Section>;
}


function pushPsychBlocks(rows: React.ReactNode[], d: any) {
  if (d.psych_status_full) rows.push(<Field key="psyf" label="Психиатрический статус" value={d.psych_status_full} />);
  const projs: [string, string][] = [
    ["proj_person", "Рисунок человека"],
    ["proj_htp", "Дом–Дерево–Человек"],
    ["proj_family", "Рисунок семьи"],
    ["proj_animal", "Несуществующее животное"],
    ["proj_free", "Свободный рисунок"],
  ];
  const projRows = projs.filter(([k]) => d[k]).map(([k, label]) => (
    <Field key={`pr-${k}`} label={label} value={d[k]} />
  ));
  if (projRows.length > 0) {
    rows.push(<Section key="proj" title="Проективное тестирование">{projRows}</Section>);
  }
  if (d.psych_conclusion) rows.push(<Field key="psyc" label="Итоговые характеристики" value={d.psych_conclusion} />);
}

function pushSomatic(rows: React.ReactNode[], d: any) {
  if (!d.somatic || !hasAnyValue(d.somatic)) return;
  const anth = [
    d.somatic.height_cm ? `рост ${d.somatic.height_cm} см` : null,
    d.somatic.weight_kg ? `вес ${d.somatic.weight_kg} кг` : null,
    d.somatic.bp ? `АД ${d.somatic.bp}` : null,
    d.somatic.pulse ? `пульс ${d.somatic.pulse}` : null,
  ].filter(Boolean).join(", ");
  rows.push(
    <Section key="som" title="Соматический статус">
      <Field label="Антропометрия / витальные" value={anth} />
      {d.somatic.who_enabled && d.somatic.who_line ? <Field label="Перцентили / SDS (ВОЗ)" value={d.somatic.who_line} /> : null}
      <Field label="Общее состояние" value={d.somatic.general} />
      <Field label="Кожные покровы" value={d.somatic.skin} />
      <Field label="Лимфоузлы" value={d.somatic.lymph_nodes} />
      <Field label="Органы дыхания" value={d.somatic.respiratory} />
      <Field label="ССС" value={d.somatic.cardiovascular} />
      <Field label="Живот" value={d.somatic.abdomen} />
    </Section>
  );
}

function pushSexual(rows: React.ReactNode[], d: any) {
  const f0 = d.sexual_formula;
  const noteOk = f0?.formula_note && !isTemplateStub(f0.formula_note);
  if (f0 && (["P","Ax","F","L","G"].some((k) => Number(f0[k]) > 0) || noteOk)) {
    const f = { ...f0, formula_note: noteOk ? f0.formula_note : "" };
    rows.push(
      <Field key="sf" label="Половая формула"
        value={`P${f.P ?? 0} Ax${f.Ax ?? 0} F${f.F ?? 0} L${f.L ?? 0} G${f.G ?? 0}${f.formula_note ? ` — ${f.formula_note}` : ""}`}
      />
    );
  }
  if (d.sexual_formula_text && !isTemplateStub(d.sexual_formula_text)) rows.push(<Field key="sft" label="Половая формула (текст)" value={d.sexual_formula_text} />);
  const scRaw = d.sexual_constitution;
  const sc = scRaw && typeof scRaw === "object" && scRaw.no_interview ? "" : formatSexualConstitution(scRaw);
  if (sc && !isTemplateStub(sc)) rows.push(<Field key="sc" label="Половая конституция" value={sc} />);
}

function pushLocalStatus(rows: React.ReactNode[], d: any) {
  if (!d.local_status || !hasAnyValue(d.local_status)) return;
  const ls = d.local_status;
  rows.push(
    <Section key="ls" title="Локальный статус">
      <Field label="Наружные половые органы" value={ls.external_genitalia} />
      {(ls.scrotum_right || ls.scrotum_left) ? (
        <SideField label="Органы мошонки" right={ls.scrotum_right} left={ls.scrotum_left} />
      ) : null}
      {(ls.right || ls.left) ? (
        <SideField label="Локальный статус" right={ls.right} left={ls.left} />
      ) : null}
      <Field label="Половой член" value={ls.penis} />
      <Field label="Промежность" value={ls.perineum} />
      {ls.scrotum ? <Field label="Мошонка" value={ls.scrotum} /> : null}
      {(ls.right_testis || ls.left_testis) ? (
        <SideField label="Яичко"
          right={[ls.right_testis, ls.right_testis_volume ? `объём ${ls.right_testis_volume} мл` : null].filter(Boolean).join(", ")}
          left={[ls.left_testis, ls.left_testis_volume ? `объём ${ls.left_testis_volume} мл` : null].filter(Boolean).join(", ")}
        />
      ) : null}
      <Field label="Придатки" value={ls.epididymis} />
      <Field label="Семенные канатики" value={ls.spermatic_cord} />
      <Field label="Паховые кольца" value={ls.inguinal_rings} />
      <Field label="Дополнительно" value={ls.notes} />
    </Section>
  );
}

function pushClinical(rows: React.ReactNode[], d: any) {
  if (d.ortho_status) rows.push(<Field key="ortho" label="Ортопедический статус" value={d.ortho_status} />);
  if (d.neuro_status) rows.push(<Field key="neuro" label="Неврологический статус" value={d.neuro_status} />);
  if (d.neuro_status_full) rows.push(<Field key="neurof" label="Неврологический статус (расш.)" value={d.neuro_status_full} />);
  if (d.psych_status) rows.push(<Field key="psych" label="Психологический статус" value={d.psych_status} />);
  pushPsychBlocks(rows, d);
}

const KNOWN_KEYS = new Set([
  "complaints","anamnesis","dynamics","conclusion","indications","exam_plan","recommendations","consultation_notes",
  "somatic","sexual_formula","sexual_formula_text","sexual_constitution","local_status",
  "ortho_status","neuro_status","neuro_status_full","psych_status","psych_status_full","psych_conclusion",
  "proj_person","proj_htp","proj_family","proj_animal","proj_free",
  "uzi","assignments","fields","abdominal_uzi","voiding_diary","no_uzi","gyn_exam","girl_local","pelvis_uzi","skip_genital_exam",
  "cbc","urinalysis","biochem","hormones","other_labs",
  "operation_name","operation_date","temperature","general_status","wound_status","dressing","pain","healing","sutures_removed",
  // online_consult
  "reason","prior_visit","prior_visit_date","prior_visit_note","current_state",
  "external_exam_by_photo","external_exam_by_video","external_genitalia",
  "interpretation","channel","duration_min","in_person_needed","in_person_urgency",
  // peptide_program
  "program_title","goal","start_date","control_date","items",
  // служебные поля — никогда не печатаются
  "ai_reasoning","visit_notes","_normalized","_normalized_version","_normalized_at",
  // служебные поля контроля следующего визита и психиатрического статуса
  "psych_age_group","next_visit_range","next_visit_date_to","next_visit_duration",
  // флаги печати
  "print_labs_table","print_labs_dynamics","include_consent","include_understanding","metabolic_map_checklist",
  "testis_asymmetry_percent","epididymis_asymmetry_percent","show_sexual_formula","show_sexual_constitution",
  "procedures","sessions_total","per_week",
  "next_visit_none","dressing_number","dressing_local","dressing_actions","amb",
]);

function pushUnknownScalars(rows: React.ReactNode[], d: any) {
  if (!isPlainObject(d)) return;
  Object.entries(d).forEach(([k, v]) => {
    if (KNOWN_KEYS.has(k)) return;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      if (v === "" || v === null || v === undefined) return;
      rows.push(<Field key={`x-${k}`} label={humanize(k)} value={renderScalar(v)} />);
    }
  });
}

/** Анализы визита по видам исследований; повторные результаты — столбцами по датам. */
function RecognizedLabsSection({ labs, previous, onlyCompared }: { labs: RecognizedLab[]; previous: RecognizedLab[]; onlyCompared?: boolean }) {
  if (!labs?.length) return null;
  const tables = buildLabTables(labs, previous).filter((t) => !onlyCompared || t.dates.length > 1);
  if (!tables.length) return null;
  const cell = { padding: "2px 4px" } as const;
  return (
    <Section title={onlyCompared ? "Динамика результатов" : `Распознанные анализы (${labs.length})`}>
      <tr>
        <td colSpan={2} style={{ padding: 0 }}>
      {tables.map((t) => {
        const compare = t.dates.length > 1;
        return (
          <table key={t.title} style={{ width: "100%", borderCollapse: "collapse", fontSize: "10pt", marginBottom: "6px" }}>
            <thead>
              <tr>
                <th colSpan={3 + t.dates.length} style={{ ...cell, textAlign: "left", fontWeight: 700 }}>{labTableHeading(t)}</th>
              </tr>
              <tr style={{ borderBottom: "1px solid #999" }}>
                <th style={{ ...cell, textAlign: "left" }}>Показатель</th>
                {compare
                  ? t.dates.map((d) => <th key={d} style={{ ...cell, textAlign: "right", whiteSpace: "nowrap" }}>{formatLabDate(d)}</th>)
                  : <th style={{ ...cell, textAlign: "right" }}>Знач.</th>}
                <th style={{ ...cell, textAlign: "left" }}>Ед.</th>
                <th style={{ ...cell, textAlign: "left" }}>Норма</th>
              </tr>
            </thead>
            <tbody>
              {t.rows.map((r) => (
                <tr key={r.name} style={{ borderBottom: "1px dotted #ccc" }}>
                  <td style={cell}>{r.name}</td>
                  {t.dates.map((d) => (
                    <td key={d} style={{ ...cell, textAlign: "right", fontWeight: isLabValueOut(r.cells[d], r) ? 700 : 400 }}>{r.cells[d] ?? "—"}</td>
                  ))}
                  <td style={cell}>{r.unit || ""}</td>
                  <td style={cell}>{r.reference_min ?? "?"}–{r.reference_max ?? "?"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      })}
        </td>
      </tr>
    </Section>
  );
}

/** Сравнение результатов анализов текущего визита с предыдущими датами. */
function LabsDynamicsSection({ rows }: { rows: LabDynamicsRow[] }) {
  if (!rows?.length) return null;
  const td = { padding: "2px 4px" } as const;
  return (
    <Section title="Динамика результатов">
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "10pt" }}>
        <thead>
          <tr style={{ borderBottom: "1px solid #999" }}>
            <th style={{ ...td, textAlign: "left" }}>Показатель</th>
            <th style={{ ...td, textAlign: "right" }}>Было</th>
            <th style={{ ...td, textAlign: "left" }}>Дата</th>
            <th style={{ ...td, textAlign: "right" }}>Стало</th>
            <th style={{ ...td, textAlign: "left" }}>Дата</th>
            <th style={{ ...td, textAlign: "right" }}>Δ</th>
            <th style={{ ...td, textAlign: "left" }}>Норма</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const delta =
              r.prev_value != null && r.curr_value != null ? r.curr_value - r.prev_value : null;
            const arrow = delta == null || delta === 0 ? "→" : delta > 0 ? "↑" : "↓";
            return (
              <tr key={i} style={{ borderBottom: "1px dotted #ccc" }}>
                <td style={td}>{r.test_name}</td>
                <td style={{ ...td, textAlign: "right" }}>{r.prev_value ?? "—"}</td>
                <td style={td}>{r.prev_date || ""}</td>
                <td style={{ ...td, textAlign: "right" }}>{r.curr_value ?? "—"}</td>
                <td style={td}>{r.curr_date || ""}</td>
                <td style={{ ...td, textAlign: "right" }}>
                  {delta == null ? "—" : `${arrow} ${Math.abs(delta).toFixed(2)}`}
                </td>
                <td style={td}>
                  {r.reference_min ?? "?"}–{r.reference_max ?? "?"} {r.unit || ""}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Section>
  );
}


function ProtocolBody({ visit }: { visit: VisitForPrint }) {
  const t = visit.protocol_type;
  const d = visit.protocol_data || {};
  const rows: React.ReactNode[] = [];
  // Таблица распознанных анализов выводится в конце заключения (см. ниже), опционально.


  if (t === "ultrashort") {
    rows.push(<Field key="c" label="Жалобы" value={d.complaints} />);
    rows.push(<Field key="a" label="Краткий анамнез" value={d.anamnesis} />);
    rows.push(<Field key="dy" label="Динамика" value={d.dynamics} />);
    pushSomatic(rows, d);
    pushSexual(rows, d);
    if (d.consultation_notes) {
      rows.push(<Field key="cn" label="Сведения о консультации" value={d.consultation_notes} />);
    }
    if (d.skip_genital_exam) {
      // Осмотр мужских половых органов не проводился — не печатаем
    } else if (typeof d.local_status === "string" && d.local_status) {
      rows.push(<Field key="ls-legacy" label="Локальный статус" value={d.local_status} />);
    } else {
      pushLocalStatus(rows, d);
    }
    rows.push(<Field key="z" label="Заключение" value={d.conclusion} />);
  }

  if (t === "postop_day3" || t === "postop_day7") {
    rows.push(<Field key="op" label="Операция" value={d.operation_name} />);
    rows.push(<Field key="opd" label="Дата операции"
      value={d.operation_date ? format(new Date(d.operation_date), "dd.MM.yyyy") : null} />);
    if (t === "postop_day3") rows.push(<Field key="t" label="Температура" value={d.temperature} />);
    rows.push(<Field key="gs" label="Общее состояние" value={d.general_status} />);
    rows.push(<Field key="ws" label="Состояние раны" value={d.wound_status} />);
    if (t === "postop_day3") {
      rows.push(<Field key="dr" label="Перевязка" value={d.dressing} />);
      rows.push(<Field key="p" label="Болевой синдром" value={d.pain} />);
    } else {
      rows.push(<Field key="h" label="Заживление" value={d.healing} />);
      rows.push(<Field key="su" label="Швы сняты" value={d.sutures_removed} />);
    }
    rows.push(<Field key="cm" label="Жалобы" value={d.complaints} />);
    rows.push(<Field key="an" label="Анамнез" value={d.anamnesis} />);
    rows.push(<Field key="dy" label="Динамика" value={d.dynamics} />);
  }

  // Повторные визиты после операции: показываем операцию, если она подтянута из журнала.
  if (
    (t === "repeat_with_labs" || t === "repeat_with_uzi" || t === "dynamic_with_uzi" || t === "ultrashort") &&
    (d.operation_name || d.operation_date)
  ) {
    rows.push(<Field key="op-h" label="Операция" value={d.operation_name} />);
    rows.push(
      <Field
        key="opd-h"
        label="Дата операции"
        value={d.operation_date ? format(new Date(d.operation_date), "dd.MM.yyyy") : null}
      />,
    );
  }

  if (t === "primary_short") {
    rows.push(<Field key="c" label="Жалобы" value={d.complaints} />);
    rows.push(<Field key="a" label="Анамнез" value={d.anamnesis} />);
    rows.push(<Field key="dy" label="Динамика" value={d.dynamics} />);
    pushSomatic(rows, d);
    pushSexual(rows, d);
    pushLocalStatus(rows, d);
    pushClinical(rows, d);
    rows.push(<Field key="ep" label="План обследования" value={d.exam_plan} />);
    if (d.uzi && isPlainObject(d.uzi)) {
      rows.push(<UziRenderer key="uzi" uzi={d.uzi} title="УЗИ" />);
    }
  }

  if (t === "repeat_with_labs") {
    rows.push(<Field key="c" label="Жалобы" value={d.complaints} />);
    rows.push(<Field key="a" label="Анамнез" value={d.anamnesis} />);
    rows.push(<Field key="dy" label="Динамика" value={d.dynamics} />);
    rows.push(
      <Section key="labs" title="Лабораторные данные">
        <Field label="ОАК" value={d.cbc} />
        <Field label="ОАМ" value={d.urinalysis} />
        <Field label="Биохимия" value={d.biochem} />
        <Field label="Гормоны" value={d.hormones} />
        <Field label="Другие исследования" value={d.other_labs} />
      </Section>
    );
    pushLocalStatus(rows, d);
    rows.push(<Field key="z" label="Заключение" value={d.conclusion} />);
  }

  if (t === "uzi_reproductive" || t === "dynamic_with_uzi" || t === "repeat_with_uzi") {
    rows.push(<Field key="c" label="Жалобы" value={d.complaints} />);
    rows.push(<Field key="a" label="Анамнез" value={d.anamnesis} />);
    rows.push(<Field key="dy" label="Динамика" value={d.dynamics} />);
    rows.push(<Field key="i" label="Показания" value={d.indications} />);
    // Сначала осмотр, затем УЗИ
    if (t !== "uzi_reproductive") {
      pushSomatic(rows, d);
      if (t !== "repeat_with_uzi") pushSexual(rows, d);
      else pushSexual(rows, {
        sexual_formula: d.show_sexual_formula === true ? d.sexual_formula : undefined,
        sexual_formula_text: d.show_sexual_formula === true ? d.sexual_formula_text : undefined,
        sexual_constitution: d.show_sexual_constitution === true ? d.sexual_constitution : undefined,
      });
      pushLocalStatus(rows, d);
      pushClinical(rows, d);
    }
    if (d.uzi && isPlainObject(d.uzi) && !(t !== "uzi_reproductive" && d.no_uzi === true)) {
      rows.push(<UziRenderer key="uzi" uzi={d.uzi}
        title={t === "uzi_reproductive" ? "УЗИ органов репродуктивной системы" : "УЗИ органов мошонки"} />);
    }
    rows.push(<Field key="z" label="Заключение" value={d.conclusion} />);
  }

  if (t === "uzi_urinary") {
    rows.push(<Field key="c" label="Жалобы" value={d.complaints} />);
    rows.push(<Field key="a" label="Анамнез" value={d.anamnesis} />);
    rows.push(<Field key="dy" label="Динамика" value={d.dynamics} />);
    rows.push(<Field key="i" label="Показания" value={d.indications} />);
    if (d.uzi && isPlainObject(d.uzi)) {
      rows.push(<UziRenderer key="uzi" uzi={d.uzi} title="УЗИ органов мочевыделительной системы" />);
    }
    rows.push(<Field key="z" label="Заключение" value={d.conclusion} />);
  }

  if (t === "uzi_bladder") {
    if (d.print_enabled === false) {
      rows.push(
        <div key="bladder-skip" className="text-xs italic text-gray-500 print:hidden">
          Протокол УЗИ мочевого пузыря сохранён, но отключён от печати.
        </div>
      );
    } else {
      rows.push(<Field key="i" label="Показания" value={d.indications} />);
      rows.push(<Field key="dev" label="Аппарат / датчик" value={d.device} />);
      const bladderRows: React.ReactNode[] = [];
      if (d.bladder_volume) bladderRows.push(<Field key="bv" label="Объём до микции" value={`${d.bladder_volume} мл`} />);
      if (d.micturition_urge) bladderRows.push(<Field key="mu" label="Позыв на микцию" value={d.micturition_urge} />);
      if (d.bladder_walls) bladderRows.push(<Field key="bw" label="Стенки" value={d.bladder_walls} />);
      if (d.bladder_contents) bladderRows.push(<Field key="bc" label="Содержимое" value={d.bladder_contents} />);
      if (d.residual_urine) bladderRows.push(<Field key="ru" label="Остаточная моча" value={d.residual_urine} />);
      if (d.residual_urine_percent) bladderRows.push(<Field key="rup" label="Остаточная моча, %" value={d.residual_urine_percent} />);
      if (bladderRows.length > 0) {
        rows.push(<Section key="bl" title="УЗИ мочевого пузыря с определением остаточной мочи">{bladderRows}</Section>);
      }
      rows.push(<Field key="z" label="Заключение" value={d.conclusion} />);
    }
  }


  if (t === "uzi_abdominal") {
    rows.push(<Field key="c" label="Жалобы" value={d.complaints} />);
    rows.push(<Field key="a" label="Анамнез" value={d.anamnesis} />);
    rows.push(<Field key="dy" label="Динамика" value={d.dynamics} />);
    rows.push(<Field key="i" label="Показания к исследованию" value={d.indications} />);
    rows.push(<Field key="dev" label="Аппарат / датчик" value={d.device} />);
  }

  if (t === "postop_dressing") {
    rows.push(<Field key="dn" label="№ перевязки по счёту" value={d.dressing_number} />);
    rows.push(<Field key="do" label="Название операции" value={d.operation_name} />);
    rows.push(<Field key="dc" label="Жалобы" value={d.complaints} />);
    rows.push(<Field key="ds" label="Соматический статус" value={d.general_status} />);
    rows.push(<Section key="dl" title="Локальный статус">
      {DRESSING_LOCAL_FIELDS.map(([key, label]) => <Field key={key} label={label} value={d.dressing_local?.[key]} />)}
    </Section>);
    rows.push(<Section key="da" title="Выполнено">
      {DRESSING_ACTION_FIELDS.filter(([key]) => key !== "recommendations").map(([key, label]) =>
        <Field key={key} label={label} value={dressingActionText(d.dressing_actions || {}, key)} />)}
    </Section>);
    rows.push(<Field key="dz" label="Заключение" value={d.conclusion} />);
    rows.push(<Field key="dr" label="Рекомендовано" value={dressingActionText(d.dressing_actions || {}, "recommendations")} />);
  }

  if (t === "ambulatory_surgery") {
    const amb = d.amb || {};
    const opDate = ambOperationDate(d, visit.visit_date);
    rows.push(<Field key="ab" label="Диагноз до операции" value={amb.diagnosis_before} />);
    rows.push(<Field key="aa" label="Диагноз после операции" value={amb.diagnosis_after} />);
    rows.push(<Field key="ai" label="Показания к операции" value={amb.indications} />);
    rows.push(<Field key="ac" label="Оценка противопоказаний" value={amb.contraindications} />);
    rows.push(<Field key="al" label="Аллергические реакции на анестетики в прошлом" value={amb.anesthetic_allergy} />);
    rows.push(<Section key="ao" title="Операция">
      <Field label="Дата операции" value={opDate ? format(new Date(opDate), "dd.MM.yyyy") : ""} />
      <Field label="Время операции" value={ambTimeText(amb)} />
      <Field label="Название операции" value={d.operation_name} />
      <Field label="Обезболивание" value={amb.anesthesia} />
      <Field label="Хирург" value={amb.surgeon} />
      <Field label="Ассистент" value={amb.assistant} />
      <Field label="Протокол операции" value={amb.operation_protocol} />
      <Field label="Осложнения" value={amb.complications} />
      <Field label="Материал направлен на гистологическое исследование" value={amb.histology} />
    </Section>);
    const recs = ambRecommendationLines(amb);
    if (recs.length) rows.push(<Section key="ar" title="Рекомендации"><Field label="Рекомендации" value={recs.join("\n")} /></Section>);
  }

  if (t === "physio_session") {
    rows.push(<Field key="pi" label="Показания к проведению процедур" value={d.indications} />);
    filledPhysioRows(d.procedures).forEach((r: any, i: number) => {
      rows.push(<Field key={`ph${i}`} label={`${i + 1}. ${r.name}`}
        value={[r.duration && `продолжительность: ${r.duration}`, r.params && `параметры: ${r.params}`, r.notes && `примечания: ${r.notes}`].filter(Boolean).join("; ") || "—"} />);
    });
    if (d.sessions_total) rows.push(<Field key="pst" label="Курс" value={`${d.sessions_total} сеансов${d.per_week ? `, ${d.per_week} раз(а) в неделю` : ""}`} />);
  }

  if (t === "girl_urology") {
    rows.push(<Field key="c" label="Жалобы" value={d.complaints} />);
    rows.push(<Field key="a" label="Анамнез" value={d.anamnesis} />);
    rows.push(<Field key="g" label="Результаты осмотра гинеколога" value={d.gyn_exam} />);
    pushSomatic(rows, d);
    const gl = d.girl_local || {};
    if (GIRL_LOCAL_FIELDS.some(([k]) => gl[k])) {
      rows.push(<Section key="gl" title="Локальный осмотр">{GIRL_LOCAL_FIELDS.map(([k, l]) => <Field key={k} label={l} value={gl[k]} />)}</Section>);
    }
    const pu = d.pelvis_uzi || {};
    if (d.no_uzi !== true && GIRL_PELVIS_FIELDS.some(([k]) => pu[k])) {
      rows.push(<Section key="pu" title="УЗИ органов малого таза">{GIRL_PELVIS_FIELDS.map(([k, l]) => <Field key={k} label={l} value={pu[k]} />)}</Section>);
    }
    rows.push(<Field key="z" label="Заключение" value={d.conclusion} />);
  }

  if (t === "online_consult") {
    // Сведения о консультации
    const infoRows: React.ReactNode[] = [];
    if (d.channel) infoRows.push(<Field key="ch" label="Канал связи" value={d.channel} />);
    if (d.duration_min) infoRows.push(<Field key="dur" label="Длительность, мин" value={d.duration_min} />);
    if (d.reason) infoRows.push(<Field key="rs" label="Повод обращения" value={d.reason} />);
    if (infoRows.length > 0) {
      rows.push(<Section key="oc-info" title="Сведения о консультации">{infoRows}</Section>);
    }

    rows.push(<Field key="oc-c" label="Жалобы" value={d.complaints} />);
    rows.push(<Field key="oc-a" label="Анамнез" value={d.anamnesis} />);
    rows.push(<Field key="oc-dy" label="Динамика" value={d.dynamics} />);

    // Очный осмотр ранее
    if (d.prior_visit) {
      const priorRows: React.ReactNode[] = [];
      priorRows.push(
        <Field key="pv" label="Был ли очный осмотр" value={d.prior_visit === "yes" ? "Да" : "Нет"} />
      );
      if (d.prior_visit === "yes") {
        if (d.prior_visit_date) {
          priorRows.push(
            <Field key="pvd" label="Дата осмотра"
              value={format(new Date(d.prior_visit_date), "dd.MM.yyyy")} />
          );
        }
        if (d.prior_visit_note) priorRows.push(<Field key="pvn" label="Кратко" value={d.prior_visit_note} />);
      }
      rows.push(<Section key="oc-prior" title="Очный осмотр профессора ранее">{priorRows}</Section>);
    }

    rows.push(<Field key="oc-cs" label="Настоящее состояние" value={d.current_state} />);

    // НПО
    const examMethods: string[] = [];
    if (d.external_exam_by_photo) examMethods.push("по фото");
    if (d.external_exam_by_video) examMethods.push("по видеосвязи");
    if (d.external_genitalia || examMethods.length > 0) {
      const npoRows: React.ReactNode[] = [];
      if (examMethods.length > 0) {
        npoRows.push(<Field key="oc-em" label="Метод осмотра" value={examMethods.join(", ")} />);
      }
      if (d.external_genitalia) {
        npoRows.push(<Field key="oc-eg" label="Описание" value={d.external_genitalia} />);
      }
      rows.push(<Section key="oc-npo" title="Состояние наружных половых органов">{npoRows}</Section>);
    }

    if (d.interpretation) {
      rows.push(
        <Section key="oc-int" title="Интерпретация анализов и исследований">
          <Field label="Интерпретация" value={d.interpretation} />
        </Section>
      );
    }

    rows.push(<Field key="oc-z" label="Заключение" value={d.conclusion} />);
    rows.push(<Field key="oc-ep" label="План дообследования" value={d.exam_plan} />);

    if (d.in_person_needed) {
      const urgencyMap: Record<string, string> = {
        plan: "планово (1–3 мес)",
        soon: "в ближайшее время (1–4 нед)",
        urgent: "срочно (в течение недели)",
      };
      const text = d.in_person_needed === "yes"
        ? `Требуется${d.in_person_urgency ? ` — ${urgencyMap[d.in_person_urgency] || d.in_person_urgency}` : ""}`
        : "Не требуется";
      rows.push(<Field key="oc-ip" label="Необходимость очного осмотра" value={text} />);
    }
  }

  if (t === "peptide_program") {
    rows.push(<Field key="pp-c" label="Жалобы" value={d.complaints} />);
    rows.push(<Field key="pp-an" label="Анамнез" value={d.anamnesis} />);
    rows.push(<Field key="pp-dy" label="Динамика" value={d.dynamics} />);
    const metaRows: React.ReactNode[] = [];
    if (d.program_title) metaRows.push(<Field key="pt" label="Программа" value={d.program_title} />);
    if (d.goal) metaRows.push(<Field key="gl" label="Цель" value={d.goal} />);
    if (d.start_date) metaRows.push(
      <Field key="sd" label="Дата начала курса" value={format(new Date(d.start_date), "dd.MM.yyyy")} />
    );
    if (d.control_date) metaRows.push(
      <Field key="cd" label="Контрольный визит / анализы" value={format(new Date(d.control_date), "dd.MM.yyyy")} />
    );
    if (metaRows.length > 0) {
      rows.push(<Section key="pp-meta" title="Пептидная программа">{metaRows}</Section>);
    }

    const list = Array.isArray(d.items) ? d.items : [];
    if (list.length > 0) {
      rows.push(
        <Section key="pp-items" title={`Состав программы (препаратов: ${list.length})`}>
          <tr>
            <td colSpan={2} className="ppl-value" style={{ paddingTop: "1mm" }}>
              <ol style={{ margin: 0, paddingLeft: "6mm" }}>
                {list.map((it: any, i: number) => {
                  const tags: string[] = [];
                  const rf = (it.rf_status || "").toLowerCase();
                  if (rf.includes("зарегистрирован")) tags.push("ЛС РФ");
                  else if (rf.includes("бад")) tags.push("БАД");
                  else if (rf.includes("research")) tags.push("Research");
                  if (it.evidence_level) tags.push(`дока ${it.evidence_level}`);
                  const onco = (it.onco_risk || "").toLowerCase();
                  if (onco && !onco.includes("не описан") && !onco.includes("нет данных")) tags.push("онкориск");
                  return (
                    <li key={i} style={{ marginBottom: "2mm" }}>
                      <strong>{it.name}</strong>
                      {it.group_name ? <span style={{ color: "#555" }}> — {it.group_name}</span> : null}
                      {tags.length > 0 && (
                        <span style={{ fontSize: "8pt", color: "#666" }}> [{tags.join(", ")}]</span>
                      )}
                      <div>Схема: {it.schedule || "—"}</div>
                      <div>Длительность: {it.duration || "—"}</div>
                      {it.monitoring && <div>Контроль: {it.monitoring}</div>}
                      {it.notes && <div style={{ fontStyle: "italic" }}>{it.notes}</div>}
                    </li>
                  );
                })}
              </ol>
            </td>
          </tr>
        </Section>
      );
    }

    if (d.conclusion) rows.push(<Field key="pp-z" label="Заключение по программе" value={d.conclusion} />);
  }




  // Fallback for generic protocols — render any string fields under d.fields
  if (rows.length === 0 && d.fields && typeof d.fields === "object") {
    Object.entries(d.fields as Record<string, any>).forEach(([k, v]) => {
      if (typeof v === "string" || typeof v === "number") {
        rows.push(<Field key={k} label={k} value={v as any} />);
      }
    });
  }

  // Универсальный опциональный блок: УЗДГ органов МПС, прикрепленный к любому протоколу
  if (d.extra_uzi_mps && isPlainObject(d.extra_uzi_mps) && d.extra_uzi_mps.enabled === true) {
    const { enabled: _en, ...uziData } = d.extra_uzi_mps;
    rows.push(<UziRenderer key="extra-uzi-mps" uzi={uziData} title="УЗДГ органов МПС" />);
  }

  // Опциональный блок: УЗИ почек и мочевого пузыря
  if (d.extra_uzi_kidneys && isPlainObject(d.extra_uzi_kidneys) && d.extra_uzi_kidneys.enabled === true) {
    const { enabled: _ek, ...uziData } = d.extra_uzi_kidneys;
    rows.push(<UziRenderer key="extra-uzi-kidneys" uzi={uziData} title="УЗИ почек и мочевого пузыря" />);
  }

  // Опциональный блок: мочевой пузырь с определением остаточной мочи
  if (d.extra_uzi_residual && isPlainObject(d.extra_uzi_residual) && d.extra_uzi_residual.enabled === true) {
    const { enabled: _er, ...uziData } = d.extra_uzi_residual;
    rows.push(
      <UziRenderer
        key="extra-uzi-residual"
        uzi={uziData}
        title="УЗИ мочевого пузыря с определением остаточной мочи"
      />
    );
  }


  const abdominalFields = abdominalPrintFields(d.abdominal_uzi);
  if (abdominalFields.length > 0) {
    const abdominalBlock = (
      <Section key="abdominal-uzi" title="УЗИ органов брюшной полости">
        {abdominalFields.map(({ label, value }) => <Field key={label} label={label} value={value} />)}
      </Section>
    );
    const conclusionIndex = rows.findIndex((r: any) => r && r.key === "z");
    if (conclusionIndex >= 0) rows.splice(conclusionIndex, 0, abdominalBlock);
    else rows.push(abdominalBlock);
  }

  // Дневник ритма микций — перед заключением
  const vd = d.voiding_diary;
  if (vd?.enabled) {
    const st = calcDiary(vd);
    const days: DiaryRow[][] = (vd.days || []).map((r: DiaryRow[]) => (r || []).filter((x) => x && (x.time || x.drank || x.voided)));
    const block = (
      <Section key="vd" title="Дневник ритма микций">
        {days.map((r, i) => r.length ? (
          <tr key={`vd-${i}`} className="ppl-long">
            <td className="ppl-label">Сутки {i + 1}</td>
            <td className="ppl-value">
              <table className="ppl-side"><tbody>
                <tr><td><strong>Время</strong></td><td><strong>Выпито, мл</strong></td><td><strong>Выделено, мл</strong></td></tr>
                {r.map((x, j) => <tr key={j}><td>{x.time || ""}{isNight(x) ? " (ночь)" : ""}</td><td>{x.drank || ""}</td><td>{x.voided || ""}</td></tr>)}
              </tbody></table>
            </td>
          </tr>
        ) : null)}
        <Field label="Число микций" value={`${st.voidsPerDay.join(" / ")} (всего ${st.voidsTotal})`} />
        <Field label="Интервал между микциями" value={`мин ${fmtMin(st.voidMin)}, макс ${fmtMin(st.voidMax)}`} />
        <Field label="Интервал между приёмами жидкости" value={`мин ${fmtMin(st.drinkMin)}, макс ${fmtMin(st.drinkMax)}`} />
        <Field label="Средняя порция за сутки" value={`${st.avgPortionPerDay.map((v) => v ?? "—").join(" / ")} мл`} />
        <Field label="Средняя порция за 3 суток" value={st.avgPortion3 !== null ? `${st.avgPortion3} мл` : null} />
        <Field label="Моча днём / ночью" value={`${st.dayVolume} / ${st.nightVolume} мл`} />
        <Field label="Выпито / выделено всего" value={`${st.drankTotal} / ${st.voidedTotal} мл`} />
        <Field label="Суточный диурез" value={st.dailyDiuresis !== null ? `${st.dailyDiuresis} мл` : null} />
        <Field label="Заключение по ритму микций" value={vd.conclusion} />
      </Section>
    );
    const zi = rows.findIndex((r: any) => r && r.key === "z");
    if (zi >= 0) rows.splice(zi, 0, block); else rows.push(block);
  }

  // Catch-all: render any extra scalar fields in protocol_data not yet output
  pushUnknownScalars(rows, d);


  // Diagnosis & recommendations
  if (visit.diagnosis || visit.icd_code) {
    rows.push(
      <Section key="dx" title="Диагноз">
        <Field label="Диагноз" value={visit.diagnosis} />
        <Field label="Код МКБ-10" value={visit.icd_code} />
      </Section>
    );
  }
  if (d.recommendations) {
    rows.push(
      <Section key="rec" title="Рекомендации">
        <Field label="Рекомендации" value={d.recommendations} />
      </Section>
    );
  }

  // Assignments (universal — across any protocol type)
  const a = d.assignments;
  if (a && typeof a === "object") {
    const renderList = (key: string, title: string, items: any) => {
      if (!Array.isArray(items) || items.length === 0) return null;
      return (
        <Section key={key} title={title}>
          <tr>
            <td colSpan={2} className="ppl-value" style={{ paddingTop: "1mm" }}>
              <ol style={{ margin: 0, paddingLeft: "6mm" }}>
                {items.map((t: string, i: number) => (
                  <li key={i} style={{ marginBottom: "1mm" }}>{t}</li>
                ))}
              </ol>
            </td>
          </tr>
        </Section>
      );
    };
    rows.push(renderList("a-exam", "Обследование", a.examinations));
    rows.push(renderList("a-treat", "Лечение и режим", a.treatments));
    rows.push(renderList("a-surg", "Рекомендовано оперативное лечение", a.surgeries));
    rows.push(renderList("a-act", "Рекомендации по физической нагрузке", a.activity));
    rows.push(renderList("a-ref", "Консультации", a.referrals));
    rows.push(renderList("a-diet", "Диетические рекомендации", a.diet));
  }
  // Универсальное поле «Дополнительно» — печатается в конце протокола, если заполнено
  if (typeof d.additional_notes === "string" && d.additional_notes.trim()) {
    rows.push(
      <Section key="add-notes" title="Дополнительно">
        <Field label="Дополнительно" value={d.additional_notes} />
      </Section>
    );
  }

  // Спарсенные анализы и результаты обследований — отдельной таблицей в конце
  // заключения. Вывод опциональный (по умолчанию включён).
  // Динамика (опционально) встроена в те же таблицы столбцами по датам.
  const labsCompare = d.print_labs_dynamics !== false ? visit.previousLabs || [] : [];
  if (visit.recognizedLabs?.length && (d.print_labs_table !== false || labsCompare.length)) {
    rows.push(
      <RecognizedLabsSection
        key="__recognized_labs"
        labs={visit.recognizedLabs}
        previous={labsCompare}
        onlyCompared={d.print_labs_table === false}
      />,
    );
  }
  // Прежняя отдельная таблица «было/стало» — только если данные переданы в старом виде.
  if (d.print_labs_dynamics !== false && visit.labsDynamics?.length) {
    rows.push(<LabsDynamicsSection key="__labs_dynamics" rows={visit.labsDynamics} />);
  }


  if (d.next_visit_none === true || visit.next_visit_date) {
    rows.push(
      <Field key="nv" label="Контрольный осмотр" value={formatNextVisitDate(visit.next_visit_date, d)} />
    );
    if (d.next_visit_none !== true && d.next_visit_duration) {
      rows.push(<Field key="nvd" label="Рекомендованное время приёма" value={d.next_visit_duration} />);
    }
  }

  return (
    <table className="ppl-table">
      <tbody>{rows}</tbody>
    </table>
  );
}

const CONSENT_INTRO = `даю своё добровольное информированное согласие на проведение медицинского осмотра, сбора анамнеза, необходимых диагностических и лечебных манипуляций в ООО «Профессиональный медицинский центр». Мне разъяснены цели, методы, возможные риски и альтернативные методы. Согласие даю добровольно, без принуждения.`;

const Blank = ({ w = "60mm" }: { w?: string }) => (
  <span style={{ display: "inline-block", borderBottom: "0.5pt solid #000", minWidth: w, height: "4mm", verticalAlign: "bottom" }} />
);

function ConsentBlock({ patient }: { patient: VisitForPrint["patient"] }) {
  const fio = patient?.full_name || "";
  const dob = patient?.birth_date ? format(new Date(patient.birth_date), "dd.MM.yyyy") : "";
  const age = patient?.birth_date ? calcAge(patient.birth_date, new Date()) : null;

  const SigRow = ({ who }: { who: string }) => (
    <div className="sig-row">
      <span>{who}: <Blank w="55mm" /> <span style={{ fontSize: "8pt", color: "#555" }}>(подпись)</span></span>
      <span>Дата: <Blank w="35mm" /></span>
    </div>
  );

  const Under15 = (
    <>
      <p style={{ margin: "0 0 2mm" }}>
        Я, законный представитель пациента <Blank w="80mm" />
        <span style={{ display: "block", fontSize: "8pt", color: "#555", marginLeft: "55mm" }}>(ФИО законного представителя)</span>
      </p>
      <p style={{ margin: "0 0 2mm" }}>
        являющийся(аяся) <Blank w="70mm" />
        <span style={{ display: "block", fontSize: "8pt", color: "#555", marginLeft: "30mm" }}>(мать / отец / опекун / попечитель)</span>
      </p>
      <p style={{ margin: "0 0 2mm" }}>
        пациента <strong>{fio || <Blank w="80mm" />}</strong>, дата рождения: <strong>{dob || <Blank w="30mm" />}</strong>,
      </p>
      <p style={{ margin: "0 0 3mm", textAlign: "justify" }}>{CONSENT_INTRO}</p>
      <SigRow who="Законный представитель" />
    </>
  );

  const Between15and18 = (
    <>
      <p style={{ margin: "0 0 2mm" }}>
        Я, пациент <strong>{fio || <Blank w="80mm" />}</strong>, дата рождения: <strong>{dob || <Blank w="30mm" />}</strong>,
      </p>
      <p style={{ margin: "0 0 3mm", textAlign: "justify" }}>{CONSENT_INTRO}</p>
      <SigRow who="Пациент" />
      <p style={{ margin: "4mm 0 2mm" }}>
        Я, законный представитель пациента <Blank w="75mm" />
        <span style={{ display: "block", fontSize: "8pt", color: "#555", marginLeft: "55mm" }}>(ФИО законного представителя)</span>
      </p>
      <p style={{ margin: "0 0 3mm" }}>своё согласие подтверждаю.</p>
      <SigRow who="Законный представитель" />
    </>
  );

  const Adult = (
    <>
      <p style={{ margin: "0 0 2mm" }}>
        Я, <strong>{fio || <Blank w="80mm" />}</strong>, дата рождения: <strong>{dob || <Blank w="30mm" />}</strong>,
      </p>
      <p style={{ margin: "0 0 3mm", textAlign: "justify" }}>{CONSENT_INTRO}</p>
      <SigRow who="Пациент" />
    </>
  );

  let body: React.ReactNode = Adult;
  if (age !== null) {
    if (age < 15) body = Under15;
    else if (age < 18) body = Between15and18;
  }

  return (
    <div className="ppl-consent">
      <h4>Информированное добровольное согласие на медицинское вмешательство</h4>
      {body}
    </div>
  );
}

const CONSENT_TEXT = "";

export function ProtocolPrintLayout({
  visit,
  includeUnderstanding,
}: {
  visit: VisitForPrint;
  /** Лист «Разъяснение результатов визита». Если не передано — берётся из протокола (по умолчанию не печатается). */
  includeUnderstanding?: boolean;
}) {
  const showUnderstanding =
    includeUnderstanding ?? (visit.protocol_data as any)?.include_understanding === true;
  const def = PROTOCOL_TYPE_MAP[visit.protocol_type];
  const visitDate = new Date(visit.visit_date);
  const age = visit.patient?.birth_date ? calcAge(visit.patient.birth_date, visitDate) : null;

  return (
    <>
      <style>{`
        .print-page {
          width: 210mm;
          min-height: 297mm;
          padding: 10mm 18mm 15mm 22mm;
          font-family: Arial, sans-serif;
          font-size: 9.5pt;
          color: #000;
          background: #fff;
          box-sizing: border-box;
          margin: 0 auto;
        }
        .ppl-header { display: flex; align-items: center; gap: 6mm; }
        .ppl-header img.logo { width: 26mm; height: 26mm; object-fit: contain; flex-shrink: 0; }
        .ppl-header .info { flex: 1; }
        .ppl-brand { color: #6db33f; font-weight: 700; font-size: 18pt; line-height: 1.1; }
        .ppl-org { font-weight: 700; font-size: 10pt; margin-top: 1.5mm; }
        .ppl-addr-row { display: flex; justify-content: space-between; font-size: 9pt; margin-top: 1mm; gap: 4mm; }
        .ppl-hr-thin { border: none; border-top: 0.4pt solid #888; margin: 3mm 0; }
        .ppl-hr-thick { border: none; border-top: 1pt solid #000; margin: 3mm 0; }
        .ppl-doctor { text-align: center; line-height: 1.35; }
        .ppl-doctor .small { font-weight: 700; font-size: 9pt; }
        .ppl-doctor .name { font-weight: 700; font-size: 16pt; margin-top: 1mm; letter-spacing: 0.5px; }
        .ppl-doctor .url { font-size: 9pt; margin-top: 0.5mm; color: #444; }
        .ppl-swash { display: block; width: 120mm; height: auto; margin: 2mm auto; }
        .ppl-patient { font-size: 10pt; line-height: 1.7; }
        .ppl-patient-row { display: flex; justify-content: space-between; gap: 6mm; }
       .ppl-title { text-align: center; margin: 8mm 0 6mm; }
       .ppl-title .sub { font-size: 9pt; color: #555; }
       .ppl-title .main { font-weight: 700; font-size: 18pt; line-height: 1.25; margin-top: 2mm; letter-spacing: 0.2pt; }
        .ppl-table { width: 100%; border-collapse: collapse; margin-top: 2mm; }
        .ppl-table .ppl-label {
          width: 48mm; vertical-align: top; padding: 3mm 4mm 3mm 0;
          font-weight: 700; border-bottom: 0.3pt solid #ccc; line-height: 1.5;
        }
        .ppl-table .ppl-value {
          vertical-align: top; padding: 3mm 4mm; white-space: pre-wrap;
          word-break: break-word; border-bottom: 0.3pt solid #ccc; line-height: 1.5;
        }
        .ppl-section {
          padding: 3mm 0 1mm; font-weight: 700; font-size: 10pt;
          border-bottom: 0.5pt solid #000;
        }
        .ppl-subsection {
          padding: 2mm 0 1mm; font-weight: 700; font-size: 9.5pt;
          background: #f0f0f0; color: #000;
        }
        .ppl-side { width: 100%; border-collapse: collapse; }
        .ppl-side-cell { width: 50%; vertical-align: top; padding-right: 4mm; }
        .ppl-footer { margin-top: 10mm; display: flex; justify-content: space-between; align-items: flex-end; font-size: 10pt; gap: 6mm; }
        .ppl-sign-line { border-bottom: 0.5pt solid #000; min-width: 55mm; height: 6mm; }
        .ppl-sign-caption { font-size: 8pt; color: #555; text-align: center; }
        .ppl-consent {
          margin-top: 8mm; padding-top: 4mm; border-top: 0.5pt solid #000;
          font-size: 8.5pt; line-height: 1.4;
        }
        .ppl-consent h4 { text-align: center; font-size: 9.5pt; margin: 0 0 2mm; text-transform: uppercase; }
        .ppl-consent .sig-row {
          display: flex; justify-content: space-between; margin-top: 5mm;
          gap: 6mm; font-size: 9pt;
        }
        .ppl-page-break { page-break-after: always; }
        /* Отдельные листы в конце протокола (согласие, разъяснение результатов) */
        .ppl-extra-sheet { page-break-before: always; break-before: page; }
        .ppl-extra-sheet .ppl-consent {
          margin-top: 0; padding-top: 0; border-top: none;
          break-before: auto; page-break-before: auto;
        }

        /* Avoid breaking inside critical blocks (applies on screen + print) */
        .ppl-table tr,
        .ppl-footer,
        .ppl-consent { break-inside: avoid; page-break-inside: avoid; }
        .ppl-table tr.ppl-long { break-inside: auto; page-break-inside: auto; }

        @media print {
          .no-print { display: none !important; }
          html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
          @page {
            size: A4;
            margin: 15mm 15mm 18mm 15mm;
            @bottom-right {
              content: "Страница " counter(page) " из " counter(pages);
              font-family: Arial, sans-serif;
              font-size: 8pt;
              color: #555;
            }
          }
          .print-page {
            padding: 0 !important;
            margin: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            min-height: 0 !important;
            box-shadow: none !important;
            box-sizing: border-box !important;
          }
          .ppl-section, .ppl-subsection { page-break-after: avoid; break-after: avoid; }
          .ppl-table { width: 100% !important; table-layout: fixed; }
          .ppl-table tr { page-break-inside: avoid; break-inside: avoid; }
          .ppl-table tr.ppl-long { page-break-inside: auto; break-inside: auto; }
          .ppl-footer, .ppl-consent { page-break-inside: avoid; break-inside: avoid; break-before: avoid; }
          .ppl-extra-sheet { break-before: page; page-break-before: always; }
          .ppl-extra-sheet .ppl-consent { break-before: auto; page-break-before: auto; }
          p, td, li { orphans: 3; widows: 3; word-wrap: break-word; overflow-wrap: break-word; }
        }

      `}</style>


      <div className="print-page">
        {/* HEADER */}
        <div className="ppl-header">
          <img src="/mca-logo.png" alt="МЦА" className="logo" />
          <div className="info">
            <div className="ppl-brand">Международный центр андрологии</div>
            <div className="ppl-org">ООО «Профессиональный медицинский центр»</div>
            <div className="ppl-addr-row">
              <span>127486 г. Москва, Коровинское шоссе д. 9, корп. 2</span>
              <span>+7 (495) 303-00-00 / +7 (926) 303-01-11</span>
            </div>
          </div>
        </div>

        <hr className="ppl-hr-thin" />

        {/* DOCTOR */}
        <div className="ppl-doctor">
          <div className="small">Член-корреспондент РАЕН</div>
          <div className="small">профессор, доктор медицинских наук, врач высшей категории</div>
          <div className="name">ТАРУСИН ДМИТРИЙ ИГОРЕВИЧ</div>
          <div className="url">tarusin.pro</div>
        </div>

        <img src="/mca-swash.png" alt="" className="ppl-swash" />

        <hr className="ppl-hr-thick" />

        {/* PATIENT */}
        <div className="ppl-patient">
          <div className="ppl-patient-row">
            <span><strong>№ медицинской карты:</strong> {visit.patient?.history_number || "—"}</span>
            <span><strong>Дата:</strong> {format(visitDate, "dd MMMM yyyy", { locale: ru })} г.</span>
          </div>
          <div><strong>ФИО:</strong> {visit.patient?.full_name || "—"}</div>
          <div className="ppl-patient-row">
            <span>
              <strong>Дата рождения:</strong>{" "}
              {visit.patient?.birth_date ? format(new Date(visit.patient.birth_date), "dd.MM.yyyy") : "—"}
            </span>
            <span><strong>Возраст:</strong> {calcAgeText(visit.patient?.birth_date, visitDate) || "—"}</span>
          </div>
        </div>

        {/* TITLE */}
        <div className="ppl-title">
          {visit.protocol_type !== "ambulatory_surgery" && <div className="sub">Протокол медицинского осмотра</div>}
          <div className="main">{(() => {
            const base = def?.title || visit.protocol_type;
            if (visit.protocol_type === "postop_day7" || visit.protocol_type === "postop_day3") {
              const n = (visit.protocol_data as any)?.day_number;
              if (typeof n === "number" && n >= 0) {
                return `Контрольный осмотр на ${n} сутки после операции`;
              }
            }
            return base;
          })()}</div>
        </div>

        {/* BODY */}
        <ProtocolBody visit={visit} />

        {/* FOOTER */}
        <div className="ppl-footer">
          <div>
            <div>Врач — профессор, д.м.н.</div>
            <div><strong>Тарусин Дмитрий Игоревич</strong></div>
          </div>
          <div>
            <div className="ppl-sign-line" />
            <div className="ppl-sign-caption">подпись</div>
          </div>
        </div>

      </div>

      {/* CONSENT — отдельный лист, печатается если врач включил тумблер в форме визита */}
      {(visit.protocol_data as any)?.include_consent === true && (
        <div className="print-page ppl-extra-sheet">
          <ConsentBlock patient={visit.patient} />
        </div>
      )}

      {/* РАЗЪЯСНЕНИЕ РЕЗУЛЬТАТОВ ВИЗИТА — по запросу, отдельным листом в конце */}
      {showUnderstanding && (
        <div className="print-page ppl-extra-sheet">
          <VisitUnderstandingBlock patient={visit.patient} visitDate={visit.visit_date} />
        </div>
      )}

    </>
  );
}

const UNDERSTANDING_TEXT =
  "Мне, законному представителю пациента, (пациенту) разъяснены профессором Тарусиным Д.И. причины возникновения заболевания, стадия его развития, методы обследования и его результаты, тактика дальнейшего обследования, варианты лечения, как консервативного и комбинированного, так и оперативного, так и — при необходимости — оперативного. Мне понятны полученные назначения, рекомендации, режим, график контрольных обследований и необходимость реабилитации. Если обсуждалось оперативное лечение — мне понятны методы, потенциальные риски как самой операции, так и отказа от её выполнения. На момент окончания консультации у меня не осталось неуточнённых вопросов, мне понятны результаты визита.";

function VisitUnderstandingBlock({
  patient,
  visitDate,
}: {
  patient: VisitForPrint["patient"];
  visitDate: string;
}) {
  const fio = patient?.full_name || "";
  const dob = patient?.birth_date ? format(new Date(patient.birth_date), "dd.MM.yyyy") : "";
  const dateStr = visitDate ? format(new Date(visitDate), "dd.MM.yyyy") : "";

  return (
    <div className="ppl-consent">
      <h4>Разъяснение результатов визита</h4>
      <p style={{ margin: "0 0 2mm" }}>
        Пациент: <strong>{fio || <Blank w="80mm" />}</strong>, дата рождения:{" "}
        <strong>{dob || <Blank w="30mm" />}</strong>
      </p>
      <p style={{ margin: "0 0 2mm" }}>
        Дата визита: <strong>{dateStr || <Blank w="30mm" />}</strong>
      </p>
      <p style={{ margin: "0 0 4mm", textAlign: "justify" }}>«{UNDERSTANDING_TEXT}»</p>
      <div className="sig-row">
        <span>
          Законный представитель (пациент): <Blank w="50mm" />{" "}
          <span style={{ fontSize: "8pt", color: "#555" }}>(подпись)</span>
        </span>
        <span>
          Дата: <Blank w="35mm" />
        </span>
      </div>
      <div className="sig-row">
        <span>
          Врач — профессор, д.м.н. Тарусин Д.И.: <Blank w="45mm" />{" "}
          <span style={{ fontSize: "8pt", color: "#555" }}>(подпись)</span>
        </span>
      </div>
    </div>
  );
}
