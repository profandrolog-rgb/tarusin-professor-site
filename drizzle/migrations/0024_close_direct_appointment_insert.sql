-- Apply only after the protected form is published and verified.
-- Keep admin read/update/delete policies and existing notification triggers intact.
DROP POLICY "Anyone can submit appointment request" ON public.appointment_requests;
GRANT INSERT ON public.appointment_requests TO service_role;
REVOKE INSERT ON public.appointment_requests FROM anon, authenticated;
