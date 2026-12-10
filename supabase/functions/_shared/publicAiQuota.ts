// Дневной предел бесплатных для посетителя, но платных для владельца вызовов ИИ
// (поиск по видео, чат на сайте). Публичные функции остаются публичными, но
// злоупотребление не может съесть бюджет ключей: после предела — вежливый отказ
// до завтра. Счётчик — public.ai_public_hit (только служебный ключ).
import { createClient } from "npm:@supabase/supabase-js@2";

export async function publicAiAllowed(bucket: string, dailyLimit: number): Promise<boolean> {
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data, error } = await sb.rpc("ai_public_hit", { _bucket: bucket, _limit: dailyLimit });
    if (error) return true; // сбой счётчика не должен отключать функцию у посетителей
    return data !== false;
  } catch {
    return true;
  }
}
