-- Apply after transactional-email.sql. Capture remains disarmed.
BEGIN;

CREATE FUNCTION public.renew_transactional_email_readiness()
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE buyu_email.activation
  SET ready_until = clock_timestamp() + interval '5 minutes'
  WHERE singleton AND enabled_at <= clock_timestamp();
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.renew_transactional_email_readiness() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.renew_transactional_email_readiness() TO service_role;

COMMIT;
