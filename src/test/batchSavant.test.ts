import { describe, expect, it } from "vitest";
import { SAVANT_MODEL, batchLaunch, lastSnapCheck } from "@/lib/cabinet/batchSavant";

describe("пакетный анализ: Savant только для обезличенных документов", () => {
  it("«Как сейчас» без отметки не передаёт ни модель, ни флаг", () => {
    expect(batchLaunch("default", false)).toEqual({ insert: {}, body: {} });
  });
  it("Savant без отметки не попадает в запись и флаг не уходит", () => {
    expect(batchLaunch("savant", false)).toEqual({ insert: {}, body: {} });
  });
  it("Savant с отметкой передаёт модель и флаг", () => {
    expect(batchLaunch("savant", true)).toEqual({ insert: { model: SAVANT_MODEL }, body: { deidentified: true } });
  });
  it("отметка без выбора Savant передаёт только флаг", () => {
    expect(batchLaunch("default", true)).toEqual({ insert: {}, body: { deidentified: true } });
  });
  it("из журнала берётся последняя запись snap_check", () => {
    expect(lastSnapCheck([{ stage: "snap_check", ok: false }, { stage: "final_done" }, { stage: "snap_check", ok: true }])?.ok).toBe(true);
    expect(lastSnapCheck([{ stage: "final_done" }])).toBeNull();
    expect(lastSnapCheck(null)).toBeNull();
  });
});
