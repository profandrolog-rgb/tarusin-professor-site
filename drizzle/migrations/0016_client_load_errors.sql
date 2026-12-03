CREATE TABLE public.client_load_errors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  page_path text NOT NULL,
  asset_url text,
  error_kind text NOT NULL,
  message text,
  browser text,
  effective_type text,
  time_zone text,
  is_signed_in boolean NOT NULL DEFAULT false
);
GRANT INSERT ON public.client_load_errors TO anon, authenticated;
GRANT SELECT ON public.client_load_errors TO authenticated;
GRANT ALL ON public.client_load_errors TO service_role;
ALTER TABLE public.client_load_errors ENABLE ROW LEVEL SECURITY;
CREATE INDEX client_load_errors_created_at_idx ON public.client_load_errors (created_at DESC);

CREATE POLICY "Anyone can report load errors" ON public.client_load_errors
FOR INSERT TO anon, authenticated
WITH CHECK (
  error_kind IN ('dynamic_import','script','stylesheet','image','route_boundary')
  AND char_length(page_path) <= 300
  AND position('?' in page_path) = 0 AND position('#' in page_path) = 0
  AND (asset_url IS NULL OR char_length(asset_url) <= 500)
  AND (message IS NULL OR char_length(message) <= 300)
  AND (browser IS NULL OR char_length(browser) <= 120)
  AND (effective_type IS NULL OR char_length(effective_type) <= 20)
  AND (time_zone IS NULL OR char_length(time_zone) <= 64)
);
CREATE POLICY "Admins can read load errors" ON public.client_load_errors
FOR SELECT TO authenticated
USING ((select public.has_role((select auth.uid()), 'admin')));

CREATE OR REPLACE FUNCTION public.client_load_errors_rate_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT count(*) FROM public.client_load_errors WHERE created_at > now() - interval '1 minute') > 200 THEN
    RAISE EXCEPTION 'client_load_errors rate limit exceeded';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.client_load_errors_rate_limit() FROM public, anon, authenticated;
CREATE TRIGGER client_load_errors_rate_limit BEFORE INSERT ON public.client_load_errors
FOR EACH ROW EXECUTE FUNCTION public.client_load_errors_rate_limit();