import { describe, it, expect } from "vitest";
import { neutralizeCsvCell } from "./csvSafe";
describe("neutralizeCsvCell", () => {
  it("prefixes formula starters", () => {
    expect(neutralizeCsvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(neutralizeCsvCell("@SUM")).toBe("'@SUM");
  });
  it("keeps plain text", () => expect(neutralizeCsvCell("Иванов")).toBe("Иванов"));
});
