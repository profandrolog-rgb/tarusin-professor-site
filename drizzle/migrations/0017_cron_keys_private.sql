CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM public, anon, authenticated;
CREATE TABLE IF NOT EXISTS private.cron_keys (
  name text PRIMARY KEY,
  key text NOT NULL,
  created_at timestamptz DEFAULT now()
);
REVOKE ALL ON private.cron_keys FROM public, anon, authenticated;
INSERT INTO private.cron_keys(name, key)
VALUES ('cron_invoke_key', encode(extensions.gen_random_bytes(32), 'hex'))
ON CONFLICT (name) DO NOTHING;

CREATE OR REPLACE FUNCTION public.verify_cron_key(p_key text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT p_key IS NOT NULL AND length(p_key) > 0 AND EXISTS (
    SELECT 1 FROM private.cron_keys WHERE name = 'cron_invoke_key' AND key = p_key);
$$;
REVOKE EXECUTE ON FUNCTION public.verify_cron_key(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_cron_key(text) TO service_role;

CREATE OR REPLACE FUNCTION public.cron_invoke_key()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT key FROM private.cron_keys WHERE name = 'cron_invoke_key';
$$;
REVOKE EXECUTE ON FUNCTION public.cron_invoke_key() FROM public, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cron_invoke_key() TO postgres;