import { cloneElement, isValidElement, ReactElement } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProtocolType } from "@/lib/visits/protocolTypes";
import { UltrashortForm } from "./forms/UltrashortForm";
import { PostOpDay3Form } from "./forms/PostOpDay3Form";
import { PostOpDay7Form } from "./forms/PostOpDay7Form";
import { PrimaryShortForm } from "./forms/PrimaryShortForm";
import { RepeatWithLabsForm } from "./forms/RepeatWithLabsForm";
import { UziReproductiveForm, UziUrinaryForm, UziBladderForm, DynamicWithUziForm, RepeatWithUziForm } from "./forms/UziForms";
import { GenericFieldsForm } from "./forms/GenericFieldsForm";
import { OnlineConsultForm } from "./forms/OnlineConsultForm";
import { PeptideProgramForm } from "./forms/PeptideProgramForm";
import { GirlUrologyForm } from "./forms/GirlUrologyForm";
import { AbdominalUziForm } from "./forms/AbdominalUziForm";
import { PostopDressingForm } from "./forms/PostopDressingForm";
import { AmbulatorySurgeryForm } from "./forms/AmbulatorySurgeryForm";
import { PhysioSessionForm } from "./forms/PhysioSessionForm";
import { AbdominalUziSection } from "./sections/AbdominalUziSection";
import { VoidingDiarySection } from "./sections/VoidingDiarySection";
import {
  SmartTemplatesProvider,
  FillStandardButton,
  OperationTemplateBanner,
} from "./SmartTemplates";
import { DiagnosisRecommendationsPicker } from "./DiagnosisRecommendationsPicker";
import { ExtraUziMpsSection } from "./sections/ExtraUziMps";
import { ExtraUziKidneysSection, ExtraUziResidualSection } from "./sections/ExtraUziBlocks";
import { CycleContextSection, CycleContextData } from "./sections/CycleContext";
import { AdditionalNotesField } from "./AdditionalNotesField";
import { VisitNotesField } from "./VisitNotesField";
import { OperationHistoryBanner } from "./OperationHistoryBanner";
import { SurgeryReferralDialog } from "./SurgeryReferralDialog";
import { AnthroPatientContext, inferSex } from "./sections/whoAnthro";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";


interface Props {
  type: ProtocolType;
  data: any;
  onChange: (data: any) => void;
  birthDate?: string | null;
  patientSex?: "M" | "F" | null;
  patientId?: string | null;
  patientName?: string | null;
  currentVisitId?: string | null;
  visitDate?: string | null;
}

import { MetabolicMapChecklistDialog } from "@/components/metabolic/MetabolicMapChecklistDialog";

export function ProtocolForm({ type, data, onChange, birthDate, patientSex, patientId, patientName, currentVisitId, visitDate }: Props) {
  const [chosenSex, setChosenSex] = useState<"M" | "F" | null>(null);
  const patch = (p: any) => onChange({ ...(data || {}), ...p });
  const patchCycle = (p: Partial<CycleContextData>) => patch(p);
  const includeConsent = (data?.include_consent as boolean) === true;

  const historyProps = { patientId, currentVisitId };

  if (type === "physio_session") {
    return <PhysioSessionForm data={data || {}} onChange={patch} patientName={patientName} birthDate={birthDate} visitDate={visitDate} />;
  }

  if (type === "postop_dressing") {
    return <div className="space-y-4">
      <OperationHistoryBanner patientName={patientName} birthDate={birthDate} patientId={patientId}
        currentVisitId={currentVisitId} currentName={data?.operation_name || ""} currentDate={data?.operation_date || ""}
        onApply={patch} />
      <PostopDressingForm data={data || {}} onChange={patch} />
    </div>;
  }

  if (type === "ambulatory_surgery") {
    return <AmbulatorySurgeryForm data={data || {}} onChange={patch} patientName={patientName} birthDate={birthDate} visitDate={visitDate} />;
  }

  const renderForm = () => {
    switch (type) {
      case "ultrashort":
        return <UltrashortForm data={data || {}} onChange={patch} {...historyProps} />;
      case "postop_day3":
        return <PostOpDay3Form data={data || {}} onChange={patch} visitDate={visitDate} {...historyProps} />;
      case "postop_day7":
        return <PostOpDay7Form data={data || {}} onChange={patch} visitDate={visitDate} {...historyProps} />;
      case "primary_short":
        return <PrimaryShortForm data={data || {}} onChange={patch} birthDate={birthDate} {...historyProps} />;
      case "repeat_with_labs":
        return <RepeatWithLabsForm data={data || {}} onChange={patch} {...historyProps} />;
      case "uzi_reproductive":
        return <UziReproductiveForm data={data || {}} onChange={patch} {...historyProps} />;
      case "uzi_urinary":
        return <UziUrinaryForm data={data || {}} onChange={patch} {...historyProps} />;
      case "uzi_bladder":
        return <UziBladderForm data={data || {}} onChange={patch} />;

      case "dynamic_with_uzi":
        return <DynamicWithUziForm data={data || {}} onChange={patch} birthDate={birthDate} {...historyProps} />;
      case "repeat_with_uzi":
        return <RepeatWithUziForm data={data || {}} onChange={patch} birthDate={birthDate} {...historyProps} />;
      case "online_consult":
        return <OnlineConsultForm data={data || {}} onChange={patch} {...historyProps} />;
      case "peptide_program":
        return <PeptideProgramForm data={data || {}} onChange={patch} {...historyProps} />;
      case "uzi_abdominal":
        return <AbdominalUziForm data={data || {}} onChange={patch} {...historyProps} />;
      case "girl_urology":
        return <GirlUrologyForm data={data || {}} onChange={patch} {...historyProps} />;


      default:
        return <GenericFieldsForm data={data || {}} onChange={patch} />;
    }
  };

  const anthroSex = chosenSex ?? patientSex ?? inferSex(patientName, type);
  const anthroSource = chosenSex || patientSex ? "card" : anthroSex ? "guess" : null;
  const setAnthroSex = (s: "M" | "F") => {
    setChosenSex(s);
    if (patientId) supabase.from("patients").update({ sex: s }).eq("id", patientId)
      .then(({ error }) => { if (error) console.warn("[who] sex save failed:", error.message); });
  };

  return (
    <AnthroPatientContext.Provider value={{ birthDate, sex: anthroSex, visitDate, sexSource: anthroSource, setSex: setAnthroSex }}>
    <SmartTemplatesProvider protocolType={type} data={data} onChange={patch}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="text-xs text-muted-foreground">
            ⚡ — вставить стандартный текст в поле. Все шаблоны редактируемы.
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <DiagnosisRecommendationsPicker
              value={(data?.recommendations as string) || ""}
              onApply={(next) => patch({ recommendations: next })}
            />
            <SurgeryReferralDialog
              patientId={patientId}
              patientName={patientName}
              birthDate={birthDate}
              visitId={currentVisitId}
              protocolData={data}
            />
            <FillStandardButton />
          </div>
        </div>

        <OperationTemplateBanner />
        {/* Послеоперационные и повторные визиты: подтянуть операцию из журнала */}
        {["postop_day3", "postop_day7", "repeat_with_labs", "repeat_with_uzi", "dynamic_with_uzi", "ultrashort"].includes(type) ? (
          <OperationHistoryBanner
            patientName={patientName}
            birthDate={birthDate}
            patientId={patientId}
            currentVisitId={currentVisitId}
            currentName={data?.operation_name || ""}
            currentDate={data?.operation_date || ""}
            onApply={(p) => patch(p)}
          />
        ) : null}
        {patientSex === "F" ? (
          <CycleContextSection
            data={{
              cycle_mode: data?.cycle_mode,
              repro_status: data?.repro_status,
              cycle_phase: data?.cycle_phase,
              cycle_day: data?.cycle_day,
              last_period_date: data?.last_period_date,
              cycle_length: data?.cycle_length,
              cycle_note: data?.cycle_note,
            }}
            onChange={patchCycle}
          />
        ) : null}
        {type === "uzi_abdominal" ? renderForm() : (
          <Tabs defaultValue="main">
            <TabsList className="h-auto flex-wrap">
              <TabsTrigger value="main">Основной протокол</TabsTrigger>
              <TabsTrigger value="abdominal">УЗИ брюшной полости</TabsTrigger>
            </TabsList>
            <TabsContent value="main" forceMount className="data-[state=inactive]:hidden">{renderForm()}</TabsContent>
            <TabsContent value="abdominal" forceMount className="data-[state=inactive]:hidden">
              <AbdominalUziSection
                data={data?.abdominal_uzi}
                onChange={(v) => patch({ abdominal_uzi: v })}
              />
            </TabsContent>
          </Tabs>
        )}
        {/* Универсальный опциональный блок УЗДГ органов МПС */}
        {!["uzi_reproductive", "uzi_urinary", "uzi_bladder", "dynamic_with_uzi", "repeat_with_uzi", "girl_urology"].includes(type) ? (
          <ExtraUziMpsSection
            data={data?.extra_uzi_mps}
            onChange={(p) => patch({ extra_uzi_mps: { ...(data?.extra_uzi_mps || {}), ...p } })}
          />
        ) : null}

        {/* Опциональные УЗИ-блоки: почки и мочевой пузырь, остаточная моча.
            Доступны во всех протоколах, кроме осмотров на 3-и и 7-е сутки. */}
        {!["postop_day3", "postop_day7", "uzi_urinary", "uzi_bladder"].includes(type) ? (
          <>
            <ExtraUziKidneysSection
              data={data?.extra_uzi_kidneys}
              onChange={(p) => patch({ extra_uzi_kidneys: { ...(data?.extra_uzi_kidneys || {}), ...p } })}
            />
            <ExtraUziResidualSection
              data={data?.extra_uzi_residual}
              onChange={(p) => patch({ extra_uzi_residual: { ...(data?.extra_uzi_residual || {}), ...p } })}
            />
          </>
        ) : null}

        {/* Дневник ритма микций — во всех протоколах, по желанию */}
        <VoidingDiarySection data={data?.voiding_diary} onChange={(v) => patch({ voiding_diary: v })} />

        {/* Универсальное поле «Дополнительно» — во всех протоколах */}
        <AdditionalNotesField
          value={data?.additional_notes || ""}
          onChange={(v) => patch({ additional_notes: v })}
        />
        {/* Печать таблиц анализов */}
        <div className="rounded-md border border-dashed bg-muted/20 px-3 py-2 space-y-2">
          <label className="flex items-start gap-2 cursor-pointer text-sm">
            <Checkbox
              checked={data?.print_labs_table !== false}
              onCheckedChange={(v) => patch({ print_labs_table: v === true })}
              className="mt-0.5"
            />
            <span>
              Печатать таблицу распознанных анализов в конце заключения
            </span>
          </label>
          <label className="flex items-start gap-2 cursor-pointer text-sm">
            <Checkbox
              checked={data?.print_labs_dynamics !== false}
              onCheckedChange={(v) => patch({ print_labs_dynamics: v === true })}
              className="mt-0.5"
            />
            <span>
              Печатать динамику результатов (сравнение с предыдущими визитами)
            </span>
          </label>
        </div>


        {/* Личные заметки врача — НИКОГДА не печатаются */}
        <VisitNotesField
          value={data?.visit_notes || ""}
          onChange={(v) => patch({ visit_notes: v })}
        />



        {/* Бланк метаболической карты — выбор исследований и печать */}
        <div className="rounded-md border border-dashed bg-muted/20 px-3 py-2 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-sm">
            <div className="font-medium">🧬 Бланк метаболической карты</div>
            <div className="text-xs text-muted-foreground">
              Отметьте исследования для выдачи пациенту. Выбор сохраняется в визите.
            </div>
          </div>
          <MetabolicMapChecklistDialog
            patientName={patientName || ""}
            birthDate={birthDate}
            value={Array.isArray(data?.metabolic_map_checklist) ? data.metabolic_map_checklist : []}
            onChange={(codes) => patch({ metabolic_map_checklist: codes })}
          />
        </div>

        {/* Переключатель информированного согласия — по умолчанию выключено */}
        <div className="rounded-md border border-dashed bg-muted/20 px-3 py-2">
          <label className="flex items-start gap-2 cursor-pointer text-sm">
            <Checkbox
              checked={includeConsent}
              onCheckedChange={(v) => patch({ include_consent: v === true })}
              className="mt-0.5"
            />
            <span>
              Печатать блок «Информированное добровольное согласие» в конце бланка
              <span className="block text-xs text-muted-foreground mt-0.5">
                По умолчанию не печатается. Включите, если для этого визита нужно приложить согласие к протоколу.
              </span>
            </span>
          </label>
        </div>

        {/* Лист «Разъяснение результатов визита» — по умолчанию выключен */}
        <div className="rounded-md border border-dashed bg-muted/20 px-3 py-2">
          <label className="flex items-start gap-2 cursor-pointer text-sm">
            <Checkbox
              checked={(data?.include_understanding as boolean) === true}
              onCheckedChange={(v) => patch({ include_understanding: v === true })}
              className="mt-0.5"
            />
            <span>
              Печатать лист «Разъяснение результатов визита» (согласование назначений)
              <span className="block text-xs text-muted-foreground mt-0.5">
                По умолчанию не печатается. Можно также включить на странице печати.
              </span>
            </span>
          </label>
        </div>
      </div>
    </SmartTemplatesProvider>
    </AnthroPatientContext.Provider>
  );
}
