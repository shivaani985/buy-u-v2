-- =============================================================================
-- Buy-U Phase A-B — Admin Functional, Security & Data Corrections
-- STATUS: PROPOSAL ONLY — DO NOT APPLY TO HOSTED DB WITHOUT EXPLICIT APPROVAL
-- TARGET PROJECT: duwwlcpdidrxkixvflag
-- =============================================================================

BEGIN;

-- 1. Admin-target protection + unique per-event notification dedupe in admin_moderate_user_atomic()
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
  v_audit_id bigint;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'MODERATION_REASON_REQUIRED';
  END IF;

  -- Protect all administrator accounts (including self) from ordinary member moderation
  IF p_target_user_id = v_uid
     OR EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id = p_target_user_id) THEN
    RAISE EXCEPTION 'CANNOT_MODERATE_ADMIN_ACCOUNT' USING ERRCODE = '42501';
  END IF;

  SELECT p.* INTO v_prof FROM public.profiles p WHERE p.id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  IF v_act = 'warn' THEN
    IF v_prof.status = 'closed' THEN
      RAISE EXCEPTION 'CANNOT_MODIFY_CLOSED_ACCOUNT';
    END IF;
    v_next_status := v_prof.status;
  ELSIF v_act IN ('restrict', 'suspend') THEN
    IF v_prof.status = 'closed' THEN
      RAISE EXCEPTION 'CANNOT_MODIFY_CLOSED_ACCOUNT';
    END IF;
    v_act := 'suspend';
    v_next_status := 'suspended';
  ELSIF v_act = 'restore' THEN
    IF v_prof.status = 'closed' THEN
      RAISE EXCEPTION 'CANNOT_MODIFY_CLOSED_ACCOUNT';
    END IF;
    v_next_status := 'active';
  ELSE
    RAISE EXCEPTION 'INVALID_USER_MODERATION_ACTION';
  END IF;

  UPDATE public.profiles
  SET status = v_next_status,
      restriction_reason = CASE WHEN v_next_status = 'active' THEN NULL ELSE v_reason END,
      updated_at = v_now
  WHERE id = v_prof.id;

  v_audit_id := public.log_admin_audit_internal(
    v_uid, 'user_' || v_act, 'user', v_prof.id, v_reason,
    jsonb_build_object('previous_status', v_prof.status, 'new_status', v_next_status)
  );

  -- Unique per-audit-event dedupe key prevents second-resolution collisions
  PERFORM public.safe_insert_notification(
    v_prof.id,
    'account_' || v_act,
    CASE v_act
      WHEN 'warn' THEN 'Account warning from Buy-U Moderation'
      WHEN 'suspend' THEN 'Account suspended'
      ELSE 'Account restored to active'
    END,
    v_reason,
    '/account',
    'mod-user-' || v_prof.id::text || '-' || v_audit_id::text
  );

  RETURN v_next_status;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_moderate_user_atomic(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_moderate_user_atomic(uuid, text, text) TO authenticated;

-- 2. Admin notification trigger when a new community report is submitted
CREATE OR REPLACE FUNCTION public.phase_ab_notify_report_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code text := COALESCE(NULLIF(trim(NEW.report_code), ''), 'RPT-' || upper(left(NEW.id::text, 6)));
  v_title text := CASE
    WHEN lower(COALESCE(NEW.priority, '')) = 'high' THEN 'High-priority community report'
    ELSE 'New community report submitted'
  END;
BEGIN
  PERFORM public.phase_ib_notify_admins(
    'report_submitted',
    v_title,
    'Report ' || v_code || ' (' || COALESCE(NEW.target_kind, 'item') || '): ' || left(COALESCE(NEW.reason, 'Policy violation'), 180),
    '/admin?tab=reports&report=' || NEW.id::text || '#report-' || NEW.id::text,
    'ab-report-submitted-' || NEW.id::text
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Phase A-B report submission notification failed (SQLSTATE %)', SQLSTATE;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.phase_ab_notify_report_submitted() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_phase_ab_notify_admins_report_submitted ON public.reports;
CREATE TRIGGER trg_phase_ab_notify_admins_report_submitted
  AFTER INSERT ON public.reports
  FOR EACH ROW
  EXECUTE FUNCTION public.phase_ab_notify_report_submitted();

-- 3. Separate participant dedupe keys on dispute responses (seller vs buyer)
CREATE OR REPLACE FUNCTION public.phase_ib_notify_dispute_response()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.seller_responded_at IS NULL AND NEW.seller_responded_at IS NOT NULL THEN
    PERFORM public.phase_ib_notify_admins(
      'dispute_response',
      'Seller dispute response received',
      'Seller responded to dispute ' || NEW.dispute_code || '.',
      '/admin?dispute=' || NEW.dispute_code || '#dispute-' || NEW.id::text,
      'ib-dispute-response-seller-' || NEW.id::text
    );
  END IF;

  IF OLD.buyer_responded_at IS NULL AND NEW.buyer_responded_at IS NOT NULL THEN
    PERFORM public.phase_ib_notify_admins(
      'dispute_response',
      'Buyer dispute response received',
      'Buyer responded to dispute ' || NEW.dispute_code || '.',
      '/admin?dispute=' || NEW.dispute_code || '#dispute-' || NEW.id::text,
      'ib-dispute-response-buyer-' || NEW.id::text
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Phase I-B dispute response notification failed (SQLSTATE %)', SQLSTATE;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.phase_ib_notify_dispute_response() FROM PUBLIC, anon, authenticated, service_role;

-- 4. Transactional admin audit logging for dispute transitions & refund executions
CREATE OR REPLACE FUNCTION public.phase_ab_audit_dispute_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'under_review' AND NEW.under_review_by IS NOT NULL THEN
    PERFORM public.log_admin_audit_internal(
      NEW.under_review_by,
      'dispute_under_review',
      'dispute',
      NEW.id,
      'Dispute marked under review',
      jsonb_build_object(
        'target_ref', NEW.dispute_code,
        'order_id', NEW.order_id,
        'previous_status', OLD.status,
        'new_status', NEW.status
      )
    );
  ELSIF OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'resolved' AND NEW.resolved_by IS NOT NULL THEN
    PERFORM public.log_admin_audit_internal(
      NEW.resolved_by,
      'dispute_resolved',
      'dispute',
      NEW.id,
      COALESCE(NULLIF(left(trim(COALESCE(NEW.resolution_explanation, '')), 240), ''), 'Dispute resolved'),
      jsonb_build_object(
        'target_ref', NEW.dispute_code,
        'order_id', NEW.order_id,
        'resolution_type', NEW.resolution_type,
        'refund_amount_sen', COALESCE(NEW.refund_amount_sen, 0),
        'refund_execution_status', NEW.refund_execution_status
      )
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.phase_ab_audit_dispute_transition() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_phase_ab_audit_dispute_transition ON public.order_disputes;
CREATE TRIGGER trg_phase_ab_audit_dispute_transition
  AFTER UPDATE OF status ON public.order_disputes
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('under_review', 'resolved'))
  EXECUTE FUNCTION public.phase_ab_audit_dispute_transition();

CREATE OR REPLACE FUNCTION public.phase_ab_audit_refund_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status
     AND NEW.status IN ('succeeded', 'failed', 'reconciliation_required')
     AND NEW.initiated_by IS NOT NULL THEN
    PERFORM public.log_admin_audit_internal(
      NEW.initiated_by,
      'refund_' || NEW.status,
      'refund',
      NEW.id,
      COALESCE(
        NULLIF(left(trim(COALESCE(NEW.failure_reason, NEW.reconciliation_reason, '')), 240), ''),
        'Simulated refund ' || NEW.status
      ),
      jsonb_build_object(
        'target_ref', NEW.refund_code,
        'order_id', NEW.order_id,
        'refund_type', NEW.refund_type,
        'refund_amount_sen', NEW.refund_amount_sen,
        'refund_ref', NEW.refund_ref,
        'execution_initiator_id', NEW.initiated_by
      )
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.phase_ab_audit_refund_transition() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_phase_ab_audit_refund_transition ON public.order_refunds;
CREATE TRIGGER trg_phase_ab_audit_refund_transition
  AFTER UPDATE OF status ON public.order_refunds
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('succeeded', 'failed', 'reconciliation_required'))
  EXECUTE FUNCTION public.phase_ab_audit_refund_transition();

-- 5. Admin-initiated safe recovery audit logging (service_role only; separates recovery admin from initiator)
DROP FUNCTION IF EXISTS public.admin_log_financial_recovery_audit(uuid, text, uuid, text, text);
CREATE OR REPLACE FUNCTION public.admin_log_financial_recovery_audit(
  p_admin_id uuid,
  p_entity_type text,
  p_entity_id uuid,
  p_outcome text,
  p_target_ref text DEFAULT NULL,
  p_initiator_id uuid DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_outcome text := lower(trim(COALESCE(p_outcome, '')));
BEGIN
  IF p_admin_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.admin_users au WHERE au.user_id = p_admin_id AND au.active = true
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  IF p_entity_type NOT IN ('refund', 'withdrawal') OR p_entity_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_ENTITY_TYPE';
  END IF;
  IF v_outcome NOT IN ('paid', 'succeeded', 'failed', 'held_uncertain') THEN
    RAISE EXCEPTION 'NON_AUDITABLE_RECOVERY_OUTCOME';
  END IF;

  RETURN public.log_admin_audit_internal(
    p_admin_id,
    'financial_recovery_' || p_entity_type,
    p_entity_type,
    p_entity_id,
    'Admin safe recovery check outcome: ' || v_outcome,
    jsonb_strip_nulls(jsonb_build_object(
      'target_ref', NULLIF(trim(COALESCE(p_target_ref, '')), ''),
      'outcome', v_outcome,
      'recovery_admin_id', p_admin_id,
      'execution_initiator_id', p_initiator_id
    ))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_log_financial_recovery_audit(uuid, text, uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_log_financial_recovery_audit(uuid, text, uuid, text, text, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
