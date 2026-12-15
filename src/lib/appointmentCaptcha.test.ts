import { describe, expect, it } from "vitest";
import { captchaAccepted } from "../../supabase/functions/submit-appointment/captcha";

describe("appointment CAPTCHA verification", () => {
  it("accepts a successful verification for the public site", () => {
    expect(captchaAccepted({ status: "ok", host: "tarusin.pro" })).toBe(true);
  });
  it("rejects invalid or expired verification", () => {
    expect(captchaAccepted({ status: "failed", host: "tarusin.pro" })).toBe(false);
  });
  it("rejects a verification issued for another site", () => {
    expect(captchaAccepted({ status: "ok", host: "other.example" })).toBe(false);
  });
  it("rejects missing hostname", () => {
    expect(captchaAccepted({ status: "ok" })).toBe(false);
  });
  it("rejects malformed provider responses", () => {
    expect(captchaAccepted(null)).toBe(false);
    expect(captchaAccepted({ status: "ok", host: 123 })).toBe(false);
  });
});
