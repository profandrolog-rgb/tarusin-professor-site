import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { captchaAccepted } from "./captcha.ts";

const appointmentSchema = z.object({
  captchaToken: z.string().trim().min(1).max(8192),
  form: z.enum(["contact_section", "contacts_page"]),
  parent_name: z.string().trim().min(1).max(100),
  contact_email: z.string().trim().email().max(255),
  contact_phone: z.string().trim().max(30).nullable(),
  child_age: z.string().trim().min(1).max(50),
  problem_description: z.string().trim().min(1).max(5000),
}).superRefine((data, ctx) => {
  if (data.form === "contact_section" && (data.parent_name.length < 2 || (data.contact_phone?.length ?? 0) < 10 || (data.contact_phone?.length ?? 0) > 20 || data.problem_description.length < 10 || data.problem_description.length > 1000)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "invalid_contact_section" });
  }
});
const reply = (status: number, body: object) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const body = await req.json().catch(() => null);
  // The site key is requested by POST: the Yandex gateways forward only POST/OPTIONS to functions.
  if (body && typeof body === "object" && (body as { action?: unknown }).action === "config") {
    const sitekey = Deno.env.get("YANDEX_SMARTCAPTCHA_CLIENT_KEY");
    return sitekey ? reply(200, { sitekey }) : reply(503, { error: "captcha_unavailable" });
  }
  const parsed = appointmentSchema.safeParse(body);
  if (!parsed.success) return reply(400, { error: "invalid_request" });
  const secret = Deno.env.get("YANDEX_SMARTCAPTCHA_SERVER_KEY");
  if (!secret) return reply(503, { error: "captcha_unavailable" });
  try {
    // Only the verification token is sent to Yandex, never the appointment fields.
    const verification = await fetch("https://smartcaptcha.cloud.yandex.ru/validate", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, token: parsed.data.captchaToken }),
      signal: AbortSignal.timeout(10000),
    });
    if (!verification.ok) return reply(503, { error: "captcha_unavailable" });
    if (!captchaAccepted(await verification.json())) return reply(403, { error: "captcha_failed" });
    const { captchaToken: _token, form: _form, ...appointment } = parsed.data;
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await admin.from("appointment_requests").insert(appointment);
    if (error) return reply(500, { error: "submission_failed" });
    return reply(200, { ok: true });
  } catch { return reply(503, { error: "submission_unavailable" }); }
});
