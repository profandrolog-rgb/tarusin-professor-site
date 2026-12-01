CREATE OR REPLACE FUNCTION public.trg_refresh_treatment_plans_search()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.refresh_treatment_plans_search();
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.trg_refresh_treatment_plans_search() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS treatment_plans_search_refresh ON public.treatment_plans;
CREATE TRIGGER treatment_plans_search_refresh
AFTER INSERT OR UPDATE OR DELETE ON public.treatment_plans
FOR EACH STATEMENT EXECUTE FUNCTION public.trg_refresh_treatment_plans_search();