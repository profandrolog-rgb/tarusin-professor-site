-- Уведомление о новой заявке: функция триггера передаёт x-webhook-secret из Vault
-- (appointment_webhook_secret). Значение секрета хранится только в Vault и в
-- Edge-секрете APPOINTMENT_WEBHOOK_SECRET, в репозитории его нет.
-- Применено вручную в SQL-редакторе Cloud 03.12.2026 (агенту Lovable запрещено
-- применять SQL, читающий Vault). Идемпотентно: CREATE OR REPLACE.

CREATE OR REPLACE FUNCTION public.notify_appointment_telegram()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _secret text;
  _headers jsonb := jsonb_build_object(
    'Content-Type', 'application/json',
    'apikey', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJwYndraXp2dnl0aHFvdGN5ZmlpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njk1Njc2MTQsImV4cCI6MjA4NTE0MzYxNH0.iv_pLSj27wOMUmfY0HOJ91bPm1u-b4wjiScYrP03bww'
  );
BEGIN
  BEGIN
    SELECT decrypted_secret INTO _secret
      FROM vault.decrypted_secrets
     WHERE name = 'appointment_webhook_secret'
     LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    _secret := NULL;
  END;

  IF _secret IS NOT NULL AND _secret <> '' THEN
    _headers := _headers || jsonb_build_object('x-webhook-secret', _secret);
  END IF;

  PERFORM net.http_post(
    url := 'https://bpbwkizvvythqotcyfii.supabase.co/functions/v1/notify-telegram-appointment',
    headers := _headers,
    body := jsonb_build_object('record', to_jsonb(NEW))
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- never block the insert if notification fails
  RAISE WARNING 'Telegram notify failed: %', SQLERRM;
  RETURN NEW;
END;
$function$;
