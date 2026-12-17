ALTER TABLE public.prescriptions
  ADD COLUMN IF NOT EXISTS extemporaneous_doses integer,
  ADD COLUMN IF NOT EXISTS extemporaneous_total_volume numeric;

ALTER TABLE public.prescriptions
  ADD CONSTRAINT prescriptions_extemporaneous_doses_positive
    CHECK (extemporaneous_doses IS NULL OR extemporaneous_doses > 0),
  ADD CONSTRAINT prescriptions_extemporaneous_total_volume_positive
    CHECK (extemporaneous_total_volume IS NULL OR extemporaneous_total_volume > 0);

COMMENT ON COLUMN public.prescriptions.extemporaneous_doses IS 'Da tales doses numero: количество доз экстемпоральной прописи (ингредиенты на одну дозу)';
COMMENT ON COLUMN public.prescriptions.extemporaneous_total_volume IS 'Общий объём жидкой экстемпоральной формы, мл (печатается как «ad N ml»)';