BEGIN;
-- BEGIN EMBEDDED MIGRATION BODY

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

-- END EMBEDDED MIGRATION BODY

DO $verify$
DECLARE
  v_admin uuid := gen_random_uuid();
  v_admin2 uuid := gen_random_uuid();
  v_buyer uuid := gen_random_uuid();
  v_seller uuid := gen_random_uuid();
  v_closed uuid := gen_random_uuid();
  v_listing uuid := gen_random_uuid();
  v_order uuid := gen_random_uuid();
  v_dispute uuid := gen_random_uuid();
  v_refund uuid := gen_random_uuid();
  v_nonce text := left(replace(gen_random_uuid()::text, '-', ''), 8);
  v_area text;
  v_category text;
  v_report record;
  v_cnt integer;
  v_href text;
  v_audit_id bigint;
  v_details jsonb;
BEGIN
  -- 1. Verify actual function execution privileges for anon / authenticated / service_role
  IF has_function_privilege('anon', 'public.admin_moderate_user_atomic(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'VERIFY_PRIV_FAIL: anon can execute admin_moderate_user_atomic';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.admin_moderate_user_atomic(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'VERIFY_PRIV_FAIL: authenticated cannot execute admin_moderate_user_atomic';
  END IF;
  IF has_function_privilege('anon', 'public.admin_log_financial_recovery_audit(uuid,text,uuid,text,text,uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.admin_log_financial_recovery_audit(uuid,text,uuid,text,text,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.admin_log_financial_recovery_audit(uuid,text,uuid,text,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'VERIFY_PRIV_FAIL: admin_log_financial_recovery_audit grants invalid';
  END IF;
  IF has_function_privilege('authenticated', 'public.phase_ab_notify_report_submitted()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.phase_ib_notify_dispute_response()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.phase_ab_audit_dispute_transition()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.phase_ab_audit_refund_transition()', 'EXECUTE') THEN
    RAISE EXCEPTION 'VERIFY_PRIV_FAIL: trigger helper granted to authenticated';
  END IF;

  -- 2. Create isolated synthetic users, admin_users, listing, order, dispute & refund
  SELECT id INTO STRICT v_area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;
  SELECT id INTO STRICT v_category FROM public.categories WHERE active AND kind = 'product' ORDER BY id LIMIT 1;

  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  SELECT uid, prefix || v_nonce || '@iluv.ums.edu.my', 'x', now(), '{}', '{}', 'authenticated', 'authenticated', now(), now()
  FROM (VALUES (v_admin, 'aba1'), (v_admin2, 'aba2'), (v_buyer, 'abb'), (v_seller, 'abs'), (v_closed, 'abc')) AS f(uid, prefix);

  INSERT INTO public.profiles (id, email, full_name, display_name, university_role, status)
  SELECT uid, prefix || v_nonce || '@iluv.ums.edu.my', 'Synthetic ' || prefix, 'Synthetic ' || prefix,
         CASE WHEN uid IN (v_admin, v_admin2) THEN 'staff' ELSE 'student' END,
         CASE WHEN uid = v_closed THEN 'closed' ELSE 'active' END
  FROM (VALUES (v_admin, 'aba1'), (v_admin2, 'aba2'), (v_buyer, 'abb'), (v_seller, 'abs'), (v_closed, 'abc')) AS f(uid, prefix)
  ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, university_role = EXCLUDED.university_role;

  INSERT INTO public.admin_users (user_id, active) VALUES (v_admin, true), (v_admin2, true);

  INSERT INTO public.listings (id, seller_id, title, description, kind, category_id, collection_area_id, price_sen, quantity, image_paths, rules_acknowledged, status, published_at)
  VALUES (v_listing, v_seller, 'Phase AB Synthetic Listing ' || v_nonce, 'Isolated verification fixture listing.', 'business', v_category, v_area, 1500, 3, ARRAY[v_seller::text || '/fixture.jpg'], true, 'published', now());

  -- 3. Member moderation: unauthorized ordinary member rejected; admin-target blocked; closed blocked; rapid actions do not collide
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  BEGIN
    PERFORM public.admin_moderate_user_atomic(v_seller, 'warn', 'Unauthorized attempt by member');
    RAISE EXCEPTION 'VERIFY_FAIL_MEMBER_MOD_ALLOWED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%FORBIDDEN_ADMIN_ONLY%' THEN
      RAISE EXCEPTION 'VERIFY_UNEXPECTED_MEMBER_MOD: %', SQLERRM;
    END IF;
  END;

  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  BEGIN
    PERFORM public.admin_moderate_user_atomic(v_admin, 'suspend', 'Self moderation block check');
    RAISE EXCEPTION 'VERIFY_FAIL_SELF_ADMIN_MOD_ALLOWED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%CANNOT_MODERATE_ADMIN_ACCOUNT%' THEN
      RAISE EXCEPTION 'VERIFY_UNEXPECTED_SELF_ADMIN_MOD: %', SQLERRM;
    END IF;
  END;
  BEGIN
    PERFORM public.admin_moderate_user_atomic(v_admin2, 'warn', 'Other admin moderation block check');
    RAISE EXCEPTION 'VERIFY_FAIL_OTHER_ADMIN_MOD_ALLOWED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%CANNOT_MODERATE_ADMIN_ACCOUNT%' THEN
      RAISE EXCEPTION 'VERIFY_UNEXPECTED_OTHER_ADMIN_MOD: %', SQLERRM;
    END IF;
  END;
  BEGIN
    PERFORM public.admin_moderate_user_atomic(v_closed, 'restore', 'Closed account guard check');
    RAISE EXCEPTION 'VERIFY_FAIL_CLOSED_ACCOUNT_MOD_ALLOWED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%CANNOT_MODIFY_CLOSED_ACCOUNT%' THEN
      RAISE EXCEPTION 'VERIFY_UNEXPECTED_CLOSED_MOD: %', SQLERRM;
    END IF;
  END;

  -- Rapid warn + suspend + restore in the same second must create 3 distinct notifications (no second-resolution dedupe collision)
  PERFORM public.admin_moderate_user_atomic(v_seller, 'warn', 'First warning moderation reason');
  PERFORM public.admin_moderate_user_atomic(v_seller, 'suspend', 'Second suspend moderation reason');
  PERFORM public.admin_moderate_user_atomic(v_seller, 'restore', 'Third restore moderation reason');

  SELECT count(*) INTO v_cnt
  FROM public.notifications
  WHERE user_id = v_seller AND kind IN ('account_warn', 'account_suspend', 'account_restore');
  IF v_cnt <> 3 THEN
    RAISE EXCEPTION 'VERIFY_FAIL_MOD_NOTIF_COLLISION: expected 3, got %', v_cnt;
  END IF;

  -- 4. Report submission via legitimate submit_report_atomic() RPC triggers exactly 1 alert per active admin with case deep-link
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  SELECT * INTO STRICT v_report
  FROM public.submit_report_atomic('listing', v_listing, 'Spam', 'Synthetic Phase AB report via legitimate RPC.');

  SELECT count(*), min(href) INTO v_cnt, v_href
  FROM public.notifications
  WHERE user_id = v_admin AND dedupe_key = 'ab-report-submitted-' || v_report.out_id::text;
  IF v_cnt <> 1 OR v_href <> '/admin?tab=reports&report=' || v_report.out_id::text || '#report-' || v_report.out_id::text THEN
    RAISE EXCEPTION 'VERIFY_FAIL_REPORT_ADMIN_NOTIF: count=%, href=%', v_cnt, v_href;
  END IF;

  -- 5. Isolated dispute + refund fixture: separate response dedupe keys + dispute/refund audit triggers
  INSERT INTO public.orders (id, order_code, buyer_id, seller_id, source, subtotal_sen, fpx_fee_sen, total_paid_sen, commission_sen, seller_net_sen, status, paid_at, payment_deadline)
  VALUES (v_order, 'AB-' || v_nonce, v_buyer, v_seller, 'cart', 1500, 100, 1600, 30, 1470, 'disputed', now(), now() + interval '15 minutes');

  INSERT INTO public.payments (order_id, provider, bill_code, transaction_ref, amount_sen, status, verified_at)
  VALUES (v_order, 'toyyibpay', 'BILL-AB-' || v_nonce, 'TP-AB-' || v_nonce, 1600, 'paid', now());

  INSERT INTO public.order_disputes (id, dispute_code, order_id, opened_by, reporter_role, reason, reason_code, description, previous_order_status, status)
  VALUES (v_dispute, 'DSP-AB-' || v_nonce, v_order, v_buyer, 'buyer', 'Item not received', 'not_received', 'Synthetic dispute fixture for Phase AB verification.', 'paid', 'open');

  -- Seller responds once -> 1 alert; repeat edit -> still 1 alert; buyer responds -> 2nd distinct alert
  UPDATE public.order_disputes SET seller_response = 'Initial seller response', seller_responded_at = now() WHERE id = v_dispute;
  UPDATE public.order_disputes SET seller_response = 'Edited seller response' WHERE id = v_dispute;
  UPDATE public.order_disputes SET buyer_response = 'Initial buyer response', buyer_responded_at = now() WHERE id = v_dispute;

  SELECT count(*) INTO v_cnt
  FROM public.notifications
  WHERE user_id = v_admin
    AND dedupe_key IN ('ib-dispute-response-seller-' || v_dispute::text, 'ib-dispute-response-buyer-' || v_dispute::text);
  IF v_cnt <> 2 THEN
    RAISE EXCEPTION 'VERIFY_FAIL_DISPUTE_RESPONSE_DEDUPE: expected 2, got %', v_cnt;
  END IF;

  -- Dispute review & resolution transitions -> 2 audit log entries
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  UPDATE public.order_disputes
  SET status = 'under_review', under_review_at = now(), under_review_by = v_admin
  WHERE id = v_dispute;

  UPDATE public.order_disputes
  SET status = 'resolved',
      resolution_type = 'full_refund',
      resolution_explanation = 'Synthetic verified full refund resolution explanation.',
      refund_amount_sen = 1500,
      refund_execution_status = 'pending_execution',
      resolved_by = v_admin,
      resolved_at = now()
  WHERE id = v_dispute;

  SELECT count(*) INTO v_cnt
  FROM public.admin_audit_logs
  WHERE target_kind = 'dispute' AND target_id = v_dispute
    AND action IN ('dispute_under_review', 'dispute_resolved')
    AND admin_id = v_admin;
  IF v_cnt <> 2 THEN
    RAISE EXCEPTION 'VERIFY_FAIL_DISPUTE_AUDIT_COUNT: expected 2, got %', v_cnt;
  END IF;

  -- Refund transition -> audit log entry attributed to execution initiator (v_admin2)
  INSERT INTO public.order_refunds (id, refund_code, dispute_id, order_id, refund_type, refund_amount_sen, commission_reversal_sen, seller_deduction_sen, status, provider, simulation_mode, idempotency_key, initiated_by)
  VALUES (v_refund, 'RFD-AB-' || v_nonce, v_dispute, v_order, 'full_refund', 1500, 30, 1470, 'processing', 'simulated_refund', true, 'rfd-ab-' || v_dispute::text, v_admin2);

  UPDATE public.order_refunds
  SET status = 'succeeded', refund_ref = 'SIM-RFD-AB-' || v_nonce, completed_at = now()
  WHERE id = v_refund;

  SELECT count(*) INTO v_cnt
  FROM public.admin_audit_logs
  WHERE target_kind = 'refund' AND target_id = v_refund AND action = 'refund_succeeded' AND admin_id = v_admin2;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'VERIFY_FAIL_REFUND_AUDIT_COUNT: expected 1, got %', v_cnt;
  END IF;

  -- 6. Recovery audit helper: blocks non-admin, blocks no-op outcomes, distinguishes recovery admin (v_admin) from execution initiator (v_admin2)
  BEGIN
    PERFORM public.admin_log_financial_recovery_audit(v_buyer, 'refund', v_refund, 'succeeded', 'RFD-AB-' || v_nonce, v_admin2);
    RAISE EXCEPTION 'VERIFY_FAIL_NON_ADMIN_RECOVERY_AUDIT';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%FORBIDDEN_ADMIN_ONLY%' THEN
      RAISE EXCEPTION 'VERIFY_UNEXPECTED_RECOVERY_AUTH: %', SQLERRM;
    END IF;
  END;

  BEGIN
    PERFORM public.admin_log_financial_recovery_audit(v_admin, 'refund', v_refund, 'already_succeeded', 'RFD-AB-' || v_nonce, v_admin2);
    RAISE EXCEPTION 'VERIFY_FAIL_NOOP_RECOVERY_AUDIT';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%NON_AUDITABLE_RECOVERY_OUTCOME%' THEN
      RAISE EXCEPTION 'VERIFY_UNEXPECTED_RECOVERY_NOOP: %', SQLERRM;
    END IF;
  END;

  v_audit_id := public.admin_log_financial_recovery_audit(v_admin, 'refund', v_refund, 'succeeded', 'RFD-AB-' || v_nonce, v_admin2);
  SELECT details INTO STRICT v_details FROM public.admin_audit_logs WHERE id = v_audit_id AND admin_id = v_admin;
  IF v_details->>'recovery_admin_id' <> v_admin::text OR v_details->>'execution_initiator_id' <> v_admin2::text THEN
    RAISE EXCEPTION 'VERIFY_FAIL_RECOVERY_ATTRIBUTION: %', v_details;
  END IF;

  RAISE NOTICE 'PHASE_AB_SQL_VERIFICATION_PASS';
END;
$verify$;

ROLLBACK;
