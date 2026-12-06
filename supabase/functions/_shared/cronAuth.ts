// Проверка вызова по расписанию: x-cron-key совпадает с CRON_INVOKE_KEY
// или с ключом в private.cron_keys (через verify_cron_key, только service_role).
import { createClient } from "npm:@supabase/supabase-js@2";

export async function isCronRequest(req: Request): Promise<boolean> {
  const provided = req.headers.get("x-cron-key") ?? "";
  if (!provided) return false;
  const envKey = Deno.env.get("CRON_INVOKE_KEY") ?? "";
  if (envKey && provided === envKey) return true;
  const url = Deno.env.get("SUPABASE_URL");
  const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !svc) return false;
  try {
    const client = createClient(url, svc, { auth: { persistSession: false } });
    const { data, error } = await client.rpc("verify_cron_key", { p_key: provided });
    return !error && data === true;
  } catch {
    return false;
  }
}
