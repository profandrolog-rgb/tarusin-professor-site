-- Режим «Подготовка»: новый замер начинается до прихода пациента; отсчёт приёма идёт с отметки «Пациент вошёл».
-- Состояние хранится событиями prep / start_visit / undo_start_visit в visit_timing_events (как паузы).
-- started_at после начала приёма — момент входа пациента, поэтому длительность, порог «слишком долго»
-- и исправление времени считаются от него без изменений. Замеры без события prep работают как раньше.

CREATE FUNCTION public._visit_timing_in_prep(_timing_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((
    SELECT e.event_type IN ('prep', 'undo_start_visit')
    FROM public.visit_timing_events e
    WHERE e.timing_id = _timing_id AND e.event_type IN ('prep', 'start_visit', 'undo_start_visit')
    ORDER BY e.id DESC LIMIT 1), false)
$$;

CREATE FUNCTION public._visit_timing_prep_state(_t public.visit_timings, _now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH p AS (
    SELECT (SELECT (e.new_value->>'at')::timestamptz FROM public.visit_timing_events e
             WHERE e.timing_id = _t.id AND e.event_type = 'prep' ORDER BY e.id LIMIT 1) AS prep_at,
           (_t.ended_at IS NULL AND public._visit_timing_in_prep(_t.id)) AS in_prep
  )
  SELECT jsonb_build_object(
    'in_prep', in_prep,
    'prep_started_at', prep_at,
    -- идёт подготовка — до текущего момента; приём начат — от начала подготовки до начала приёма
    'prep_seconds', CASE WHEN prep_at IS NULL THEN 0 ELSE round(GREATEST(
        extract(epoch FROM (CASE WHEN in_prep THEN _now ELSE _t.started_at END) - prep_at), 0)::numeric, 3) END)
  FROM p
$$;

-- Новый протокол: замер создаётся в состоянии «Подготовка» (те же условия, что у автостарта).
CREATE FUNCTION public.visit_timing_prep_start(_visit_id uuid, _visit_kind text DEFAULT NULL, _planned_minutes integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := public._visit_timing_actor(); t public.visit_timings; v_res jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('visit_timing:' || v_uid::text, 0));
  IF public._visit_timing_resolve(_visit_id) IS NOT NULL THEN
    RETURN public._visit_timing_result(_visit_id, v_uid);
  END IF;
  v_res := public.visit_timing_start(_visit_id, 'auto_create', _visit_kind, _planned_minutes, 0);
  SELECT * INTO t FROM public.visit_timings WHERE visit_id = _visit_id AND doctor_id = v_uid;
  IF NOT FOUND THEN
    RETURN v_res;
  END IF;
  INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, new_value)
  VALUES (t.id, v_uid, 'prep', 'auto_create', jsonb_build_object('at', t.started_at));
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $$;

-- «Пациент вошёл»: отсчёт приёма начинается с этого момента. _source: manual — кнопка, auto_input — ввод в клинические поля.
CREATE FUNCTION public.visit_timing_start_visit(_visit_id uuid, _source text DEFAULT 'manual', _delay_seconds integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := public._visit_timing_actor();
  t public.visit_timings; n public.visit_timings;
  v_late text := public._visit_timing_late_reason(_delay_seconds, 'начала');
  v_prep timestamptz; v_open uuid[]; v_closed uuid[];
BEGIN
  IF _source IS NULL OR _source NOT IN ('manual', 'auto_input') THEN
    RAISE EXCEPTION 'visit_timing: bad source' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('visit_timing:' || v_uid::text, 0));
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
  -- Повторная отметка ничего не меняет.
  IF NOT public._visit_timing_in_prep(t.id) THEN
    RETURN public._visit_timing_result(_visit_id, v_uid);
  END IF;
  -- Идущие приёмы этого врача закрываются началом нового, как при автостарте; список нужен для отмены.
  SELECT array_agg(o.id) INTO v_open FROM public.visit_timings o
   WHERE o.doctor_id = v_uid AND o.ended_at IS NULL AND o.id <> t.id AND NOT public._visit_timing_in_prep(o.id);
  PERFORM public._visit_timing_close_others(v_uid, t.visit_id);
  SELECT array_agg(o.id) INTO v_closed FROM public.visit_timings o
   WHERE o.id = ANY(COALESCE(v_open, '{}'::uuid[])) AND o.ended_at IS NOT NULL AND o.end_source = 'auto_next_visit';
  v_prep := COALESCE((public._visit_timing_prep_state(t, now())->>'prep_started_at')::timestamptz, t.started_at);
  UPDATE public.visit_timings
     SET started_at = now(), start_source = CASE WHEN _source = 'manual' THEN 'manual' ELSE 'auto_create' END,
         needs_review = v_late IS NOT NULL, review_reason = v_late
   WHERE id = t.id RETURNING * INTO n;
  INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value, reason)
  VALUES (t.id, v_uid, 'start_visit', _source, public._visit_timing_snapshot(t),
          public._visit_timing_snapshot(n) || jsonb_build_object(
            'at', n.started_at, 'prep_started_at', v_prep, 'closed', to_jsonb(COALESCE(v_closed, '{}'::uuid[]))),
          v_late);
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $$;

-- «Отменить» сразу после автоматического начала: возврат в подготовку; приёмы, закрытые этим началом, открываются снова.
CREATE FUNCTION public.visit_timing_undo_start_visit(_visit_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := public._visit_timing_actor();
  t public.visit_timings; n public.visit_timings; o public.visit_timings; o2 public.visit_timings;
  ev public.visit_timing_events; r uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('visit_timing:' || v_uid::text, 0));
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
  SELECT e.* INTO ev FROM public.visit_timing_events e
   WHERE e.timing_id = t.id AND e.event_type IN ('prep', 'start_visit', 'undo_start_visit')
   ORDER BY e.id DESC LIMIT 1;
  IF NOT FOUND OR ev.event_type <> 'start_visit' THEN
    RETURN public._visit_timing_result(_visit_id, v_uid);
  END IF;
  -- Отмена действует только сразу после начала и пока с замером ничего больше не делали.
  IF ev.created_at < now() - interval '2 minutes'
     OR t.started_at IS DISTINCT FROM (ev.new_value->>'at')::timestamptz
     OR EXISTS (SELECT 1 FROM public.visit_timing_events x
                 WHERE x.timing_id = t.id AND x.id > ev.id AND x.event_type IN ('pause', 'resume', 'correction', 'restart')) THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'undo_expired');
  END IF;
  UPDATE public.visit_timings
     SET started_at = COALESCE((ev.new_value->>'prep_started_at')::timestamptz, t.started_at),
         start_source = 'auto_create', needs_review = false, review_reason = NULL
   WHERE id = t.id RETURNING * INTO n;
  INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value)
  VALUES (t.id, v_uid, 'undo_start_visit', 'manual', public._visit_timing_snapshot(t), public._visit_timing_snapshot(n));
  FOR r IN SELECT x::uuid FROM jsonb_array_elements_text(COALESCE(ev.new_value->'closed', '[]'::jsonb)) x LOOP
    SELECT * INTO o FROM public.visit_timings
     WHERE id = r AND doctor_id = v_uid AND end_source = 'auto_next_visit' AND ended_at = t.started_at FOR UPDATE;
    IF FOUND THEN
      UPDATE public.visit_timings SET ended_at = NULL, end_source = NULL WHERE id = r RETURNING * INTO o2;
      INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value, reason)
      VALUES (r, v_uid, 'reopen', 'manual', public._visit_timing_snapshot(o), public._visit_timing_snapshot(o2),
              'Отменено автоматическое начало следующего приёма');
    END IF;
  END LOOP;
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $$;

-- Замеры в подготовке не закрываются началом другого приёма: врач может готовить несколько протоколов заранее.
CREATE OR REPLACE FUNCTION public._visit_timing_close_others(_uid uuid, _except_visit uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r public.visit_timings; n public.visit_timings; v_reason text;
BEGIN
  FOR r IN SELECT * FROM public.visit_timings
           WHERE doctor_id = _uid AND ended_at IS NULL AND visit_id <> _except_visit
             AND NOT public._visit_timing_in_prep(id)
           ORDER BY started_at FOR UPDATE
  LOOP
    v_reason := public._visit_timing_implausible(r.started_at, now());
    IF v_reason IS NOT NULL THEN
      IF r.review_reason IS NULL OR position('Нет отметки окончания' in r.review_reason) = 0 THEN
        UPDATE public.visit_timings SET needs_review = true, review_reason = concat_ws('; ', r.review_reason, v_reason)
         WHERE id = r.id RETURNING * INTO n;
        INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value, reason)
        VALUES (r.id, _uid, 'flag_review', 'auto_next_visit', public._visit_timing_snapshot(r), public._visit_timing_snapshot(n), v_reason);
      END IF;
    ELSE
      UPDATE public.visit_timings SET ended_at = now(), end_source = 'auto_next_visit' WHERE id = r.id RETURNING * INTO n;
      INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value)
      VALUES (r.id, _uid, 'end', 'auto_next_visit', public._visit_timing_snapshot(r), public._visit_timing_snapshot(n));
    END IF;
  END LOOP;
END $function$;

-- Идущий приём (или подготовка к нему) этого же пациента в другом протоколе: для подготовки порог длительности не действует.
CREATE OR REPLACE FUNCTION public._visit_timing_active_id(_uid uuid, _visit_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT t.id FROM public.visit_timings t
  JOIN public.patient_visits p ON p.id = t.visit_id
  JOIN public.patient_visits me ON me.id = _visit_id
  WHERE t.doctor_id = _uid AND t.ended_at IS NULL AND t.visit_id <> _visit_id
    AND p.patient_id = me.patient_id
    AND CASE WHEN public._visit_timing_in_prep(t.id)
             THEN (t.started_at AT TIME ZONE 'Europe/Moscow')::date = (now() AT TIME ZONE 'Europe/Moscow')::date
             ELSE public._visit_timing_implausible(t.started_at, now()) IS NULL END
  ORDER BY t.started_at DESC LIMIT 1
$function$;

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
        'started_at', a.started_at, 'visit_kind', a.visit_kind, 'planned_minutes', a.planned_minutes,
        'prep', public._visit_timing_in_prep(a.id)) END);
  END IF;
  SELECT * INTO t FROM public.visit_timings WHERE id = v_tid;
  IF t.doctor_id <> _uid AND NOT v_admin THEN
    RETURN jsonb_build_object('timing', NULL, 'other_doctor', true, 'server_now', clock_timestamp(), 'own', false, 'is_admin', false);
  END IF;
  RETURN jsonb_build_object('timing', to_jsonb(t), 'server_now', v_now,
    'own', t.doctor_id = _uid, 'is_admin', v_admin,
    'linked', t.visit_id <> _visit_id,
    'protocols', 1 + (SELECT count(*) FROM public.visit_timing_protocols l WHERE l.timing_id = t.id),
    'pause', public._visit_timing_pause_state(t, v_now) - 'total_seconds',
    'prep', public._visit_timing_prep_state(t, v_now));
END $function$;

-- Пока идёт подготовка, приём нельзя закончить, поставить на паузу или исправить: его ещё не было.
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
  IF public._visit_timing_in_prep(t.id) THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'in_prep');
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

CREATE OR REPLACE FUNCTION public.visit_timing_pause(_visit_id uuid, _paused boolean, _delay_seconds integer DEFAULT 0) RETURNS jsonb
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
  IF public._visit_timing_in_prep(t.id) THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'in_prep');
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
  IF t.ended_at IS NULL AND public._visit_timing_in_prep(t.id) THEN
    RAISE EXCEPTION 'visit_timing: visit not started yet' USING ERRCODE = '22023';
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

-- «Приём начат» заново во время подготовки равнозначно «Пациент вошёл».
CREATE OR REPLACE FUNCTION public.visit_timing_manual_start(_visit_id uuid, _restart boolean DEFAULT false, _visit_kind text DEFAULT NULL::text, _planned_minutes integer DEFAULT NULL::integer, _delay_seconds integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := public._visit_timing_actor(); t public.visit_timings; n public.visit_timings;
  v_tid uuid := public._visit_timing_resolve(_visit_id);
BEGIN
  IF COALESCE(_restart, false) AND v_tid IS NOT NULL AND public._visit_timing_in_prep(v_tid)
     AND EXISTS (SELECT 1 FROM public.visit_timings x WHERE x.id = v_tid AND x.ended_at IS NULL) THEN
    RETURN public.visit_timing_start_visit(_visit_id, 'manual', _delay_seconds);
  END IF;
  SELECT * INTO t FROM public.visit_timings WHERE id = v_tid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN public.visit_timing_start(_visit_id, 'manual', _visit_kind, _planned_minutes, _delay_seconds);
  END IF;
  IF t.doctor_id <> v_uid THEN
    RAISE EXCEPTION 'visit_timing: started by another doctor' USING ERRCODE = '42501';
  END IF;
  IF NOT COALESCE(_restart, false) THEN
    RETURN public._visit_timing_result(_visit_id, v_uid);
  END IF;
  IF t.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'visit_timing: already ended, use correction' USING ERRCODE = '22023';
  END IF;
  UPDATE public.visit_timings
     SET started_at = now(), start_source = 'manual', needs_review = false, review_reason = NULL
   WHERE id = t.id RETURNING * INTO n;
  INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value)
  VALUES (t.id, v_uid, 'restart', 'manual', public._visit_timing_snapshot(t), public._visit_timing_snapshot(n));
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $function$;

-- Отчёт: длительность приёма — от начала приёма до конца минус паузы; подготовка отдельным полем.
-- Замеры, где пациент так и не вошёл (идёт или осталась подготовка), приёмами не считаются и в отчёт не входят.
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
        round((ps.prep / 60.0)::numeric, 1) AS prep_minutes,
        t.start_source, t.end_source, t.needs_review, t.paid_amount
      FROM public.visit_timings t
      CROSS JOIN LATERAL (
        SELECT (public._visit_timing_pause_state(t, now())->>'total_seconds')::numeric AS paused,
               (public._visit_timing_prep_state(t, now())->>'prep_seconds')::numeric AS prep
      ) ps
      WHERE (_from IS NULL OR (t.started_at AT TIME ZONE 'Europe/Moscow')::date >= _from)
        AND (_to IS NULL OR (t.started_at AT TIME ZONE 'Europe/Moscow')::date <= _to)
        AND NOT (t.ended_at IS NULL AND public._visit_timing_in_prep(t.id))
    ) x
  ), '[]'::jsonb);
END $function$;

REVOKE EXECUTE ON FUNCTION public._visit_timing_in_prep(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._visit_timing_prep_state(public.visit_timings, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.visit_timing_prep_start(uuid, text, integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.visit_timing_start_visit(uuid, text, integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.visit_timing_undo_start_visit(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.visit_timing_prep_start(uuid, text, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.visit_timing_start_visit(uuid, text, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.visit_timing_undo_start_visit(uuid) TO authenticated, service_role;
