import { describe, expect, it } from "vitest";
import { agreement, compareLabels, compareYesNo, editBadge } from "@/lib/checkers/verdict";

describe("сведение оценок Snap и Jev", () => {
  it("обе >= 0.5 — общий бейдж", () => {
    expect(editBadge("meaning", 0.9, 0.5)).toBe("Snap и Jev: меняет мед. смысл");
    expect(editBadge("voice", 0.7, 0.99)).toBe("Snap и Jev: теряется ваш голос");
  });
  it("одна >= 0.5, другая < 0.5 — мнения разошлись", () => {
    expect(editBadge("meaning", 0.9, 0.1)).toBe("Мнения разошлись: мед. смысл");
    expect(editBadge("voice", 0.49, 0.5)).toBe("Мнения разошлись: ваш голос");
  });
  it("ответила одна — бейдж с её именем, только если она сказала «да»", () => {
    expect(editBadge("meaning", 0.8, null)).toBe("Snap: меняет мед. смысл");
    expect(editBadge("voice", null, 0.8)).toBe("Jev: теряется ваш голос");
    expect(editBadge("meaning", 0.2, null)).toBeNull();
    expect(editBadge("meaning", undefined, 0.2)).toBeNull();
  });
  it("обе < 0.5 или обе не ответили — бейджа нет", () => {
    expect(editBadge("meaning", 0.1, 0.4)).toBeNull();
    expect(editBadge("meaning", null, null)).toBeNull();
    expect(agreement(null, undefined)).toBeNull();
  });
  it("строки сравнения отмечают расхождение только при двух ответах", () => {
    expect(compareYesNo(0.9, 0.1)).toEqual({ text: "Snap: да; Jev: нет", split: true });
    expect(compareYesNo(0.9, null)).toEqual({ text: "Snap: да; Jev: нет ответа", split: false });
    expect(compareYesNo(0.1, 0.2)).toEqual({ text: "Snap: нет; Jev: нет", split: false });
    expect(compareLabels("срочно", "плановое").split).toBe(true);
    expect(compareLabels("срочно", "срочно").split).toBe(false);
    expect(compareLabels("срочно", null)).toEqual({ text: "Snap: срочно; Jev: нет ответа", split: false });
  });
});
