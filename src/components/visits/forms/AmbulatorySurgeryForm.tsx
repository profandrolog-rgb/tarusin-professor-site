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
