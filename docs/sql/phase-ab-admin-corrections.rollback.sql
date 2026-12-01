-- =============================================================================
-- Buy-U Phase A-B — Rollback Script
-- Restores pre-Phase A-B trigger/function definitions safely.
-- =============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_phase_ab_notify_admins_report_submitted ON public.reports;
DROP FUNCTION IF EXISTS public.phase_ab_notify_report_submitted();

DROP TRIGGER IF EXISTS trg_phase_ab_audit_dispute_transition ON public.order_disputes;
DROP FUNCTION IF EXISTS public.phase_ab_audit_dispute_transition();

DROP TRIGGER IF EXISTS trg_phase_ab_audit_refund_transition ON public.order_refunds;
DROP FUNCTION IF EXISTS public.phase_ab_audit_refund_transition();

DROP FUNCTION IF EXISTS public.admin_log_financial_recovery_audit(uuid, text, uuid, text, text, uuid);
DROP FUNCTION IF EXISTS public.admin_log_financial_recovery_audit(uuid, text, uuid, text, text);

-- Restore original Phase I-B dispute response notification function
CREATE OR REPLACE FUNCTION public.phase_ib_notify_dispute_response()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.phase_ib_notify_admins(
    'dispute_response','Dispute response received','A participant responded to dispute ' || NEW.dispute_code || '.',
    '/admin?dispute=' || NEW.dispute_code || '#dispute-' || NEW.id::text,'ib-dispute-response-' || NEW.id::text
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Phase I-B dispute response notification failed (SQLSTATE %)', SQLSTATE;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.phase_ib_notify_dispute_response() FROM PUBLIC, anon, authenticated, service_role;

-- Restore Phase 7-9 admin_moderate_user_atomic() without admin-target guard
CREATE OR REPLACE FUNCTION public.admin_moderate_user_atomic(
  p_target_user_id uuid,
  p_action text,
  p_reason text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_prof public.profiles;
  v_act text := lower(trim(COALESCE(p_action, '')));
  v_reason text := trim(COALESCE(p_reason, ''));
  v_next_status text;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  IF length(v_reason) < 5 THEN RAISE EXCEPTION 'MODERATION_REASON_REQUIRED'; END IF;

  SELECT p.* INTO v_prof FROM public.profiles p WHERE p.id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;

  IF v_act = 'warn' THEN
    v_next_status := v_prof.status;
  ELSIF v_act IN ('restrict', 'suspend') THEN
    IF v_prof.status = 'closed' THEN RAISE EXCEPTION 'CANNOT_MODIFY_CLOSED_ACCOUNT'; END IF;
    v_next_status := 'suspended';
  ELSIF v_act = 'restore' THEN
    IF v_prof.status = 'closed' THEN RAISE EXCEPTION 'CANNOT_MODIFY_CLOSED_ACCOUNT'; END IF;
    v_next_status := 'active';
  ELSE
    RAISE EXCEPTION 'INVALID_USER_MODERATION_ACTION';
  END IF;

  UPDATE public.profiles
  SET status = v_next_status,
      restriction_reason = CASE WHEN v_next_status = 'active' THEN NULL ELSE v_reason END,
      updated_at = v_now
  WHERE id = v_prof.id;

  PERFORM public.log_admin_audit_internal(
    v_uid, 'user_' || v_act, 'user', v_prof.id, v_reason,
    jsonb_build_object('previous_status', v_prof.status, 'new_status', v_next_status)
  );

  PERFORM public.safe_insert_notification(
    v_prof.id,
    'account_' || v_act,
    CASE v_act
      WHEN 'warn' THEN 'Account warning from Buy-U Moderation'
      WHEN 'restrict' THEN 'Account suspended / restricted'
      WHEN 'suspend' THEN 'Account suspended'
      ELSE 'Account restored to active'
    END,
    v_reason,
    '/account',
    'mod-user-' || v_prof.id::text || '-' || extract(epoch from v_now)::bigint::text
  );

  RETURN v_next_status;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_moderate_user_atomic(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_moderate_user_atomic(uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
