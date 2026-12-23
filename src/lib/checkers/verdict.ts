// Сведение оценок двух проверяющих моделей (Snap и Jev) в один вывод.
// Оценка — вероятность «да» 0..1; null — модель не ответила.

export type Score = number | null | undefined;
/** both — обе «да»; split — мнения разошлись; snap / jev — ответила и сказала «да» только одна. */
export type Agreement = "both" | "split" | "snap" | "jev" | null;

const has = (v: Score): v is number => typeof v === "number" && Number.isFinite(v);

export function agreement(snap: Score, jev: Score): Agreement {
  if (has(snap) && has(jev)) {
    const s = snap >= 0.5, j = jev >= 0.5;
    if (s && j) return "both";
    return s !== j ? "split" : null;
  }
  if (has(snap)) return snap >= 0.5 ? "snap" : null;
  if (has(jev)) return jev >= 0.5 ? "jev" : null;
  return null;
}

const NAME = { both: "Snap и Jev", snap: "Snap", jev: "Jev" } as const;

/** Подпись бейджа на карточке правки или null, если бейдж не нужен. */
export function editBadge(kind: "meaning" | "voice", snap: Score, jev: Score): string | null {
  const a = agreement(snap, jev);
  if (!a) return null;
  if (a === "split") return kind === "meaning" ? "Мнения разошлись: мед. смысл" : "Мнения разошлись: ваш голос";
  return `${NAME[a]}: ${kind === "meaning" ? "меняет мед. смысл" : "теряется ваш голос"}`;
}

const yesNo = (v: Score) => (has(v) ? (v >= 0.5 ? "да" : "нет") : "нет ответа");

/** Строка «Snap: да; Jev: нет» и признак расхождения (только когда ответили обе). */
export function compareYesNo(snap: Score, jev: Score): { text: string; split: boolean } {
  return { text: `Snap: ${yesNo(snap)}; Jev: ${yesNo(jev)}`, split: has(snap) && has(jev) && (snap >= 0.5) !== (jev >= 0.5) };
}

export function compareLabels(snap: string | null | undefined, jev: string | null | undefined): { text: string; split: boolean } {
  return { text: `Snap: ${snap ?? "нет ответа"}; Jev: ${jev ?? "нет ответа"}`, split: !!snap && !!jev && snap !== jev };
}
