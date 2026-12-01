// Общая проверка: вызывающий — служебный ключ backend или пользователь с одной из ролей.
import { createClient } from "npm:@supabase/supabase-js@2";

export async function requireRole(
  req: Request,
  roles: string[],
  cors: Record<string, string>,
): Promise<Response | null> {
  const deny = (status: number, error: string) =>
    new Response(JSON.stringify({ error }), {
      status,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token) return deny(401, "Unauthorized");
  const svcKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (svcKey && token === svcKey) return null;
  try {
    const svc = createClient(Deno.env.get("SUPABASE_URL")!, svcKey);
    const { data: u } = await svc.auth.getUser(token);
    if (!u?.user) return deny(401, "Unauthorized");
    const { data: rows, error } = await svc.from("user_roles").select("role").eq("user_id", u.user.id);
    if (error) return deny(403, "Forbidden");
    if (!rows?.some((r: { role: string }) => roles.includes(r.role))) return deny(403, "Forbidden");
    return null;
  } catch {
    return deny(403, "Forbidden");
  }
}
