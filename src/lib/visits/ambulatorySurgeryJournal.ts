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
