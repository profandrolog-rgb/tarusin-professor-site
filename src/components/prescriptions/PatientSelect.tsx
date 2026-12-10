import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { format } from "date-fns";
import { toast } from "sonner";
import { Loader2, Plus, Search } from "lucide-react";
import { reportLoadError } from "@/lib/reportLoadError";

interface Patient {
  id: string;
  full_name: string;
  birth_date: string;
}

interface PatientSelectProps {
  selectedPatient: Patient | null;
  onSelect: (patient: Patient) => void;
}

export function PatientSelect({ selectedPatient, onSelect }: PatientSelectProps) {
  const [search, setSearch] = useState("");
  const [patients, setPatients] = useState<Patient[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newBirthDay, setNewBirthDay] = useState("");
  const [newBirthMonth, setNewBirthMonth] = useState("");
  const [newBirthYear, setNewBirthYear] = useState("");
  const [creatingPatient, setCreatingPatient] = useState(false);

  useEffect(() => {
    if (search.length >= 2) {
      let stale = false;
      const fetchPatients = async () => {
        const { data, error } = await supabase
          .from("patients")
          .select("id, full_name, birth_date")
          .ilike("full_name", `%${search}%`)
          .limit(10);
        if (stale) return; // ответ на прежний текст поиска пришёл позже нового
        if (error) {
          // Сбой связи — не «пациент не найден»: иначе врач создаёт дубль карточки.
          toast.error("Поиск пациентов не прошёл, повторите ввод", { description: error.message });
          setShowDropdown(false);
          return;
        }
        setPatients(data || []);
        setShowDropdown(true);
      };
      const t = setTimeout(fetchPatients, 250);
      return () => { stale = true; clearTimeout(t); };
    } else {
      setPatients([]);
      setShowDropdown(false);
    }
  }, [search]);

  const handleCreatePatient = async () => {
    const day = parseInt(newBirthDay, 10);
    const month = parseInt(newBirthMonth, 10);
    const year = parseInt(newBirthYear, 10);
    const currentYear = new Date().getFullYear();
    const valid =
      newName &&
      day >= 1 && day <= 31 &&
      month >= 1 && month <= 12 &&
      year >= 1920 && year <= currentYear;
    if (!valid) return;
    const birthDate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    setCreatingPatient(true);
    const { data, error } = await supabase
      .from("patients")
      .insert({ full_name: newName.trim(), birth_date: birthDate })
      .select("id, full_name, birth_date")
      .maybeSingle();
    setCreatingPatient(false);
    if (error) {
      console.error("[PatientSelect] insert error", error);
      toast.error("Не удалось создать пациента", { description: error.message });
      return;
    }
    // Fallback: если RLS-select после insert вернул пусто — ищем по ФИО+ДР
    let patient = data as Patient | null;
    if (!patient) {
      const { data: found, error: loadErr1 } = await supabase
        .from("patients")
        .select("id, full_name, birth_date")
        .eq("full_name", newName.trim())
        .eq("birth_date", birthDate)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (loadErr1) reportLoadError("patients", loadErr1);
      patient = (found as Patient | null) ?? null;
    }
    if (!patient) {
      toast.error("Пациент создан, но не удалось его прочитать. Обновите список и выберите вручную.");
      return;
    }
    onSelect(patient);
    setIsCreating(false);
    setNewName("");
    setNewBirthDay("");
    setNewBirthMonth("");
    setNewBirthYear("");
    setSearch("");
    toast.success("Пациент создан");
  };

  if (selectedPatient) {
    return (
      <div className="border rounded-lg p-4 bg-secondary/30">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-medium">{selectedPatient.full_name}</p>
            <p className="text-sm text-muted-foreground">
              Дата рождения: {format(new Date(selectedPatient.birth_date), "dd.MM.yyyy")}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => { onSelect(null as any); setSearch(""); }}>
            Изменить
          </Button>
        </div>
      </div>
    );
  }

  if (isCreating) {
    const day = parseInt(newBirthDay, 10);
    const month = parseInt(newBirthMonth, 10);
    const year = parseInt(newBirthYear, 10);
    const currentYear = new Date().getFullYear();
    const birthValid =
      day >= 1 && day <= 31 &&
      month >= 1 && month <= 12 &&
      year >= 1920 && year <= currentYear;

    return (
      <div className="border rounded-lg p-4 space-y-4">
        <h4 className="font-medium">Новый пациент</h4>
        <div className="space-y-2">
          <Label>ФИО пациента</Label>
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Иванов Иван Иванович" />
        </div>
        <div className="space-y-2">
          <Label>Дата рождения</Label>
          <div className="flex gap-2 items-center">
            <Input
              inputMode="numeric"
              maxLength={2}
              value={newBirthDay}
              onChange={(e) => setNewBirthDay(e.target.value.replace(/\D/g, ""))}
              placeholder="ДД"
              className="w-20 text-center"
            />
            <span className="text-muted-foreground">.</span>
            <Input
              inputMode="numeric"
              maxLength={2}
              value={newBirthMonth}
              onChange={(e) => setNewBirthMonth(e.target.value.replace(/\D/g, ""))}
              placeholder="ММ"
              className="w-20 text-center"
            />
            <span className="text-muted-foreground">.</span>
            <Input
              inputMode="numeric"
              maxLength={4}
              value={newBirthYear}
              onChange={(e) => setNewBirthYear(e.target.value.replace(/\D/g, ""))}
              placeholder="ГГГГ"
              className="w-28 text-center"
            />
          </div>
        </div>
        <div className="flex gap-2">
          <Button onClick={handleCreatePatient} disabled={!newName || !birthValid || creatingPatient}>
            {creatingPatient ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
            Создать
          </Button>
          <Button variant="outline" onClick={() => setIsCreating(false)}>Отмена</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2 relative">
      <Label>Пациент</Label>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по ФИО (минимум 2 символа)..."
            className="pl-9"
          />
          {showDropdown && patients.length > 0 && (
            <div className="absolute z-[80] w-full mt-1 bg-background border rounded-md shadow-lg max-h-60 overflow-auto">
              {patients.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="w-full text-left px-4 py-2 hover:bg-secondary/50 transition-colors"
                  onMouseDown={(e) => { e.preventDefault(); onSelect(p); setShowDropdown(false); setSearch(""); }}
                >
                  <span className="font-medium">{p.full_name}</span>
                  <span className="text-sm text-muted-foreground ml-2">
                    ({format(new Date(p.birth_date), "dd.MM.yyyy")})
                  </span>
                </button>
              ))}
            </div>
          )}
          {showDropdown && patients.length === 0 && search.length >= 2 && (
            <div className="absolute z-[80] w-full mt-1 bg-background border rounded-md shadow-lg p-4 text-center text-muted-foreground">
              Пациент не найден
            </div>
          )}
        </div>
        <Button variant="outline" onClick={() => setIsCreating(true)}>
          <Plus className="h-4 w-4 mr-1" /> Новый
        </Button>
      </div>
    </div>
  );
}
