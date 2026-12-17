-- Паузы приёма: события pause/resume в журнале visit_timing_events (new_value.at — момент отметки).
CREATE FUNCTION public._visit_timing_pause_state(_t public.visit_timings, _now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH ev AS (
    SELECT e.event_type,
           (e.new_value->>'at')::timestamptz AS at,
           lead((e.new_value->>'at')::timestamptz) OVER (ORDER BY e.id) AS next_at
    FROM public.visit_timing_events e
    WHERE e.timing_id = _t.id AND e.event_type IN ('pause', 'resume')
  ), p AS (
    SELECT GREATEST(at, _t.started_at) AS s,
           LEAST(COALESCE(next_at, _t.ended_at, _now), COALESCE(_t.ended_at, _now)) AS e,
           (next_at IS NULL AND _t.ended_at IS NULL) AS is_open
    FROM ev WHERE event_type = 'pause'
  )
  SELECT jsonb_build_object(
    -- завершённые паузы (у законченного приёма незакрытая пауза заканчивается вместе с приёмом)
    'paused_seconds', COALESCE(round((sum(GREATEST(extract(epoch FROM e - s), 0)) FILTER (WHERE NOT is_open))::numeric, 3), 0),
    -- начало идущей паузы
    'paused_at', (SELECT max(s) FROM p WHERE is_open),
    -- все паузы вместе с идущей, по состоянию на _now
    'total_seconds', COALESCE(round(sum(GREATEST(extract(epoch FROM e - s), 0))::numeric, 3), 0))
  FROM p
$$;

CREATE FUNCTION public.visit_timing_pause(_visit_id uuid, _paused boolean, _delay_seconds integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := public._visit_timing_actor();
  t public.visit_timings;
  v_state jsonb;
  v_last timestamptz;
  v_at timestamptz := now() - make_interval(secs => LEAST(GREATEST(COALESCE(_delay_seconds, 0), 0), 86400));
BEGIN
  IF _paused IS NULL THEN
    RAISE EXCEPTION 'visit_timing: bad pause flag' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.visit_timings WHERE id = public._visit_timing_resolve(_visit_id) FOR UPDATE;
  IF NOT FOUND THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'no_timing');
  END IF;
  IF t.doctor_id <> v_uid THEN
    RAISE EXCEPTION 'visit_timing: started by another doctor' USING ERRCODE = '42501';
  END IF;
  IF t.ended_at IS NOT NULL THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'already_ended');
  END IF;
  v_state := public._visit_timing_pause_state(t, now());
  -- Повторная отметка того же состояния ничего не меняет.
  IF _paused = (v_state->>'paused_at' IS NOT NULL) THEN
    RETURN public._visit_timing_result(_visit_id, v_uid);
  END IF;
  SELECT max((e.new_value->>'at')::timestamptz) INTO v_last
    FROM public.visit_timing_events e
   WHERE e.timing_id = t.id AND e.event_type IN ('pause', 'resume');
  v_at := GREATEST(v_at, t.started_at, COALESCE(v_last, t.started_at));
  INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, new_value)
  VALUES (t.id, v_uid, CASE WHEN _paused THEN 'pause' ELSE 'resume' END, 'manual', jsonb_build_object('at', v_at));
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $$;

CREATE OR REPLACE FUNCTION public._visit_timing_result(_visit_id uuid, _uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t public.visit_timings; a public.visit_timings;
  v_admin boolean := public.has_role(_uid, 'admin');
  v_tid uuid := public._visit_timing_resolve(_visit_id);
  v_now timestamptz := clock_timestamp();
BEGIN
  IF v_tid IS NULL THEN
    SELECT * INTO a FROM public.visit_timings WHERE id = public._visit_timing_active_id(_uid, _visit_id);
    RETURN jsonb_build_object('timing', NULL, 'server_now', clock_timestamp(), 'own', false, 'is_admin', v_admin,
      'active', CASE WHEN a.id IS NULL THEN NULL ELSE jsonb_build_object(
        'started_at', a.started_at, 'visit_kind', a.visit_kind, 'planned_minutes', a.planned_minutes) END);
  END IF;
  SELECT * INTO t FROM public.visit_timings WHERE id = v_tid;
  IF t.doctor_id <> _uid AND NOT v_admin THEN
    RETURN jsonb_build_object('timing', NULL, 'other_doctor', true, 'server_now', clock_timestamp(), 'own', false, 'is_admin', false);
  END IF;
  RETURN jsonb_build_object('timing', to_jsonb(t), 'server_now', v_now,
    'own', t.doctor_id = _uid, 'is_admin', v_admin,
    'linked', t.visit_id <> _visit_id,
    'protocols', 1 + (SELECT count(*) FROM public.visit_timing_protocols l WHERE l.timing_id = t.id),
    'pause', public._visit_timing_pause_state(t, v_now) - 'total_seconds');
END $function$;

-- Окончание приёма: время пауз не входит в проверку «приём длится слишком долго».
CREATE OR REPLACE FUNCTION public.visit_timing_end(_visit_id uuid, _source text DEFAULT 'manual'::text, _delay_seconds integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := public._visit_timing_actor(); t public.visit_timings; n public.visit_timings;
  v_reason text; v_late text := public._visit_timing_late_reason(_delay_seconds, 'окончания');
BEGIN
  IF _source IS NULL OR _source NOT IN ('manual', 'auto_close') THEN
    RAISE EXCEPTION 'visit_timing: bad source' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.visit_timings WHERE id = public._visit_timing_resolve(_visit_id) FOR UPDATE;
  IF NOT FOUND THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'no_timing');
  END IF;
  IF t.doctor_id <> v_uid THEN
    RAISE EXCEPTION 'visit_timing: started by another doctor' USING ERRCODE = '42501';
  END IF;
  -- Завершённый приём (вручную или автоматически) не меняется: только исправление с причиной.
  IF t.ended_at IS NOT NULL THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'already_ended');
  END IF;
  v_reason := public._visit_timing_implausible(
    t.started_at + make_interval(secs => (public._visit_timing_pause_state(t, now())->>'total_seconds')::double precision), now());
  IF v_reason IS NOT NULL THEN
    IF t.review_reason IS NULL OR position('Нет отметки окончания' in t.review_reason) = 0 THEN
      UPDATE public.visit_timings SET needs_review = true, review_reason = concat_ws('; ', t.review_reason, v_reason)
       WHERE id = t.id RETURNING * INTO n;
      INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value, reason)
      VALUES (t.id, v_uid, 'flag_review', _source, public._visit_timing_snapshot(t), public._visit_timing_snapshot(n), v_reason);
    END IF;
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'implausible');
  END IF;
  UPDATE public.visit_timings
     SET ended_at = now(), end_source = _source,
         needs_review = t.needs_review OR v_late IS NOT NULL,
         review_reason = CASE WHEN v_late IS NOT NULL THEN concat_ws('; ', t.review_reason, v_late) ELSE t.review_reason END
   WHERE id = t.id RETURNING * INTO n;
  INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value, reason)
  VALUES (t.id, v_uid, 'end', _source, public._visit_timing_snapshot(t), public._visit_timing_snapshot(n), v_late);
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $function$;

-- Отчёт: длительность приёма без пауз; сумма пауз отдельным полем.
CREATE OR REPLACE FUNCTION public.analytics_visit_timing_rows(_from date DEFAULT NULL::date, _to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.analytics_assert_admin();
  RETURN COALESCE((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.seq) FROM (
      SELECT
        row_number() OVER (ORDER BY t.started_at, t.id) AS seq,
        to_char((t.started_at AT TIME ZONE 'Europe/Moscow')::date, 'YYYY-MM-DD') AS day,
        dense_rank() OVER (ORDER BY t.doctor_id) AS doctor_no,
        t.visit_kind, t.planned_minutes, t.started_at, t.ended_at,
        CASE WHEN t.ended_at IS NOT NULL
             THEN round(((extract(epoch FROM t.ended_at - t.started_at) - ps.paused) / 60.0)::numeric, 1) END AS duration_minutes,
        round((ps.paused / 60.0)::numeric, 1) AS paused_minutes,
        t.start_source, t.end_source, t.needs_review, t.paid_amount
      FROM public.visit_timings t
      CROSS JOIN LATERAL (
        SELECT (public._visit_timing_pause_state(t, now())->>'total_seconds')::numeric AS paused
      ) ps
      WHERE (_from IS NULL OR (t.started_at AT TIME ZONE 'Europe/Moscow')::date >= _from)
        AND (_to IS NULL OR (t.started_at AT TIME ZONE 'Europe/Moscow')::date <= _to)
    ) x
  ), '[]'::jsonb);
END $function$;

REVOKE EXECUTE ON FUNCTION public._visit_timing_pause_state(public.visit_timings, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.visit_timing_pause(uuid, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.visit_timing_pause(uuid, boolean, integer) TO authenticated, service_role;