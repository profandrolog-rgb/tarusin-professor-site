import { supabase } from "@/integrations/supabase/client";
import type { GroupableLab } from "./recognizedLabs";
import { rowsOrThrow, withRetry } from "@/lib/loadResult";

export interface VisitLabRow extends GroupableLab {
  id: string;
  patient_id: string | null;
}

const FIELDS =
  "id, patient_id, test_group, test_name, value, unit, reference_min, reference_max, test_date, needs_review, source_document";

/**
 * Labs of a visit in recognition order plus the patient's other results (for comparison by date).
 * Сбой запроса — исключение (после повторов), а не пустой список: иначе анализы
 * молча пропадали из протокола, печати и предпросмотра.
 */
export async function fetchVisitLabs(visitId: string): Promise<{ labs: VisitLabRow[]; previous: VisitLabRow[] }> {
  const labs = await withRetry(async () =>
    rowsOrThrow(
      (await supabase
        .from("lab_results")
        .select(FIELDS)
        .eq("visit_id", visitId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })) as any,
      "Анализы визита",
    ) as VisitLabRow[],
  );
  const patientId = labs.find((r) => r.patient_id)?.patient_id;
  if (!patientId) return { labs, previous: [] };
  const prev = await withRetry(async () =>
    rowsOrThrow(
      (await supabase
        .from("lab_results")
        .select(FIELDS)
        .eq("patient_id", patientId)
        .or(`visit_id.is.null,visit_id.neq.${visitId}`)
        .order("created_at", { ascending: false })
        .limit(1000)) as any,
      "Прежние анализы пациента",
    ) as VisitLabRow[],
  );
  return { labs, previous: prev.reverse() };
}
