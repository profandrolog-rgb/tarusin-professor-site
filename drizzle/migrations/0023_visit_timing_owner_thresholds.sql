CREATE OR REPLACE FUNCTION public.visit_timing_config()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('auto_start_window_minutes', 10, 'implausible_minutes', 80, 'late_mark_seconds', 5)
$function$;

CREATE OR REPLACE FUNCTION public._visit_timing_implausible(_started timestamp with time zone, _ended timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE v_max integer := (public.visit_timing_config()->>'implausible_minutes')::integer;
BEGIN
  IF (_started AT TIME ZONE 'Europe/Moscow')::date <> (_ended AT TIME ZONE 'Europe/Moscow')::date THEN
    RETURN 'Нет отметки окончания: приём начат в другой день';
  END IF;
  IF _ended - _started > make_interval(mins => v_max) THEN
    RETURN 'Нет отметки окончания: приём длится дольше '
      || concat_ws(' ',
           CASE WHEN v_max / 60 > 0 THEN (v_max / 60)::text || ' ч' END,
           CASE WHEN v_max % 60 > 0 THEN (v_max % 60)::text || ' мин' END);
  END IF;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.visit_timing_correct(_visit_id uuid, _started_at timestamp with time zone, _ended_at timestamp with time zone, _visit_kind text, _planned_minutes integer, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._visit_timing_actor();
  t public.visit_timings; n public.visit_timings;
  v_start timestamptz; v_end timestamptz;
  v_reason text := btrim(COALESCE(_reason, ''));
BEGIN
  IF char_length(v_reason) < 3 THEN
    RAISE EXCEPTION 'visit_timing: reason required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.visit_timings WHERE id = public._visit_timing_resolve(_visit_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'visit_timing: no timing for this visit' USING ERRCODE = 'P0002';
  END IF;
  IF t.doctor_id <> v_uid THEN
    RAISE EXCEPTION 'visit_timing: started by another doctor' USING ERRCODE = '42501';
  END IF;
  v_start := COALESCE(_started_at, t.started_at);
  v_end := COALESCE(_ended_at, t.ended_at);
  IF v_start > now() + interval '1 minute' OR (v_end IS NOT NULL AND v_end > now() + interval '1 minute') THEN
    RAISE EXCEPTION 'visit_timing: time in the future' USING ERRCODE = '22023';
  END IF;
  IF v_end IS NOT NULL AND (v_end <= v_start OR v_end - v_start > interval '12 hours') THEN
    RAISE EXCEPTION 'visit_timing: bad interval' USING ERRCODE = '22023';
  END IF;
  UPDATE public.visit_timings SET
    started_at = v_start,
    start_source = CASE WHEN v_start IS DISTINCT FROM t.started_at THEN 'correction' ELSE t.start_source END,
    ended_at = v_end,
    end_source = CASE WHEN v_end IS NULL THEN NULL WHEN v_end IS DISTINCT FROM t.ended_at THEN 'correction' ELSE t.end_source END,
    visit_kind = COALESCE(_visit_kind, t.visit_kind),
    planned_minutes = COALESCE(_planned_minutes, t.planned_minutes),
    needs_review = false, review_reason = NULL
  WHERE id = t.id RETURNING * INTO n;
  INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value, reason)
  VALUES (t.id, v_uid, 'correction', 'correction', public._visit_timing_snapshot(t), public._visit_timing_snapshot(n), v_reason);
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $function$;