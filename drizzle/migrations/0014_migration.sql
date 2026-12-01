CREATE OR REPLACE FUNCTION public.analytics_assert_admin()
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF session_user IN ('postgres','supabase_admin') OR coalesce(auth.jwt()->>'role','') = 'service_role' THEN
    RETURN;
  END IF;
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.analytics_assert_admin() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.analytics_assert_admin() TO authenticated, service_role;

DO $do$
DECLARE r record; def text; newsrc text;
BEGIN
  FOR r IN
    SELECT p.oid, p.prosrc, l.lanname FROM pg_proc p
    JOIN pg_language l ON l.oid = p.prolang
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND (p.proname LIKE 'analytics\_%' OR p.proname = '_analytics_filter_plans')
      AND p.proname <> 'analytics_assert_admin'
      AND position('analytics_assert_admin' in p.prosrc) = 0
  LOOP
    IF r.lanname = 'sql' THEN
      newsrc := E'\n  SELECT public.analytics_assert_admin();' || r.prosrc;
    ELSE
      newsrc := regexp_replace(r.prosrc, '\mBEGIN\M', E'BEGIN\n  PERFORM public.analytics_assert_admin();', 'i');
    END IF;
    def := pg_get_functiondef(r.oid);
    def := replace(def, '$function$' || r.prosrc || '$function$', '$function$' || newsrc || '$function$');
    IF position('analytics_assert_admin' in def) = 0 THEN
      RAISE EXCEPTION 'rewrite failed for %', r.oid::regprocedure;
    END IF;
    EXECUTE def;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM public, anon', r.oid::regprocedure);
  END LOOP;
END $do$;