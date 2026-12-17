-- Подготовка к следующему приёму не закрывает идущий приём: он закрывается, только когда следующий пациент вошёл
-- (visit_timing_start_visit). Прежние visit_timing_start / manual_start закрывают другие приёмы как раньше.
CREATE OR REPLACE FUNCTION public.visit_timing_prep_start(_visit_id uuid, _visit_kind text DEFAULT NULL, _planned_minutes integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := public._visit_timing_actor();
  t public.visit_timings;
  pv record;
  v_window integer := (public.visit_timing_config()->>'auto_start_window_minutes')::integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('visit_timing:' || v_uid::text, 0));
  IF public._visit_timing_resolve(_visit_id) IS NOT NULL THEN
    RETURN public._visit_timing_result(_visit_id, v_uid);
  END IF;
  SELECT created_by, created_at, visit_date INTO pv FROM public.patient_visits WHERE id = _visit_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'visit_timing: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF pv.created_by IS DISTINCT FROM v_uid
     OR pv.created_at < now() - make_interval(mins => v_window)
     OR pv.visit_date <> (now() AT TIME ZONE 'Europe/Moscow')::date THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'not_eligible');
  END IF;
  -- Идёт приём (или подготовка) этого же пациента: врач выбирает сам, продолжить его или начать новый.
  IF public._visit_timing_active_id(v_uid, _visit_id) IS NOT NULL THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'choice_required');
  END IF;
  INSERT INTO public.visit_timings (visit_id, doctor_id, visit_kind, planned_minutes, started_at, start_source)
  VALUES (_visit_id, v_uid, COALESCE(_visit_kind, 'other'), COALESCE(_planned_minutes, 30), now(), 'auto_create')
  ON CONFLICT (visit_id) DO NOTHING
  RETURNING * INTO t;
  IF FOUND THEN
    INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, new_value)
    VALUES (t.id, v_uid, 'start', 'auto_create', public._visit_timing_snapshot(t)),
           (t.id, v_uid, 'prep', 'auto_create', jsonb_build_object('at', t.started_at));
  END IF;
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $$;