-- ===== Связь дополнительных протоколов с одним фактическим приёмом =====
CREATE TABLE public.visit_timing_protocols (
  visit_id uuid PRIMARY KEY REFERENCES public.patient_visits(id) ON DELETE CASCADE,
  timing_id uuid NOT NULL REFERENCES public.visit_timings(id) ON DELETE CASCADE,
  added_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visit_timing_protocols_timing_idx ON public.visit_timing_protocols (timing_id);
COMMENT ON TABLE public.visit_timing_protocols IS 'Дополнительные протоколы того же фактического приёма (например, УЗИ к консультации). Запись только через visit_timing_attach.';

REVOKE ALL ON public.visit_timing_protocols FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.visit_timing_protocols TO authenticated;
GRANT ALL ON public.visit_timing_protocols TO service_role;
ALTER TABLE public.visit_timing_protocols ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read all visit timing protocols" ON public.visit_timing_protocols
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Surgeons read own visit timing protocols" ON public.visit_timing_protocols
  FOR SELECT TO authenticated USING (
    public.has_role(auth.uid(), 'surgeon')
    AND EXISTS (SELECT 1 FROM public.visit_timings t WHERE t.id = visit_timing_protocols.timing_id AND t.doctor_id = auth.uid())
  );

-- ===== Настройки =====
CREATE OR REPLACE FUNCTION public.visit_timing_config() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT jsonb_build_object('auto_start_window_minutes', 10, 'implausible_minutes', 180, 'late_mark_seconds', 5)
$$;

-- ===== Помощники =====
CREATE FUNCTION public._visit_timing_resolve(_visit_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT id FROM public.visit_timings WHERE visit_id = _visit_id),
    (SELECT timing_id FROM public.visit_timing_protocols WHERE visit_id = _visit_id))
$$;

-- Идущий приём этого же врача у того же пациента (в другом протоколе), если он правдоподобен.
CREATE FUNCTION public._visit_timing_active_id(_uid uuid, _visit_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.id FROM public.visit_timings t
  JOIN public.patient_visits p ON p.id = t.visit_id
  JOIN public.patient_visits me ON me.id = _visit_id
  WHERE t.doctor_id = _uid AND t.ended_at IS NULL AND t.visit_id <> _visit_id
    AND p.patient_id = me.patient_id
    AND public._visit_timing_implausible(t.started_at, now()) IS NULL
  ORDER BY t.started_at DESC LIMIT 1
$$;

CREATE FUNCTION public._visit_timing_late_reason(_delay_seconds integer, _what text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN LEAST(GREATEST(COALESCE(_delay_seconds, 0), 0), 86400)
                   >= (public.visit_timing_config()->>'late_mark_seconds')::integer
    THEN 'Отметка ' || _what || ' сохранена с опозданием на '
         || GREATEST(1, ceil(LEAST(GREATEST(_delay_seconds, 0), 86400) / 60.0))::integer::text || ' мин: проверьте время'
  END
$$;

CREATE OR REPLACE FUNCTION public._visit_timing_result(_visit_id uuid, _uid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.visit_timings; a public.visit_timings;
  v_admin boolean := public.has_role(_uid, 'admin');
  v_tid uuid := public._visit_timing_resolve(_visit_id);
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
  RETURN jsonb_build_object('timing', to_jsonb(t), 'server_now', clock_timestamp(),
    'own', t.doctor_id = _uid, 'is_admin', v_admin,
    'linked', t.visit_id <> _visit_id,
    'protocols', 1 + (SELECT count(*) FROM public.visit_timing_protocols l WHERE l.timing_id = t.id));
END $$;

CREATE OR REPLACE FUNCTION public._visit_timing_close_others(_uid uuid, _except_visit uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.visit_timings; n public.visit_timings; v_reason text;
BEGIN
  FOR r IN SELECT * FROM public.visit_timings
           WHERE doctor_id = _uid AND ended_at IS NULL AND visit_id <> _except_visit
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
END $$;

-- ===== Публичные функции: пересоздание с новыми параметрами =====
DROP FUNCTION public.visit_timing_start(uuid, text, text, integer);
DROP FUNCTION public.visit_timing_manual_start(uuid, boolean, text, integer);
DROP FUNCTION public.visit_timing_end(uuid, text);

CREATE FUNCTION public.visit_timing_start(
  _visit_id uuid, _source text DEFAULT 'auto_create', _visit_kind text DEFAULT NULL,
  _planned_minutes integer DEFAULT NULL, _delay_seconds integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := public._visit_timing_actor();
  t public.visit_timings;
  pv record;
  v_window integer := (public.visit_timing_config()->>'auto_start_window_minutes')::integer;
  v_late text := public._visit_timing_late_reason(_delay_seconds, 'начала');
BEGIN
  IF _source IS NULL OR _source NOT IN ('auto_create', 'manual') THEN
    RAISE EXCEPTION 'visit_timing: bad source' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('visit_timing:' || v_uid::text, 0));

  IF public._visit_timing_resolve(_visit_id) IS NOT NULL THEN
    RETURN public._visit_timing_result(_visit_id, v_uid);
  END IF;

  SELECT created_by, created_at, visit_date INTO pv FROM public.patient_visits WHERE id = _visit_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'visit_timing: visit not found' USING ERRCODE = 'P0002';
  END IF;

  IF _source = 'auto_create' AND (
       pv.created_by IS DISTINCT FROM v_uid
       OR pv.created_at < now() - make_interval(mins => v_window)
       OR pv.visit_date <> (now() AT TIME ZONE 'Europe/Moscow')::date
     ) THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'not_eligible');
  END IF;

  -- Идёт приём этого же пациента: автоматика его не закрывает, врач выбирает сам.
  IF _source = 'auto_create' AND public._visit_timing_active_id(v_uid, _visit_id) IS NOT NULL THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'choice_required');
  END IF;

  PERFORM public._visit_timing_close_others(v_uid, _visit_id);

  INSERT INTO public.visit_timings (visit_id, doctor_id, visit_kind, planned_minutes, started_at, start_source, needs_review, review_reason)
  VALUES (_visit_id, v_uid, COALESCE(_visit_kind, 'other'), COALESCE(_planned_minutes, 30), now(), _source, v_late IS NOT NULL, v_late)
  ON CONFLICT (visit_id) DO NOTHING
  RETURNING * INTO t;

  IF FOUND THEN
    INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, new_value, reason)
    VALUES (t.id, v_uid, 'start', _source, public._visit_timing_snapshot(t), v_late);
  END IF;
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $$;

-- «Продолжить текущий приём»: протокол присоединяется к идущему приёму этого же врача и пациента.
CREATE FUNCTION public.visit_timing_attach(
  _visit_id uuid, _visit_kind text DEFAULT NULL, _planned_minutes integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := public._visit_timing_actor();
  t public.visit_timings; n public.visit_timings;
  pv record; v_tid uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('visit_timing:' || v_uid::text, 0));
  IF public._visit_timing_resolve(_visit_id) IS NOT NULL THEN
    RETURN public._visit_timing_result(_visit_id, v_uid);
  END IF;
  SELECT visit_date INTO pv FROM public.patient_visits WHERE id = _visit_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'visit_timing: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF pv.visit_date <> (now() AT TIME ZONE 'Europe/Moscow')::date THEN
    RAISE EXCEPTION 'visit_timing: only today''s protocol can join the appointment' USING ERRCODE = '22023';
  END IF;
  v_tid := public._visit_timing_active_id(v_uid, _visit_id);
  IF v_tid IS NULL THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'no_active');
  END IF;
  SELECT * INTO t FROM public.visit_timings WHERE id = v_tid FOR UPDATE;
  INSERT INTO public.visit_timing_protocols (visit_id, timing_id, added_by) VALUES (_visit_id, v_tid, v_uid)
  ON CONFLICT (visit_id) DO NOTHING;
  UPDATE public.visit_timings
     SET visit_kind = COALESCE(_visit_kind, t.visit_kind), planned_minutes = COALESCE(_planned_minutes, t.planned_minutes)
   WHERE id = v_tid RETURNING * INTO n;
  INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value)
  VALUES (v_tid, v_uid, 'attach_protocol', 'manual', public._visit_timing_snapshot(t), public._visit_timing_snapshot(n));
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $$;

CREATE FUNCTION public.visit_timing_manual_start(
  _visit_id uuid, _restart boolean DEFAULT false, _visit_kind text DEFAULT NULL,
  _planned_minutes integer DEFAULT NULL, _delay_seconds integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := public._visit_timing_actor(); t public.visit_timings; n public.visit_timings;
BEGIN
  SELECT * INTO t FROM public.visit_timings WHERE id = public._visit_timing_resolve(_visit_id) FOR UPDATE;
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
END $$;

CREATE FUNCTION public.visit_timing_end(
  _visit_id uuid, _source text DEFAULT 'manual', _delay_seconds integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  v_reason := public._visit_timing_implausible(t.started_at, now());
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
END $$;

CREATE OR REPLACE FUNCTION public.visit_timing_set_plan(_visit_id uuid, _visit_kind text, _planned_minutes integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := public._visit_timing_actor(); t public.visit_timings; n public.visit_timings;
BEGIN
  SELECT * INTO t FROM public.visit_timings WHERE id = public._visit_timing_resolve(_visit_id) FOR UPDATE;
  IF NOT FOUND THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'no_timing');
  END IF;
  IF t.doctor_id <> v_uid THEN
    RAISE EXCEPTION 'visit_timing: started by another doctor' USING ERRCODE = '42501';
  END IF;
  UPDATE public.visit_timings
     SET visit_kind = COALESCE(_visit_kind, t.visit_kind), planned_minutes = COALESCE(_planned_minutes, t.planned_minutes)
   WHERE id = t.id RETURNING * INTO n;
  IF n.visit_kind <> t.visit_kind OR n.planned_minutes <> t.planned_minutes THEN
    INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value)
    VALUES (t.id, v_uid, 'plan_change', 'manual', public._visit_timing_snapshot(t), public._visit_timing_snapshot(n));
  END IF;
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $$;

CREATE OR REPLACE FUNCTION public.visit_timing_correct(
  _visit_id uuid, _started_at timestamptz, _ended_at timestamptz, _visit_kind text, _planned_minutes integer, _reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  IF t.doctor_id <> v_uid AND NOT public.has_role(v_uid, 'admin') THEN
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
END $$;

-- ===== Права =====
REVOKE EXECUTE ON FUNCTION
  public._visit_timing_resolve(uuid), public._visit_timing_active_id(uuid, uuid),
  public._visit_timing_late_reason(integer, text)
FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION
  public.visit_timing_start(uuid, text, text, integer, integer),
  public.visit_timing_attach(uuid, text, integer),
  public.visit_timing_manual_start(uuid, boolean, text, integer, integer),
  public.visit_timing_end(uuid, text, integer)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.visit_timing_start(uuid, text, text, integer, integer),
  public.visit_timing_attach(uuid, text, integer),
  public.visit_timing_manual_start(uuid, boolean, text, integer, integer),
  public.visit_timing_end(uuid, text, integer)
TO authenticated, service_role;