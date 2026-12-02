import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { FileDown } from "lucide-react";
import { Label } from "@/components/ui/label";
import { calcPostOpDay } from "@/lib/visits/nextVisit";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PostOpDay3Data } from "@/lib/visits/protocolSchemas";
import { SmartFieldLabel } from "../SmartTemplates";
import { ClinicalHistorySection } from "../sections/ClinicalHistorySection";


interface Props {
  data: PostOpDay3Data;
  onChange: (patch: Partial<PostOpDay3Data>) => void;
  patientId?: string | null;
  currentVisitId?: string | null;
  visitDate?: string | null;
}

export function PostOpDay3Form({ data, onChange, patientId, currentVisitId, visitDate }: Props) {
  // Сутки считаются от даты операции (день операции = 0), пока врач не ввёл число вручную.
  const autoDay = calcPostOpDay(visitDate, data.operation_date);
  useEffect(() => {
    if (!data.day_number_manual && autoDay !== undefined && autoDay !== data.day_number) {
      onChange({ day_number: autoDay });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoDay, data.day_number_manual]);
  const dayField = (
    <div className="space-y-1">
      <Label>Срок осмотра (сутки)</Label>
      <Input
        type="number"
        min={0}
        max={365}
        value={data.day_number ?? ""}
        onChange={(e) => {
          const v = parseInt(e.target.value, 10);
          onChange({ day_number: Number.isFinite(v) && v >= 0 ? v : undefined, day_number_manual: true });
        }}
      />
      {data.day_number_manual && autoDay !== undefined && autoDay !== data.day_number && (
        <button type="button" className="text-xs text-primary underline" onClick={() => onChange({ day_number: autoDay, day_number_manual: false })}>
          Пересчитать от даты операции ({autoDay})
        </button>
      )}
    </div>
  );
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button type="button" variant="outline" size="sm"
          onClick={() => window.dispatchEvent(new Event("visit:open-certificate"))}>
          <FileDown className="h-4 w-4 mr-1" />Справка
        </Button>
      </div>
      <ClinicalHistorySection
        data={data as any}
        onChange={(p) => onChange(p as any)}
        show={{ complaints: false }}
        rows={2}
        patientId={patientId}
        currentVisitId={currentVisitId}
      />
      <div className="grid md:grid-cols-3 gap-4">
        <div className="space-y-1">
          <Label>Название операции</Label>
          <Input value={data.operation_name || ""} onChange={(e) => onChange({ operation_name: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label>Дата операции</Label>
          <Input type="date" value={data.operation_date || ""} onChange={(e) => onChange({ operation_date: e.target.value })} />
        </div>
        {dayField}
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        <div className="space-y-1">
          <SmartFieldLabel value={data.temperature || ""} onSet={(v) => onChange({ temperature: v })}>Температура</SmartFieldLabel>
          <Input value={data.temperature || ""} onChange={(e) => onChange({ temperature: e.target.value })} />
        </div>
        <div className="space-y-1">
          <SmartFieldLabel value={data.pain || ""} onSet={(v) => onChange({ pain: v })}>Болевой синдром</SmartFieldLabel>
          <Input value={data.pain || ""} onChange={(e) => onChange({ pain: e.target.value })} />
        </div>
      </div>
      <div className="space-y-1">
        <SmartFieldLabel fieldKey="general_status">Общее состояние</SmartFieldLabel>
        <Textarea rows={2} value={data.general_status || ""} onChange={(e) => onChange({ general_status: e.target.value })} />
      </div>
      <div className="space-y-1">
        <SmartFieldLabel fieldKey="wound_status">Состояние раны</SmartFieldLabel>
        <Textarea rows={3} value={data.wound_status || ""} onChange={(e) => onChange({ wound_status: e.target.value })} />
      </div>
      <div className="space-y-1">
        <SmartFieldLabel value={data.dressing || ""} onSet={(v) => onChange({ dressing: v })}>Перевязка</SmartFieldLabel>
        <Textarea rows={2} value={data.dressing || ""} onChange={(e) => onChange({ dressing: e.target.value })} />
      </div>
      <div className="space-y-1">
        <SmartFieldLabel fieldKey="complaints">Жалобы</SmartFieldLabel>
        <Textarea rows={2} value={data.complaints || ""} onChange={(e) => onChange({ complaints: e.target.value })} />
      </div>
      <div className="space-y-1">
        <SmartFieldLabel fieldKey="uzi_express" value={data.uzi_express || ""} onSet={(v) => onChange({ uzi_express: v })}>УЗИ экспресс</SmartFieldLabel>
        <Textarea rows={3} value={data.uzi_express || ""} onChange={(e) => onChange({ uzi_express: e.target.value })} />
      </div>
      <div className="space-y-1">
        <SmartFieldLabel fieldKey="recommendations">Рекомендации</SmartFieldLabel>
        <Textarea rows={4} value={data.recommendations || ""} onChange={(e) => onChange({ recommendations: e.target.value })} />
      </div>
    </div>
  );
}
