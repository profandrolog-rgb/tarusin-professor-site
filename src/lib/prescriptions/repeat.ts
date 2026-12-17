/**
 * Повтор рецепта из истории: исходный рецепт только читается, его поля
 * переносятся в форму, а сохранение формы создаёт новый рецепт.
 */
import { formatRxDoses, formatRxVolume } from "@/components/prescriptions/PrescriptionPrint";

export interface RepeatStandardItem {
  medication_latin_name: string;
  dosage_form: string;
  dose: string;
  quantity: number;
  frequency: string;
  duration: string;
}

export interface RepeatIngredient {
  ingredient_name: string;
  amount: string;
  unit: string;
}

export interface RepeatExtemporaneousFields {
  formType: string;
  ingredients: RepeatIngredient[];
  doses: string;
  totalVolume: string;
  signa: string;
}

const bySort = (a: any, b: any) => (a?.sort_order ?? 0) - (b?.sort_order ?? 0);

/** Препараты обычного рецепта → строки формы (в порядке бланка). */
export function standardRepeatItems(rows: any[] | null | undefined): RepeatStandardItem[] {
  return [...(rows ?? [])].sort(bySort).map((item) => ({
    medication_latin_name: item.medication_latin_name ?? "",
    dosage_form: item.dosage_form || "",
    dose: item.dose || "",
    quantity: item.quantity || 1,
    frequency: item.frequency || "",
    duration: item.duration || "",
  }));
}

/** Экстемпоральный рецепт и его ингредиенты → поля формы. */
export function extemporaneousRepeatFields(
  prescription: any,
  ingredientRows: any[] | null | undefined,
): RepeatExtemporaneousFields {
  const ingredients = [...(ingredientRows ?? [])].sort(bySort).map((i) => ({
    ingredient_name: i.ingredient_name ?? "",
    amount: i.amount ?? "",
    unit: i.unit ?? "",
  }));
  return {
    formType: prescription?.extemporaneous_form_type || "unguentum",
    ingredients: ingredients.length > 0 ? ingredients : [{ ingredient_name: "", amount: "", unit: "г" }],
    doses: formatRxDoses(prescription?.extemporaneous_doses),
    totalVolume: formatRxVolume(prescription?.extemporaneous_total_volume),
    signa: prescription?.signa || "",
  };
}

/** Подпись над формой: дата исходного рецепта без сдвига часового пояса. */
export function repeatBannerTitle(prescriptionDate: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(prescriptionDate ?? "");
  return m ? `Повтор рецепта от ${m[3]}.${m[2]}.${m[1]} — проверьте и сохраните` : "Повтор рецепта — проверьте и сохраните";
}
