import { describe, it, expect, beforeEach } from "vitest";
import { buildRxSheetsHtml, collectRxBlanksHtml } from "@/lib/prescriptions/printHtml";
import { pushPendingRxItems, popAllPendingRxItems, getPendingRxCount, type ParsedRxItem } from "@/lib/protocolBridge";

const rx = (name: string): ParsedRxItem => ({
  medication_latin_name: name, dosage_form: "tabulettae", dose: "", quantity: 1, frequency: "", duration: "",
});

describe("выписка нескольких рецептов", () => {
  beforeEach(() => localStorage.clear());

  it("в форму приходят сразу все выписанные рецепты пациента, а не по одному", () => {
    pushPendingRxItems(Array.from({ length: 10 }, (_, i) => rx(`Drug${i + 1}`)), "p1");
    const all = popAllPendingRxItems("p1");
    expect(all.map((i) => i.medication_latin_name)).toEqual(Array.from({ length: 10 }, (_, i) => `Drug${i + 1}`));
    expect(getPendingRxCount()).toBe(0);
  });

  it("рецепты другого пациента остаются в очереди", () => {
    pushPendingRxItems([rx("A"), rx("B")], "p1");
    pushPendingRxItems([rx("C")], "p2");
    expect(popAllPendingRxItems("p1").map((i) => i.medication_latin_name)).toEqual(["A", "B"]);
    expect(popAllPendingRxItems("p2").map((i) => i.medication_latin_name)).toEqual(["C"]);
  });

  it("в печать идут только отмеченные галочкой бланки, каждый на своём листе", () => {
    const html = buildRxSheetsHtml(["<b>1</b>", "<b>2</b>", "<b>3</b>"], [true, false, true]);
    expect(html).toBe('<div class="rx-sheet"><b>1</b></div><div class="rx-sheet"><b>3</b></div>');
  });

  it("без снятых галочек печатаются все бланки", () => {
    expect(buildRxSheetsHtml(["a", "b"], []).match(/rx-sheet/g)).toHaveLength(2);
  });

  it("печать берёт текст бланков из окна, включая скрытые при листании", () => {
    const box = document.createElement("div");
    box.innerHTML = '<div data-rx-blank="0" style="display:none"><i>исправлено</i></div><div data-rx-blank="1"><i>второй</i></div>';
    expect(collectRxBlanksHtml(box)).toEqual(["<i>исправлено</i>", "<i>второй</i>"]);
  });
});
