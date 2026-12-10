import { describe, expect, it } from "vitest";
import { familyOf, pickSuccessor, type CatalogModel } from "../../supabase/functions/_shared/modelSuccessor";

const d = (s: string) => Math.floor(Date.parse(s) / 1000);
const NOW = d("2026-12-10");
const CATALOG: CatalogModel[] = [
  { id: "openai/gpt-5-mini", created: d("2025-08-07"), expiration: d("2026-12-11"), price: 0.25e-6 },
  { id: "openai/gpt-5", created: d("2025-08-07"), expiration: d("2026-12-11"), price: 1.25e-6 },
  { id: "openai/gpt-5.4-mini", created: d("2026-03-17"), price: 0.75e-6 },
  { id: "openai/gpt-5.1-codex-mini", created: d("2026-05-13"), price: 0.25e-6 },
  { id: "openai/gpt-5.5", created: d("2026-06-01"), price: 2e-6 },
  { id: "openai/gpt-5.6-cyber", created: d("2026-10-29"), price: 12.5e-6 },
  { id: "openai/gpt-6.2-sol", created: d("2026-11-17"), price: 2e-6 },
  { id: "google/gemini-3.8-flash", created: d("2026-09-02"), price: 0.83e-6 },
  { id: "google/gemini-3.5-flash-lite", created: d("2026-07-21"), price: 0.3e-6 },
  { id: "google/gemini-omni-1.2-flash", created: d("2026-11-05"), price: 1.5e-6 },
  { id: "google/gemini-3-flash-preview", created: d("2025-12-17"), price: 0.5e-6 },
  { id: "anthropic/claude-sonnet-5.5", created: d("2026-09-28"), price: 2e-6 },
  { id: "anthropic/claude-sonnet-5.5:batch", created: d("2026-09-28"), price: 1e-6 },
  { id: "anthropic/claude-opus-5.5", created: d("2026-09-22"), price: 4e-6 },
  { id: "claude-haiku-5-5", created: d("2026-10-07") },
  { id: "claude-sonnet-5-5", created: d("2026-09-28") },
];

describe("автозамена снимаемых моделей", () => {
  it("рабочая модель без даты снятия не меняется", () => {
    expect(pickSuccessor("google/gemini-3.8-flash", CATALOG, NOW)).toBeNull();
  });
  it("снимаемая gpt-5-mini → новейшая mini, не codex-mini", () => {
    expect(pickSuccessor("openai/gpt-5-mini", CATALOG, NOW)).toEqual({ to: "openai/gpt-5.4-mini", reason: "expiring" });
  });
  it("снимаемая gpt-5 → новейшая gpt без суффикса класса", () => {
    // gpt-6.2-sol имеет класс sol, gpt-5.6-cyber — cyber и в 10 раз дороже
    expect(pickSuccessor("openai/gpt-5", CATALOG, NOW)?.to).toBe("openai/gpt-5.5");
  });
  it("снятая gemini-2.5-flash → новейшая flash, не lite/omni/preview", () => {
    expect(pickSuccessor("google/gemini-2.5-flash", CATALOG, NOW)).toEqual({ to: "google/gemini-3.8-flash", reason: "missing" });
  });
  it("снятая sonnet-4.5 → sonnet-5.5, без :batch", () => {
    expect(pickSuccessor("anthropic/claude-sonnet-4.5", CATALOG, NOW)?.to).toBe("anthropic/claude-sonnet-5.5");
  });
  it("Anthropic напрямую: датированный id → преемник того же класса", () => {
    expect(pickSuccessor("claude-sonnet-4-5-20250929", CATALOG, NOW)?.to).toBe("claude-sonnet-5-5");
    expect(pickSuccessor("claude-haiku-4-5-20251001", CATALOG, NOW)?.to).toBe("claude-haiku-5-5");
  });
  it("нет преемника того же класса — не меняем", () => {
    expect(pickSuccessor("moonshotai/kimi-k2-thinking", CATALOG, NOW)).toBeNull();
  });
  it("разбор семейства", () => {
    expect(familyOf("openai/gpt-5.1-codex-mini")).toMatchObject({ vendor: "openai", product: "gpt", tiers: "codex+mini" });
    expect(familyOf("claude-haiku-4-5-20251001")).toMatchObject({ vendor: "anthropic", product: "claude", tiers: "haiku", version: [4, 5] });
  });
});
