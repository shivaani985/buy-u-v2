BEGIN;

CREATE OR REPLACE FUNCTION public.notify_admins_dispute_opened()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order_code text;
BEGIN
  SELECT o.order_code INTO v_order_code
  FROM public.orders o
  WHERE o.id = NEW.order_id;

  IF v_order_code IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (user_id, kind, title, body, href, dedupe_key)
  SELECT
    au.user_id,
    'dispute_opened',
    'New Dispute Requires Review',
    'Dispute ' || NEW.dispute_code || ' opened for order #' || v_order_code || '.',
    '/admin?dispute=' || NEW.dispute_code || '#dispute-' || NEW.id::text,
    'admin-dispute-opened-' || NEW.id::text
  FROM public.admin_users au
  JOIN public.profiles p ON p.id = au.user_id
  JOIN auth.users u ON u.id = au.user_id
  WHERE au.active = true
    AND lower(COALESCE(p.status, '')) = 'active'
    AND u.email_confirmed_at IS NOT NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())
    AND u.deleted_at IS NULL
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_admins_dispute_opened() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_notify_admins_dispute_opened ON public.order_disputes;
CREATE TRIGGER trg_notify_admins_dispute_opened
  AFTER INSERT ON public.order_disputes
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_admins_dispute_opened();

COMMIT;
