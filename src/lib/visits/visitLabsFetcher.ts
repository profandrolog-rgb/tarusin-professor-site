import { supabase } from "@/integrations/supabase/client";
import type { GroupableLab } from "./recognizedLabs";

export interface VisitLabRow extends GroupableLab {
  id: string;
  patient_id: string | null;
}

const FIELDS =
  "id, patient_id, test_group, test_name, value, unit, reference_min, reference_max, test_date, needs_review, source_document";

/** Labs of a visit in recognition order plus the patient's other results (for comparison by date). */
export async function fetchVisitLabs(visitId: string): Promise<{ labs: VisitLabRow[]; previous: VisitLabRow[] }> {
  const { data } = await supabase
    .from("lab_results")
    .select(FIELDS)
    .eq("visit_id", visitId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  const labs = ((data as unknown) as VisitLabRow[]) || [];
  const patientId = labs.find((r) => r.patient_id)?.patient_id;
  if (!patientId) return { labs, previous: [] };
  const { data: prev } = await supabase
    .from("lab_results")
    .select(FIELDS)
    .eq("patient_id", patientId)
    .or(`visit_id.is.null,visit_id.neq.${visitId}`)
    .order("created_at", { ascending: false })
    .limit(1000);
  return { labs, previous: (((prev as unknown) as VisitLabRow[]) || []).reverse() };
}
