-- ===== Учёт длительности приёмов: таблицы =====
CREATE TABLE public.visit_timings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id uuid NOT NULL UNIQUE REFERENCES public.patient_visits(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL,
  visit_kind text NOT NULL DEFAULT 'other',
  planned_minutes integer NOT NULL DEFAULT 30,
  started_at timestamptz NOT NULL,
  start_source text NOT NULL,
  ended_at timestamptz,
  end_source text,
  needs_review boolean NOT NULL DEFAULT false,
  review_reason text,
  paid_amount numeric(12,2),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visit_timings_visit_id_idx ON public.visit_timings (visit_id);
CREATE INDEX visit_timings_doctor_started_idx ON public.visit_timings (doctor_id, started_at DESC);
COMMENT ON TABLE public.visit_timings IS 'Фактическая длительность приёма: одна строка на визит, без медицинских данных. Запись только через функции visit_timing_*.';

CREATE TABLE public.visit_timing_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  timing_id uuid NOT NULL REFERENCES public.visit_timings(id) ON DELETE CASCADE,
  actor_id uuid,
  event_type text NOT NULL,
  source text,
  old_value jsonb,
  new_value jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visit_timing_events_timing_idx ON public.visit_timing_events (timing_id, created_at);
COMMENT ON TABLE public.visit_timing_events IS 'Журнал отметок времени приёма: только добавление, только отметки времени/тип/интервал.';

REVOKE ALL ON public.visit_timings, public.visit_timing_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.visit_timings, public.visit_timing_events TO authenticated;
GRANT ALL ON public.visit_timings, public.visit_timing_events TO service_role;

ALTER TABLE public.visit_timings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visit_timing_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins read all visit timings" ON public.visit_timings
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Surgeons read own visit timings" ON public.visit_timings
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'surgeon') AND doctor_id = auth.uid());
CREATE POLICY "Admins read all visit timing events" ON public.visit_timing_events
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Surgeons read own visit timing events" ON public.visit_timing_events
  FOR SELECT TO authenticated USING (
    public.has_role(auth.uid(), 'surgeon')
    AND EXISTS (SELECT 1 FROM public.visit_timings t WHERE t.id = visit_timing_events.timing_id AND t.doctor_id = auth.uid())
  );

-- ===== Проверка значений (триггер, без now() в CHECK) =====
CREATE FUNCTION public.visit_timings_validate() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.visit_kind NOT IN ('primary','repeat','consult_uzi','varicocele_complex','uzi','postop','dressing','other') THEN
    RAISE EXCEPTION 'visit_timing: bad visit_kind' USING ERRCODE = '22023';
  END IF;
  IF NEW.planned_minutes NOT IN (30, 60) THEN
    RAISE EXCEPTION 'visit_timing: bad planned_minutes' USING ERRCODE = '22023';
  END IF;
  IF NEW.start_source NOT IN ('auto_create','manual','correction') THEN
    RAISE EXCEPTION 'visit_timing: bad start_source' USING ERRCODE = '22023';
  END IF;
  IF NEW.ended_at IS NULL THEN
    NEW.end_source := NULL;
  ELSE
    IF NEW.end_source IS NULL OR NEW.end_source NOT IN ('manual','auto_next_visit','auto_close','correction') THEN
      RAISE EXCEPTION 'visit_timing: bad end_source' USING ERRCODE = '22023';
    END IF;
    IF NEW.ended_at <= NEW.started_at THEN
      RAISE EXCEPTION 'visit_timing: end before start' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF NEW.paid_amount IS NOT NULL AND NEW.paid_amount < 0 THEN
    RAISE EXCEPTION 'visit_timing: bad paid_amount' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.visit_id <> OLD.visit_id OR NEW.doctor_id <> OLD.doctor_id THEN
      RAISE EXCEPTION 'visit_timing: visit and doctor are immutable' USING ERRCODE = '22023';
    END IF;
    NEW.created_at := OLD.created_at;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER visit_timings_validate_trg BEFORE INSERT OR UPDATE ON public.visit_timings
  FOR EACH ROW EXECUTE FUNCTION public.visit_timings_validate();

CREATE FUNCTION public.visit_timing_events_no_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'visit_timing_events is append-only' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER visit_timing_events_no_update_trg BEFORE UPDATE ON public.visit_timing_events
  FOR EACH ROW EXECUTE FUNCTION public.visit_timing_events_no_update();

-- ===== Настройки (одно место для порогов) =====
CREATE FUNCTION public.visit_timing_config() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT jsonb_build_object('auto_start_window_minutes', 10, 'implausible_minutes', 180)
$$;

-- ===== Внутренние помощники (клиенту недоступны) =====
CREATE FUNCTION public._visit_timing_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT (public.has_role(v_uid, 'admin') OR public.has_role(v_uid, 'surgeon')) THEN
    RAISE EXCEPTION 'visit_timing: forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN v_uid;
END $$;

CREATE FUNCTION public._visit_timing_snapshot(_t public.visit_timings) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'started_at', _t.started_at, 'start_source', _t.start_source,
    'ended_at', _t.ended_at, 'end_source', _t.end_source,
    'visit_kind', _t.visit_kind, 'planned_minutes', _t.planned_minutes,
    'needs_review', _t.needs_review)
$$;

CREATE FUNCTION public._visit_timing_result(_visit_id uuid, _uid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.visit_timings; v_admin boolean := public.has_role(_uid, 'admin');
BEGIN
  SELECT * INTO t FROM public.visit_timings WHERE visit_id = _visit_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('timing', NULL, 'server_now', clock_timestamp(), 'own', false, 'is_admin', v_admin);
  END IF;
  IF t.doctor_id <> _uid AND NOT v_admin THEN
    RETURN jsonb_build_object('timing', NULL, 'other_doctor', true, 'server_now', clock_timestamp(), 'own', false, 'is_admin', false);
  END IF;
  RETURN jsonb_build_object('timing', to_jsonb(t), 'server_now', clock_timestamp(),
    'own', t.doctor_id = _uid, 'is_admin', v_admin);
END $$;

CREATE FUNCTION public._visit_timing_implausible(_started timestamptz, _ended timestamptz) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE v_max integer := (public.visit_timing_config()->>'implausible_minutes')::integer;
BEGIN
  IF (_started AT TIME ZONE 'Europe/Moscow')::date <> (_ended AT TIME ZONE 'Europe/Moscow')::date THEN
    RETURN 'Нет отметки окончания: приём начат в другой день';
  END IF;
  IF _ended - _started > make_interval(mins => v_max) THEN
    RETURN 'Нет отметки окончания: приём длится дольше ' || (v_max / 60)::text || ' ч';
  END IF;
  RETURN NULL;
END $$;

-- Закрывает другие незавершённые приёмы ЭТОГО ЖЕ врача; чужие не трогает.
CREATE FUNCTION public._visit_timing_close_others(_uid uuid, _except_visit uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.visit_timings; n public.visit_timings; v_reason text;
BEGIN
  FOR r IN SELECT * FROM public.visit_timings
           WHERE doctor_id = _uid AND ended_at IS NULL AND needs_review = false AND visit_id <> _except_visit
           ORDER BY started_at FOR UPDATE
  LOOP
    v_reason := public._visit_timing_implausible(r.started_at, now());
    IF v_reason IS NOT NULL THEN
      UPDATE public.visit_timings SET needs_review = true, review_reason = v_reason WHERE id = r.id RETURNING * INTO n;
      INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value, reason)
      VALUES (r.id, _uid, 'flag_review', 'auto_next_visit', public._visit_timing_snapshot(r), public._visit_timing_snapshot(n), v_reason);
    ELSE
      UPDATE public.visit_timings SET ended_at = now(), end_source = 'auto_next_visit' WHERE id = r.id RETURNING * INTO n;
      INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value)
      VALUES (r.id, _uid, 'end', 'auto_next_visit', public._visit_timing_snapshot(r), public._visit_timing_snapshot(n));
    END IF;
  END LOOP;
END $$;

-- ===== Публичные функции =====
CREATE FUNCTION public.visit_timing_get(_visit_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := public._visit_timing_actor();
BEGIN
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $$;

CREATE FUNCTION public.visit_timing_start(
  _visit_id uuid, _source text DEFAULT 'auto_create', _visit_kind text DEFAULT NULL, _planned_minutes integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := public._visit_timing_actor();
  t public.visit_timings;
  pv record;
  v_window integer := (public.visit_timing_config()->>'auto_start_window_minutes')::integer;
BEGIN
  IF _source IS NULL OR _source NOT IN ('auto_create', 'manual') THEN
    RAISE EXCEPTION 'visit_timing: bad source' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('visit_timing:' || v_uid::text, 0));

  PERFORM 1 FROM public.visit_timings WHERE visit_id = _visit_id;
  IF FOUND THEN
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

  PERFORM public._visit_timing_close_others(v_uid, _visit_id);

  INSERT INTO public.visit_timings (visit_id, doctor_id, visit_kind, planned_minutes, started_at, start_source)
  VALUES (_visit_id, v_uid, COALESCE(_visit_kind, 'other'), COALESCE(_planned_minutes, 30), now(), _source)
  ON CONFLICT (visit_id) DO NOTHING
  RETURNING * INTO t;

  IF FOUND THEN
    INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, new_value)
    VALUES (t.id, v_uid, 'start', _source, public._visit_timing_snapshot(t));
  END IF;
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $$;

CREATE FUNCTION public.visit_timing_manual_start(
  _visit_id uuid, _restart boolean DEFAULT false, _visit_kind text DEFAULT NULL, _planned_minutes integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := public._visit_timing_actor(); t public.visit_timings; n public.visit_timings;
BEGIN
  SELECT * INTO t FROM public.visit_timings WHERE visit_id = _visit_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN public.visit_timing_start(_visit_id, 'manual', _visit_kind, _planned_minutes);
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

CREATE FUNCTION public.visit_timing_end(_visit_id uuid, _source text DEFAULT 'manual') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := public._visit_timing_actor(); t public.visit_timings; n public.visit_timings; v_reason text;
BEGIN
  IF _source IS NULL OR _source NOT IN ('manual', 'auto_close') THEN
    RAISE EXCEPTION 'visit_timing: bad source' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.visit_timings WHERE visit_id = _visit_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'no_timing');
  END IF;
  IF t.doctor_id <> v_uid THEN
    RAISE EXCEPTION 'visit_timing: started by another doctor' USING ERRCODE = '42501';
  END IF;
  -- Уже завершён: ручная или исправленная отметка не перезаписывается никогда;
  -- автоматическую отметку может заменить только явное ручное окончание.
  IF t.ended_at IS NOT NULL AND NOT (_source = 'manual' AND t.end_source IN ('auto_next_visit', 'auto_close')) THEN
    RETURN public._visit_timing_result(_visit_id, v_uid);
  END IF;
  v_reason := public._visit_timing_implausible(t.started_at, now());
  IF v_reason IS NOT NULL THEN
    IF t.ended_at IS NULL AND NOT t.needs_review THEN
      UPDATE public.visit_timings SET needs_review = true, review_reason = v_reason WHERE id = t.id RETURNING * INTO n;
      INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value, reason)
      VALUES (t.id, v_uid, 'flag_review', _source, public._visit_timing_snapshot(t), public._visit_timing_snapshot(n), v_reason);
    END IF;
    RETURN public._visit_timing_result(_visit_id, v_uid) || jsonb_build_object('skipped', 'implausible');
  END IF;
  UPDATE public.visit_timings
     SET ended_at = now(), end_source = _source, needs_review = false, review_reason = NULL
   WHERE id = t.id RETURNING * INTO n;
  INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value)
  VALUES (t.id, v_uid, 'end', _source, public._visit_timing_snapshot(t), public._visit_timing_snapshot(n));
  RETURN public._visit_timing_result(_visit_id, v_uid);
END $$;

CREATE FUNCTION public.visit_timing_set_plan(_visit_id uuid, _visit_kind text, _planned_minutes integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := public._visit_timing_actor(); t public.visit_timings; n public.visit_timings;
BEGIN
  SELECT * INTO t FROM public.visit_timings WHERE visit_id = _visit_id FOR UPDATE;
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

CREATE FUNCTION public.visit_timing_correct(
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
  SELECT * INTO t FROM public.visit_timings WHERE visit_id = _visit_id FOR UPDATE;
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

-- ===== Отчёт (только администратор): обезличенные строки =====
CREATE FUNCTION public.analytics_visit_timing_rows(_from date DEFAULT NULL, _to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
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
             THEN round((extract(epoch FROM t.ended_at - t.started_at) / 60.0)::numeric, 1) END AS duration_minutes,
        t.start_source, t.end_source, t.needs_review, t.paid_amount
      FROM public.visit_timings t
      WHERE (_from IS NULL OR (t.started_at AT TIME ZONE 'Europe/Moscow')::date >= _from)
        AND (_to IS NULL OR (t.started_at AT TIME ZONE 'Europe/Moscow')::date <= _to)
    ) x
  ), '[]'::jsonb);
END $$;

-- ===== Права на функции =====
REVOKE EXECUTE ON FUNCTION
  public.visit_timings_validate(), public.visit_timing_events_no_update(),
  public._visit_timing_actor(), public._visit_timing_snapshot(public.visit_timings),
  public._visit_timing_result(uuid, uuid), public._visit_timing_implausible(timestamptz, timestamptz),
  public._visit_timing_close_others(uuid, uuid)
FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION
  public.visit_timing_config(), public.visit_timing_get(uuid),
  public.visit_timing_start(uuid, text, text, integer),
  public.visit_timing_manual_start(uuid, boolean, text, integer),
  public.visit_timing_end(uuid, text),
  public.visit_timing_set_plan(uuid, text, integer),
  public.visit_timing_correct(uuid, timestamptz, timestamptz, text, integer, text),
  public.analytics_visit_timing_rows(date, date)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.visit_timing_config(), public.visit_timing_get(uuid),
  public.visit_timing_start(uuid, text, text, integer),
  public.visit_timing_manual_start(uuid, boolean, text, integer),
  public.visit_timing_end(uuid, text),
  public.visit_timing_set_plan(uuid, text, integer),
  public.visit_timing_correct(uuid, timestamptz, timestamptz, text, integer, text),
  public.analytics_visit_timing_rows(date, date)
TO authenticated, service_role;