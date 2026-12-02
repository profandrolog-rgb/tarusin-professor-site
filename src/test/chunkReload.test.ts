import { describe, it, expect } from "vitest";
import { isClinicalPath } from "@/lib/chunkReload";

describe("ошибка загрузки раздела", () => {
  it("в рабочих разделах врача вкладка не перезагружается принудительно", () => {
    expect(isClinicalPath("/admin/visits/123")).toBe(true);
    expect(isClinicalPath("/admin")).toBe(true);
    expect(isClinicalPath("/cabinet")).toBe(true);
    expect(isClinicalPath("/for-parents/fimoz")).toBe(false);
    expect(isClinicalPath("/administration-info")).toBe(false);
  });
});
