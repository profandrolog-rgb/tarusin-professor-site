import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { catalogLatin, isLatinRx, pickCacheHit, pickMedicationLatin } from "./logic.ts";

Deno.test("каталог: кириллический INN не попадает в Rp", () => {
  assertEquals(catalogLatin("ибупрофен"), "");
  assertEquals(catalogLatin("Ibuprofenum"), "Ibuprofenum");
  assertEquals(catalogLatin("Ibuprofen ибупрофен"), "");
  assertEquals(catalogLatin(null), "");
});

Deno.test("кэш: кириллическая латынь пропускается", () => {
  const rows = [
    { medication_name: "ибупрофен", latin_name: "Ибупрофен" },
    { medication_name: "ибупрофен форте", latin_name: "Tabulettas Ibuprofeni 0,4" },
  ];
  assertEquals(pickCacheHit(rows, "ибупрофен")?.latin_name, "Tabulettas Ibuprofeni 0,4");
  assertEquals(pickCacheHit([rows[0]], "ибупрофен"), undefined);
});

Deno.test("medications: точное однозначное совпадение даёт латынь", () => {
  const rows = [
    { trade_name: "Парацетамол", latin_name: "Paracetamolum" },
    { trade_name: "Парацетамол", latin_name: "Paracetamolum" },
    { trade_name: "Парацетамол Экстра", latin_name: "Other" },
  ];
  assertEquals(pickMedicationLatin(rows, "парацетамол"), "Paracetamolum");
});

Deno.test("medications: неоднозначность или кириллица — нет ответа", () => {
  assertEquals(pickMedicationLatin([
    { trade_name: "Ибупрофен", latin_name: "Ibuprofenum" },
    { trade_name: "Ибупрофен", latin_name: "Ibuprophenum" },
  ], "ибупрофен"), null);
  assertEquals(pickMedicationLatin([{ trade_name: "Х", latin_name: "икс" }], "х"), null);
  assertEquals(pickMedicationLatin([{ trade_name: "Ибупрофен форте", latin_name: "Ibuprofenum" }], "ибупрофен"), null);
});

Deno.test("isLatinRx", () => {
  assert(isLatinRx("Capsulas Omeprazoli 0,02"));
  assert(!isLatinRx(""));
  assert(!isLatinRx("0,4"));
});
