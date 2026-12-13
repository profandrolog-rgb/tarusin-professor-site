-- Ведущий протокол замера можно сменить только из триггера переноса (флаг действует до конца транзакции и сразу сбрасывается).
CREATE OR REPLACE FUNCTION public.visit_timings_validate() RETURNS trigger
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
    IF NEW.doctor_id <> OLD.doctor_id THEN
      RAISE EXCEPTION 'visit_timing: visit and doctor are immutable' USING ERRCODE = '22023';
    END IF;
    IF NEW.visit_id <> OLD.visit_id
       AND COALESCE(current_setting('visit_timing.reassign_lead', true), '') <> OLD.id::text THEN
      RAISE EXCEPTION 'visit_timing: visit and doctor are immutable' USING ERRCODE = '22023';
    END IF;
    NEW.created_at := OLD.created_at;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;

-- Удаление ведущего протокола: если в приёме остались другие протоколы, замер сохраняется и переходит к самому раннему из них.
CREATE FUNCTION public.visit_timings_keep_on_lead_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _next uuid;
BEGIN
  BEGIN
    -- Срабатывает только когда сам ведущий протокол уже удалён (каскад), а не при прямом удалении замера.
    IF EXISTS (SELECT 1 FROM public.patient_visits WHERE id = OLD.visit_id) THEN
      RETURN OLD;
    END IF;
    SELECT l.visit_id INTO _next
    FROM public.visit_timing_protocols l
    JOIN public.patient_visits p ON p.id = l.visit_id
    WHERE l.timing_id = OLD.id
    ORDER BY l.created_at, l.visit_id
    LIMIT 1;
    IF _next IS NULL THEN
      RETURN OLD;
    END IF;
    PERFORM set_config('visit_timing.reassign_lead', OLD.id::text, true);
    UPDATE public.visit_timings SET visit_id = _next WHERE id = OLD.id;
    PERFORM set_config('visit_timing.reassign_lead', '', true);
    DELETE FROM public.visit_timing_protocols WHERE visit_id = _next;
    INSERT INTO public.visit_timing_events (timing_id, actor_id, event_type, source, old_value, new_value, reason)
    VALUES (OLD.id, auth.uid(), 'lead_reassigned', 'system',
            jsonb_build_object('visit_id', OLD.visit_id), jsonb_build_object('visit_id', _next),
            'Ведущий протокол удалён, замер перенесён на оставшийся протокол приёма');
    RETURN NULL;
  EXCEPTION WHEN OTHERS THEN
    -- Удаление протокола не должно срываться из-за учёта времени: при сбое замер удаляется как раньше.
    PERFORM set_config('visit_timing.reassign_lead', '', true);
    RETURN OLD;
  END;
END $$;
REVOKE EXECUTE ON FUNCTION public.visit_timings_keep_on_lead_delete() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER visit_timings_keep_on_lead_delete_trg BEFORE DELETE ON public.visit_timings
  FOR EACH ROW EXECUTE FUNCTION public.visit_timings_keep_on_lead_delete();