-- Buy-U Rewards R05 complete pre-activation rollback.
-- Refuses destructive removal if activation or any discounted checkout / subsidy activity exists.
-- Restores exact pre-R05 function definitions, signatures, grants, columns, and constraints.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
BEGIN
  IF pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.checkout_sessions WHERE discount_sen > 0)
    OR EXISTS (SELECT 1 FROM public.orders WHERE discount_sen > 0)
    OR EXISTS (SELECT 1 FROM public.order_items WHERE discount_sen > 0)
    OR EXISTS (SELECT 1 FROM public.order_refunds WHERE subsidy_recovery_sen > 0)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_subsidy_recoveries)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_voucher_replacements)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_coupon_nonpayment_evidence)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_late_payment_resolutions) THEN
    RAISE EXCEPTION 'Refusing R05 rollback: activation or discounted checkout/subsidy activity exists';
  END IF;
END
$guard$;

DROP FUNCTION IF EXISTS public.admin_resolve_late_payment_coupon_atomic(uuid, text, text, jsonb);
DROP FUNCTION IF EXISTS public.record_late_payment_resolution_evidence_atomic(uuid, text, text, integer, text, timestamptz, jsonb);
DROP FUNCTION IF EXISTS public.admin_reward_subsidy_report();
DROP FUNCTION IF EXISTS public.get_checkout_reward_coupons(uuid[], uuid);
DROP FUNCTION IF EXISTS public.admin_issue_replacement_reward_coupon(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.release_reserved_coupon_after_nonpayment_atomic(uuid, text, text, timestamptz, jsonb);

DROP FUNCTION IF EXISTS buyu_rewards.reserve_and_allocate_checkout_voucher(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS buyu_rewards.calculate_coupon_refund_split(integer, integer, integer);
DROP TRIGGER IF EXISTS rewards_guard_late_payment_resolution ON buyu_rewards.reward_late_payment_resolutions;
DROP FUNCTION IF EXISTS buyu_rewards.guard_late_payment_resolution();
DROP TRIGGER IF EXISTS rewards_guard_subsidy_recovery ON buyu_rewards.reward_subsidy_recoveries;
DROP FUNCTION IF EXISTS buyu_rewards.guard_subsidy_recovery();

DROP TABLE IF EXISTS buyu_rewards.reward_late_payment_resolutions;
DROP TABLE IF EXISTS buyu_rewards.reward_coupon_nonpayment_evidence;
DROP TABLE IF EXISTS buyu_rewards.reward_voucher_replacements;
DROP TABLE IF EXISTS buyu_rewards.reward_subsidy_recoveries;

DROP FUNCTION IF EXISTS public.create_cart_checkout_atomic(text, jsonb, uuid[], uuid);
DROP FUNCTION IF EXISTS public.create_offer_checkout_atomic(uuid, text, uuid);

CREATE OR REPLACE FUNCTION buyu_rewards.guard_voucher()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  campaign buyu_rewards.reward_voucher_campaigns;
  redemption buyu_rewards.reward_point_ledger;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Rewards voucher history cannot be deleted' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    SELECT * INTO campaign FROM buyu_rewards.reward_voucher_campaigns WHERE id = NEW.campaign_id FOR SHARE;
    IF NOT FOUND OR NEW.status <> 'available' OR NEW.issued_at < campaign.starts_at
      OR NEW.expires_at > LEAST(campaign.ends_at, NEW.issued_at + campaign.validity_days * interval '24 hours')
      OR (NEW.discount_sen, NEW.minimum_spend_sen, NEW.points_cost, NEW.eligible_listing_types)
         IS DISTINCT FROM (campaign.discount_sen, campaign.minimum_spend_sen, campaign.points_cost, campaign.eligible_listing_types) THEN
      RAISE EXCEPTION 'Invalid issued voucher terms' USING ERRCODE = '23514';
    END IF;
    IF NEW.redemption_ledger_id IS NOT NULL THEN
      SELECT * INTO redemption FROM buyu_rewards.reward_point_ledger WHERE id = NEW.redemption_ledger_id;
      IF NOT FOUND OR (redemption.subject_id, redemption.event_type, redemption.source_id, redemption.points_delta)
        IS DISTINCT FROM (NEW.subject_id, 'voucher_redeemed'::text, NEW.id, -NEW.points_cost) THEN
        RAISE EXCEPTION 'Invalid voucher redemption evidence' USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.subject_id, NEW.campaign_id, NEW.redemption_ledger_id, NEW.issuance_request_key,
      NEW.discount_sen, NEW.minimum_spend_sen, NEW.points_cost, NEW.eligible_listing_types,
      NEW.committed_subsidy_sen, NEW.issued_at, NEW.expires_at)
     IS DISTINCT FROM
     (OLD.id, OLD.subject_id, OLD.campaign_id, OLD.redemption_ledger_id, OLD.issuance_request_key,
      OLD.discount_sen, OLD.minimum_spend_sen, OLD.points_cost, OLD.eligible_listing_types,
      OLD.committed_subsidy_sen, OLD.issued_at, OLD.expires_at) THEN
    RAISE EXCEPTION 'Issued voucher terms are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    IF OLD.status NOT IN ('used', 'expired', 'revoked') OR NEW.owner_id IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.profiles WHERE id = OLD.owner_id)
      OR (to_jsonb(NEW) - 'owner_id') IS DISTINCT FROM (to_jsonb(OLD) - 'owner_id') THEN
      RAISE EXCEPTION 'Voucher ownership cannot be detached' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'available' AND NEW.status IN ('reserved', 'expired', 'revoked') THEN
    IF NEW.status = 'reserved' AND NOT EXISTS (
      SELECT 1 FROM public.checkout_sessions c WHERE c.id = NEW.reserved_checkout_id AND c.buyer_id = NEW.owner_id
    ) THEN
      RAISE EXCEPTION 'Voucher checkout owner mismatch' USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.status = 'reserved' AND NEW.status = 'used' THEN
    IF NEW.used_checkout_id IS DISTINCT FROM OLD.reserved_checkout_id
      OR NEW.reserved_at IS DISTINCT FROM OLD.reserved_at THEN
      RAISE EXCEPTION 'Voucher settlement must use the reserved checkout' USING ERRCODE = '23514';
    END IF;
  ELSIF NOT (OLD.status = 'reserved' AND NEW.status = 'available') THEN
    RAISE EXCEPTION 'Invalid voucher lifecycle transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION buyu_rewards.point_candidates(p_member uuid, p_seller boolean, p_cutoff timestamp with time zone, p_as_of timestamp with time zone, p_can_earn boolean DEFAULT true)
 RETURNS TABLE(event_type text, source_type text, source_id uuid, qualified_at timestamp with time zone, points integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  WITH relevant_checkouts AS (
    SELECT c.id FROM public.checkout_sessions c WHERE c.buyer_id = p_member
    UNION
    SELECT o.checkout_session_id FROM public.orders o
    WHERE o.seller_id = p_member AND o.checkout_session_id IS NOT NULL
      AND (p_seller OR EXISTS (
        SELECT 1 FROM buyu_rewards.reward_point_ledger l
        WHERE l.member_id = p_member AND l.event_type = 'seller_earned' AND l.source_id = o.id
      ))
  ), paid_checkouts AS MATERIALIZED (
    SELECT c.id, c.buyer_id, c.verified_at
    FROM relevant_checkouts i JOIN public.checkout_sessions c ON c.id = i.id
    WHERE c.status = 'paid' AND c.payment_status = 'paid'
      AND c.paid_at IS NOT NULL AND isfinite(c.paid_at) AND c.paid_at <= p_as_of
      AND c.verified_at >= p_cutoff AND c.verified_at <= p_as_of
      AND btrim(c.transaction_ref) <> ''
      AND EXISTS (
        SELECT 1 FROM public.payment_transaction_registry tx WHERE tx.transaction_ref = c.transaction_ref
          AND tx.owner_kind = 'checkout_session' AND tx.owner_id = c.id
      )
      AND c.total_paid_sen = c.combined_subtotal_sen::bigint + c.fpx_fee_sen
      AND c.combined_subtotal_sen = (
        SELECT sum(child.subtotal_sen) FROM public.orders child WHERE child.checkout_session_id = c.id
      )
      -- R05 must add persisted buyer-funding attribution before Rewards supports discounts.
      AND NOT EXISTS (
        SELECT 1 FROM buyu_rewards.reward_user_vouchers v
        WHERE v.used_checkout_id = c.id OR v.reserved_checkout_id = c.id
      )
  ), order_evidence AS (
    SELECT o.id, o.checkout_session_id, o.buyer_id, o.seller_id, o.subtotal_sen,
      coalesce(r.refunded_sen, 0) AS refunded_sen, r.refunded_at,
      CASE
        WHEN o.buyer_id <> c.buyer_id OR d.blocked OR r.blocked THEN NULL
        WHEN o.status IN ('cancelled', 'expired') AND o.paid_at IS NULL THEN o.updated_at
        WHEN NOT coalesce(isfinite(o.paid_at) AND o.paid_at <= p_as_of, false)
          OR NOT public.is_order_payment_verified(o.id) THEN NULL
        WHEN o.status = 'refunded' AND r.fully_refunded THEN greatest(r.refunded_at, d.resolved_at)
        WHEN o.status = 'completed' AND isfinite(o.completed_at) AND NOT r.fully_refunded
          THEN greatest(o.completed_at, r.refunded_at, d.resolved_at,
            coalesce(o.dispute_settled_at, o.protection_expires_at, o.completed_at + interval '72 hours'))
      END AS final_at,
      o.status = 'completed' AND isfinite(o.completed_at) AND NOT r.fully_refunded
        AND coalesce(
          (o.completed_method = 'pickup_pin' AND isfinite(o.handed_over_at) AND o.handed_over_at <= o.completed_at)
          OR o.completed_method = 'buyer_confirm'
          OR (o.completed_method = 'admin_resolve' AND d.verified_fulfilment),
          false
        )
        AND EXISTS (
          SELECT 1 FROM public.order_items i WHERE i.order_id = o.id
          HAVING sum(i.unit_sen::bigint * i.quantity) = o.subtotal_sen
            AND bool_and(NOT (i.is_food AND i.is_service))
        ) AS fulfilled
    FROM paid_checkouts c JOIN public.orders o ON o.checkout_session_id = c.id
    CROSS JOIN LATERAL (
      SELECT coalesce(bool_or(d.status <> 'resolved' OR NOT coalesce(isfinite(d.resolved_at), false)
          OR d.refund_execution_status IN ('pending_execution', 'failed')
          OR (d.resolution_type IN ('full_refund', 'partial_refund') AND NOT EXISTS (
            SELECT 1 FROM public.order_refunds f WHERE f.dispute_id = d.id AND f.order_id = o.id
              AND f.status = 'succeeded' AND d.refund_execution_status = 'executed'
          ))), false) AS blocked,
        max(d.resolved_at) AS resolved_at,
        coalesce(bool_or(d.status = 'resolved' AND d.admin_fulfilment_verified AND d.admin_completion_authorized
          AND d.resolved_at = o.admin_fulfilment_verified_at), false) AS verified_fulfilment
      FROM public.order_disputes d WHERE d.order_id = o.id
    ) d
    CROSS JOIN LATERAL (
      SELECT coalesce(bool_or(f.status <> 'succeeded' OR NOT coalesce(isfinite(f.completed_at), false)
          OR (f.refund_type = 'full_refund' AND f.refund_amount_sen <> o.subtotal_sen)
          OR (f.refund_type = 'partial_refund' AND f.refund_amount_sen >= o.subtotal_sen)
          OR NOT EXISTS (SELECT 1 FROM public.order_disputes decision WHERE decision.id = f.dispute_id
            AND decision.order_id = o.id AND decision.status = 'resolved'
            AND decision.refund_execution_status = 'executed' AND decision.resolution_type = f.refund_type
            AND decision.refund_amount_sen = f.refund_amount_sen)), false) AS blocked,
        coalesce(bool_or(f.refund_type = 'full_refund' AND f.status = 'succeeded'), false) AS fully_refunded,
        sum(f.refund_amount_sen) FILTER (WHERE f.status = 'succeeded') AS refunded_sen,
        max(f.completed_at) FILTER (WHERE f.status = 'succeeded') AS refunded_at
      FROM public.order_refunds f WHERE f.order_id = o.id
    ) r
  ), candidates AS (
    SELECT 'buyer_earned'::text AS event_type, 'checkout'::text AS source_type, c.id AS source_id,
      greatest(c.verified_at, max(o.final_at)) AS qualified_at, max(o.refunded_at) AS refunded_at,
      rules.buyer_points AS points,
      rules.buyer_daily_awards AS daily_limit
    FROM paid_checkouts c JOIN order_evidence o ON o.checkout_session_id = c.id
    CROSS JOIN buyu_rewards.point_rules() rules
    WHERE c.buyer_id = p_member
    GROUP BY c.id, c.verified_at, rules.buyer_points, rules.buyer_daily_awards, rules.minimum_merchandise_sen
    HAVING bool_and(coalesce(o.final_at <= p_as_of, false))
      AND sum(o.subtotal_sen - o.refunded_sen) FILTER (WHERE o.fulfilled) >= rules.minimum_merchandise_sen
    UNION ALL
    SELECT 'seller_earned', 'order', o.id, greatest(c.verified_at, o.final_at), o.refunded_at,
      rules.seller_points, rules.seller_daily_awards
    FROM order_evidence o JOIN paid_checkouts c ON c.id = o.checkout_session_id
    CROSS JOIN buyu_rewards.point_rules() rules
    WHERE o.seller_id = p_member AND o.fulfilled AND o.final_at <= p_as_of
      AND o.subtotal_sen - o.refunded_sen >= rules.minimum_merchandise_sen
  ), eligible AS (
    SELECT c.event_type, c.source_type, c.source_id, c.points, c.daily_limit,
      -- A later refund can invalidate an award. Retained eligibility keeps its existing MYT date.
      CASE WHEN c.refunded_at > history.qualified_at THEN history.qualified_at
           ELSE c.qualified_at END AS qualified_at
    FROM candidates c
    LEFT JOIN LATERAL (
      SELECT a.qualified_at, r.id IS NULL AS active
      FROM buyu_rewards.reward_point_ledger a
      LEFT JOIN buyu_rewards.reward_point_ledger r ON r.reverses_id = a.id
      WHERE a.member_id = p_member AND a.event_type = c.event_type AND a.source_id = c.source_id
        AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger newer WHERE newer.requalifies_after_id = r.id)
    ) history ON true
    WHERE (p_can_earn AND (p_seller OR c.event_type = 'buyer_earned')) OR history.active
  ), ranked AS (
    SELECT c.*, row_number() OVER (
      PARTITION BY c.event_type, (c.qualified_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      ORDER BY c.qualified_at, c.source_id
    ) AS cap_rank FROM eligible c
  )
  SELECT r.event_type, r.source_type, r.source_id, r.qualified_at, r.points
  FROM ranked r WHERE r.cap_rank <= r.daily_limit;
$function$
;

CREATE OR REPLACE FUNCTION buyu_rewards.reconcile_member_points(p_member uuid)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  policy record;
  rules record;
  member record;
  subject uuid;
  eligible boolean;
  wanted jsonb;
  as_of timestamptz := statement_timestamp();
BEGIN
  SELECT * INTO STRICT policy FROM buyu_rewards.policy();
  SELECT * INTO STRICT rules FROM buyu_rewards.point_rules();
  IF policy.points_capture IS DISTINCT FROM true OR policy.points_cutoff IS NULL
    OR policy.rule_version IS DISTINCT FROM rules.version OR policy.discounted_checkout IS DISTINCT FROM false THEN
    RETURN 'disabled';
  END IF;

  SELECT p.reward_subject_id INTO subject FROM public.profiles p WHERE p.id = p_member;
  IF NOT FOUND THEN RETURN 'ineligible'; END IF;

  -- The same subject lock must be used by later redemptions.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Rewards reconciliation requires READ COMMITTED';
  END IF;
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(subject::text, 24402)) THEN
    RETURN 'busy';
  END IF;

  -- A member update already in flight wins; otherwise serialize it behind this short transaction.
  BEGIN
    SELECT p.reward_subject_id, p.university_role, p.status, u.email, u.email_confirmed_at
      INTO member
    FROM public.profiles p JOIN auth.users u ON u.id = p.id
    WHERE p.id = p_member AND p.reward_subject_id = subject
    FOR SHARE OF p, u NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RETURN 'busy';
  END;
  IF NOT FOUND THEN RETURN 'ineligible'; END IF;
  eligible := member.status = 'active' AND coalesce(isfinite(member.email_confirmed_at)
    AND member.email_confirmed_at <= as_of, false)
    AND coalesce(
      (member.university_role = 'student' AND member.email ~* '^[^@]+@iluv\.ums\.edu\.my$')
      OR (member.university_role = 'staff' AND member.email ~* '^[^@]+@ums\.edu\.my$'), false);
  IF NOT eligible AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger l
      WHERE l.subject_id = member.reward_subject_id AND l.event_type IN ('buyer_earned','seller_earned')) THEN
    RETURN 'ineligible';
  END IF;

  -- Materialize the desired awards once. Later facts are picked up on the next sweep.
  SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) INTO wanted
  FROM buyu_rewards.point_candidates(p_member, member.university_role = 'student',
    policy.points_cutoff, as_of, eligible) c;

  IF eligible THEN
    INSERT INTO buyu_rewards.reward_point_ledger
      (member_id, subject_id, event_type, points_delta, source_type, source_id, idempotency_key, rule_version, qualified_at)
    VALUES (p_member, member.reward_subject_id, 'verification', rules.verification_points, 'subject',
      member.reward_subject_id, 'points:verification:' || member.reward_subject_id, rules.version,
      greatest(policy.points_cutoff, member.email_confirmed_at))
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  INSERT INTO buyu_rewards.reward_point_ledger
    (member_id, subject_id, event_type, points_delta, source_type, source_id,
      idempotency_key, rule_version, reverses_id, qualified_at, reason)
  SELECT p_member, l.subject_id, 'reversal', -l.points_delta, l.source_type, l.source_id,
    'points:reverse:' || l.id, rules.version, l.id, greatest(as_of, l.qualified_at),
    'Transaction qualification or MYT cap changed during reconciliation'
  FROM buyu_rewards.reward_point_ledger l
  WHERE l.subject_id = member.reward_subject_id AND l.event_type IN ('buyer_earned', 'seller_earned')
    AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger r WHERE r.reverses_id = l.id)
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_to_recordset(wanted) w(event_type text, source_id uuid, qualified_at timestamptz, points integer)
      WHERE w.event_type = l.event_type AND w.source_id = l.source_id
        AND w.qualified_at = l.qualified_at AND w.points = l.points_delta
    );

  IF NOT eligible THEN RETURN 'ineligible'; END IF;

  INSERT INTO buyu_rewards.reward_point_ledger
    (member_id, subject_id, event_type, points_delta, source_type, source_id,
      idempotency_key, rule_version, requalifies_after_id, qualified_at)
  SELECT p_member, member.reward_subject_id, w.event_type, w.points, w.source_type, w.source_id,
    CASE WHEN tip.id IS NULL THEN 'points:' || w.event_type || ':' || w.source_id
         ELSE 'points:requalify:' || tip.id END,
    rules.version, tip.id, w.qualified_at
  FROM jsonb_to_recordset(wanted) w(event_type text, source_type text, source_id uuid, qualified_at timestamptz, points integer)
  LEFT JOIN LATERAL (
    SELECT r.id FROM buyu_rewards.reward_point_ledger prior
    JOIN buyu_rewards.reward_point_ledger r ON r.reverses_id = prior.id
    WHERE prior.subject_id = member.reward_subject_id
      AND prior.event_type = w.event_type AND prior.source_id = w.source_id
      AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger next_award WHERE next_award.requalifies_after_id = r.id)
  ) tip ON true
  WHERE (w.event_type <> 'seller_earned' OR member.university_role = 'student') AND NOT EXISTS (
    SELECT 1 FROM buyu_rewards.reward_point_ledger active
    WHERE active.subject_id = member.reward_subject_id
      AND active.event_type = w.event_type AND active.source_id = w.source_id
      AND NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger r WHERE r.reverses_id = active.id)
  );
  RETURN 'reconciled';
END;
$function$
;

CREATE OR REPLACE FUNCTION buyu_rewards.reconcile_points_page(p_after uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 5)
 RETURNS TABLE(member_id uuid, outcome text, error_code text)
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  member_key uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM buyu_rewards.policy() p JOIN buyu_rewards.point_rules() r ON r.version = p.rule_version
    WHERE p.points_capture IS TRUE AND p.points_cutoff IS NOT NULL AND p.discounted_checkout IS FALSE) THEN
    RETURN;
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'Rewards page size must be from 1 to 20';
  END IF;
  FOR member_key IN
    SELECT p.id FROM public.profiles p WHERE p_after IS NULL OR p.id > p_after
    ORDER BY p.id LIMIT p_limit
  LOOP
    BEGIN
      RETURN QUERY SELECT member_key, buyu_rewards.reconcile_member_points(member_key), NULL::text;
    EXCEPTION WHEN OTHERS THEN
      RETURN QUERY SELECT member_key, 'error'::text, SQLSTATE::text;
    END;
  END LOOP;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_resolve_order_dispute_atomic(p_dispute_id uuid, p_resolution_type text, p_resolution_explanation text, p_refund_amount_sen integer, p_admin_notes text, p_authorize_completion boolean, p_fulfilment_verified boolean)
 RETURNS TABLE(id uuid, dispute_code text, status text, resolution_type text, refund_amount_sen integer, refund_execution_status text, order_status text, resolved_at timestamp with time zone, resolution_explanation text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_order_id uuid;
  v_seller_id uuid;
  v_order public.orders;
  v_dispute public.order_disputes;
  v_now timestamptz;
  v_res_type text := lower(trim(COALESCE(p_resolution_type, '')));
  v_prior_refunded_sen integer := 0;
  v_remaining_refundable integer := 0;
  v_refund_sen integer := 0;
  v_retained_sub integer := 0;
  v_adjusted_comm integer := 0;
  v_comm_rev integer := 0;
  v_seller_deduct integer := 0;
  v_exec_status text := 'not_applicable';
  v_next_order_status text;
  v_payment_ref text := NULL;
  v_refund_code text;
  v_admin_completion boolean := false;
  v_collection_start timestamptz;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;

  IF v_res_type NOT IN ('release_to_seller', 'full_refund', 'partial_refund') THEN
    RAISE EXCEPTION 'INVALID_RESOLUTION_TYPE';
  END IF;

  SELECT d.order_id INTO v_order_id FROM public.order_disputes d WHERE d.id = p_dispute_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DISPUTE_NOT_FOUND';
  END IF;

  SELECT o.seller_id INTO v_seller_id FROM public.orders o WHERE o.id = v_order_id;
  PERFORM 1 FROM public.profiles p WHERE p.id = v_seller_id FOR UPDATE;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.id = v_order_id FOR UPDATE;
  SELECT d.* INTO v_dispute FROM public.order_disputes d WHERE d.id = p_dispute_id FOR UPDATE;

  IF v_dispute.status = 'resolved' THEN
    RAISE EXCEPTION 'DISPUTE_ALREADY_RESOLVED';
  END IF;

  IF v_order.status <> 'disputed' THEN
    RAISE EXCEPTION 'ORDER_NOT_DISPUTED';
  END IF;

  SELECT COALESCE(SUM(d2.refund_amount_sen), 0)::integer
  INTO v_prior_refunded_sen
  FROM public.order_disputes d2
  WHERE d2.order_id = v_order.id
    AND d2.id <> v_dispute.id
    AND d2.refund_execution_status IN ('pending_execution', 'executed');

  v_remaining_refundable := GREATEST(0, v_order.subtotal_sen - v_prior_refunded_sen);
  IF v_order.dispute_settled_at IS NOT NULL THEN
    RAISE EXCEPTION 'ORDER_FINALLY_SETTLED';
  END IF;
  IF NOT public.is_order_payment_verified(v_order.id) OR EXISTS (
    SELECT 1 FROM public.payout_allocations pa
    WHERE pa.order_id = v_order.id AND pa.status IN ('reserved', 'paid')
  ) THEN
    RAISE EXCEPTION 'ORDER_NOT_DISPUTABLE';
  END IF;
  v_admin_completion := v_res_type <> 'full_refund' AND v_order.completed_at IS NULL;
  IF v_admin_completion THEN
    IF v_dispute.previous_order_status NOT IN ('paid', 'handed_over') OR v_dispute.previous_order_status IS NULL THEN
      RAISE EXCEPTION 'ORDER_NOT_DISPUTABLE';
    END IF;
    v_collection_start := public.get_preorder_food_collection_start(v_order.id);
    IF v_collection_start > clock_timestamp() OR EXISTS (
      SELECT 1 FROM public.order_items oi WHERE oi.order_id = v_order.id
        AND oi.is_food AND oi.availability_mode = 'pre_order' AND oi.pickup_window_start IS NULL
    ) THEN
      RAISE EXCEPTION 'COLLECTION_NOT_STARTED';
    END IF;
    IF p_authorize_completion IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'ADMIN_COMPLETION_AUTHORIZATION_REQUIRED';
    END IF;
  ELSIF p_fulfilment_verified IS TRUE THEN
    RAISE EXCEPTION 'INVALID_ADMIN_FULFILMENT_VERIFICATION';
  END IF;


  IF v_res_type = 'release_to_seller' THEN
    v_refund_sen := 0;
    v_exec_status := 'not_applicable';
    v_next_order_status := 'completed';
  ELSIF v_res_type = 'full_refund' THEN
    IF v_remaining_refundable <= 0 THEN
      RAISE EXCEPTION 'ORDER_ALREADY_REFUNDED';
    END IF;
    v_refund_sen := v_remaining_refundable;
    v_exec_status := 'pending_execution';
    v_next_order_status := 'disputed';
  ELSE
    IF v_remaining_refundable <= 1 THEN
      RAISE EXCEPTION 'ORDER_ALREADY_REFUNDED';
    END IF;
    IF p_refund_amount_sen IS NULL
       OR p_refund_amount_sen <= 0
       OR p_refund_amount_sen >= v_remaining_refundable THEN
      RAISE EXCEPTION 'INVALID_PARTIAL_REFUND_AMOUNT';
    END IF;
    v_refund_sen := p_refund_amount_sen;
    v_exec_status := 'pending_execution';
    v_next_order_status := 'disputed';
  END IF;

  v_now := clock_timestamp();

  UPDATE public.order_disputes d
  SET status = 'resolved',
      resolution_type = v_res_type,
      resolution_explanation = p_resolution_explanation,
      refund_amount_sen = v_refund_sen,
      refund_execution_status = v_exec_status,
      refund_ref = NULL,
      admin_notes = CASE WHEN p_admin_notes IS NOT NULL THEN trim(p_admin_notes) ELSE d.admin_notes END,
      resolved_by = v_uid,
      resolved_at = v_now,
      settlement_policy_applied = true,
      admin_completion_authorized = v_admin_completion,
      admin_fulfilment_verified = v_admin_completion AND p_fulfilment_verified IS TRUE,
      updated_at = v_now
  WHERE d.id = v_dispute.id
  RETURNING * INTO v_dispute;

  IF v_res_type = 'release_to_seller' THEN
    IF v_admin_completion THEN
      UPDATE public.orders o
      SET status = 'completed', completed_at = v_now, completed_method = 'admin_resolve',
          dispute_settled_at = v_now, pickup_pin = NULL, auto_complete_at = NULL,
          admin_fulfilment_verified_at = CASE WHEN p_fulfilment_verified THEN v_now END,
          updated_at = v_now
      WHERE o.id = v_order.id;
    ELSE
      UPDATE public.orders o SET status = 'completed', dispute_settled_at = v_now, updated_at = v_now
      WHERE o.id = v_order.id;
    END IF;
  ELSE
    UPDATE public.orders o SET status = v_next_order_status, updated_at = v_now
    WHERE o.id = v_order.id;
  END IF;

  IF v_res_type IN ('full_refund', 'partial_refund') THEN
    v_retained_sub := GREATEST(0, v_order.subtotal_sen - v_refund_sen);
    v_adjusted_comm := round(v_retained_sub * 0.02)::integer;
    v_comm_rev := GREATEST(0, v_order.commission_sen - v_adjusted_comm);
    v_seller_deduct := v_refund_sen - v_comm_rev;

    IF v_order.checkout_session_id IS NOT NULL THEN
      SELECT cs.transaction_ref INTO v_payment_ref
      FROM public.checkout_sessions cs WHERE cs.id = v_order.checkout_session_id;
    ELSE
      SELECT p.transaction_ref INTO v_payment_ref
      FROM public.payments p WHERE p.order_id = v_order.id AND p.status = 'paid' LIMIT 1;
    END IF;

    v_refund_code := 'RFD-'
      || to_char(v_now AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYMM')
      || '-'
      || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

    INSERT INTO public.order_refunds (
      refund_code, dispute_id, order_id, original_payment_ref,
      refund_type, refund_amount_sen, commission_reversal_sen, seller_deduction_sen,
      status, provider, simulation_mode, idempotency_key,
      initiated_by, created_at, updated_at
    ) VALUES (
      v_refund_code, v_dispute.id, v_order.id, v_payment_ref,
      v_res_type, v_refund_sen, v_comm_rev, v_seller_deduct,
      'pending_execution',
      'simulated_refund', true, 'rfd-' || v_dispute.id::text,
      v_uid, v_now, v_now
    )
    ON CONFLICT (dispute_id) DO NOTHING;

  END IF;

  PERFORM public.notify_dispute_decision(v_order,v_dispute.id,v_dispute.resolution_type,
    v_dispute.refund_amount_sen,false);
  RETURN QUERY SELECT
    v_dispute.id, v_dispute.dispute_code, v_dispute.status, v_dispute.resolution_type,
    v_dispute.refund_amount_sen, v_dispute.refund_execution_status,
    v_next_order_status, v_dispute.resolved_at, v_dispute.resolution_explanation;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_reward_audit(p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  PERFORM buyu_rewards.require_campaign_admin();
  IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 120000 THEN
    RAISE EXCEPTION 'Invalid Rewards audit offset' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'corrections_enabled', (SELECT points_cutoff IS NOT NULL FROM buyu_rewards.policy()),
    'entries', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC, a.id DESC) FROM (
      SELECT a.id, a.created_at, a.action, a.target_id, a.reason,
        CASE WHEN a.action = 'rewards_campaign_saved' THEN a.details #>> '{after,name}' END AS campaign_name,
        CASE WHEN a.action = 'rewards_points_adjusted' THEN a.details ->> 'delta' END AS points_delta
      FROM public.admin_audit_logs a WHERE a.action IN ('rewards_campaign_saved','rewards_points_adjusted')
      ORDER BY a.created_at DESC, a.id DESC LIMIT 13 OFFSET p_offset
    ) a), '[]'::jsonb));
END;
$function$
;

CREATE OR REPLACE FUNCTION public.confirm_checkout_payment_atomic(p_checkout_session_id uuid, p_bill_code text, p_transaction_ref text, p_amount_sen integer, p_raw_callback jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_source text;
  v_offer public.offers;
  v_session public.checkout_sessions;
  v_child_ord RECORD;
  v_item RECORD;
  v_listing public.listings;
  v_variant public.listing_variants;
  v_now timestamptz;
  v_pin text;
  v_offer_released boolean := false;
  v_total_children integer := 0;
  v_invalid_children integer := 0;
  v_child_subtotal_sum integer := 0;
  v_items_total_sum integer := 0;
BEGIN
  IF p_bill_code IS NULL OR length(trim(p_bill_code)) = 0 THEN
    RAISE EXCEPTION 'MISSING_BILL_CODE';
  END IF;

  IF p_transaction_ref IS NULL OR length(trim(p_transaction_ref)) = 0 THEN
    RAISE EXCEPTION 'MISSING_TRANSACTION_REF';
  END IF;

  IF p_amount_sen IS NULL OR p_amount_sen <= 0 THEN
    RAISE EXCEPTION 'AMOUNT_MISMATCH';
  END IF;

  SELECT source INTO v_source
  FROM public.checkout_sessions
  WHERE id = p_checkout_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_FOUND';
  END IF;

  IF v_source = 'offer' THEN
    SELECT o.* INTO v_offer
    FROM public.offers o
    JOIN public.orders ord ON ord.id = o.order_id
    WHERE ord.checkout_session_id = p_checkout_session_id
    FOR UPDATE OF o;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'LINKED_OFFER_NOT_FOUND';
    END IF;
  END IF;

  SELECT * INTO v_session
  FROM public.checkout_sessions
  WHERE id = p_checkout_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_FOUND';
  END IF;

  v_now := clock_timestamp();

  IF v_source = 'offer' THEN
    IF v_offer.reservation_released_at IS NOT NULL
       OR v_offer.status <> 'accepted'
       OR (v_offer.reservation_expires_at IS NOT NULL AND v_now >= v_offer.reservation_expires_at) THEN
      v_offer_released := true;
    END IF;
  END IF;

  IF v_session.bill_creation_state <> 'ready'
     OR v_session.bill_code IS NULL
     OR left(v_session.bill_code, 9) = 'creating:'
     OR v_session.bill_code <> p_bill_code THEN
    RAISE EXCEPTION 'PAYMENT_BILL_NOT_READY';
  END IF;

  IF p_amount_sen <> v_session.total_paid_sen
     OR v_session.total_paid_sen <> (v_session.combined_subtotal_sen + v_session.fpx_fee_sen) THEN
    RAISE EXCEPTION 'AMOUNT_MISMATCH';
  END IF;

  INSERT INTO public.payment_transaction_registry (transaction_ref, owner_kind, owner_id)
  VALUES (p_transaction_ref, 'checkout_session', v_session.id)
  ON CONFLICT (transaction_ref) DO NOTHING;

  IF NOT EXISTS (
    SELECT 1
    FROM public.payment_transaction_registry
    WHERE transaction_ref = p_transaction_ref
      AND owner_kind = 'checkout_session'
      AND owner_id = v_session.id
  ) THEN
    RAISE EXCEPTION 'TRANSACTION_REF_REUSED' USING ERRCODE = '23505';
  END IF;

  IF v_session.paid_at IS NOT NULL OR v_session.status = 'paid' THEN
    IF v_session.transaction_ref IS NULL OR v_session.transaction_ref <> p_transaction_ref THEN
      RAISE EXCEPTION 'TRANSACTION_REF_CONFLICT';
    END IF;
    RETURN 'already_paid';
  END IF;

  IF v_offer_released
     OR v_session.status IN ('expired', 'cancelled')
     OR v_now >= v_session.payment_deadline THEN
    IF v_session.payment_status = 'late_payment_review' THEN
      IF v_session.transaction_ref = p_transaction_ref THEN
        RETURN 'late_payment_reconciliation';
      END IF;
      RAISE EXCEPTION 'LATE_PAYMENT_TRANSACTION_REF_CONFLICT';
    END IF;

    UPDATE public.checkout_sessions
    SET payment_status = 'late_payment_review',
        transaction_ref = p_transaction_ref,
        verified_at = v_now,
        raw_callback = p_raw_callback,
        updated_at = v_now
    WHERE id = v_session.id;

    RETURN 'late_payment_reconciliation';
  END IF;

  IF v_session.status <> 'pending_payment' THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_PAYABLE';
  END IF;

  PERFORM 1
  FROM public.orders
  WHERE checkout_session_id = v_session.id
  ORDER BY id
  FOR UPDATE;

  SELECT
    count(*)::integer,
    count(*) FILTER (
      WHERE status <> 'pending_payment'
         OR paid_at IS NOT NULL
         OR buyer_id <> v_session.buyer_id
         OR source <> v_session.source
         OR fpx_fee_sen <> 0
         OR total_paid_sen <> subtotal_sen
    )::integer,
    COALESCE(SUM(subtotal_sen), 0)::integer
  INTO v_total_children, v_invalid_children, v_child_subtotal_sum
  FROM public.orders
  WHERE checkout_session_id = v_session.id;

  IF v_total_children = 0 OR v_invalid_children > 0 THEN
    RAISE EXCEPTION 'CHECKOUT_CHILD_ORDERS_INVALID';
  END IF;

  IF v_child_subtotal_sum <> v_session.combined_subtotal_sen THEN
    RAISE EXCEPTION 'CHECKOUT_SUBTOTAL_MISMATCH';
  END IF;

  SELECT COALESCE(SUM(oi.unit_sen * oi.quantity), 0)::integer
  INTO v_items_total_sum
  FROM public.order_items oi
  JOIN public.orders ord ON ord.id = oi.order_id
  WHERE ord.checkout_session_id = v_session.id;

  IF v_items_total_sum <> v_session.combined_subtotal_sen THEN
    RAISE EXCEPTION 'CHECKOUT_ITEMS_TOTAL_MISMATCH';
  END IF;

  -- Lock ONLY physical product listings and variants (services have zero inventory mutations)
  PERFORM 1
  FROM public.listings l
  WHERE l.id IN (
    SELECT DISTINCT oi.listing_id
    FROM public.order_items oi
    JOIN public.orders ord ON ord.id = oi.order_id
    WHERE ord.checkout_session_id = v_session.id
      AND COALESCE(oi.is_service, false) IS NOT TRUE
  )
  ORDER BY l.id
  FOR UPDATE;

  PERFORM 1
  FROM public.listing_variants lv
  WHERE lv.id IN (
    SELECT DISTINCT oi.variant_id
    FROM public.order_items oi
    JOIN public.orders ord ON ord.id = oi.order_id
    WHERE ord.checkout_session_id = v_session.id
      AND COALESCE(oi.is_service, false) IS NOT TRUE
      AND oi.variant_id IS NOT NULL
  )
  ORDER BY lv.id
  FOR UPDATE;

  v_now := clock_timestamp();
  IF v_now >= v_session.payment_deadline
     OR (v_source = 'offer' AND v_offer.reservation_expires_at IS NOT NULL AND v_now >= v_offer.reservation_expires_at) THEN
    UPDATE public.checkout_sessions
    SET payment_status = 'late_payment_review',
        transaction_ref = p_transaction_ref,
        verified_at = v_now,
        raw_callback = p_raw_callback,
        updated_at = v_now
    WHERE id = v_session.id;

    RETURN 'late_payment_reconciliation';
  END IF;

  -- Deduct inventory ONLY for non-service items
  FOR v_item IN
    SELECT oi.listing_id, oi.variant_id, oi.quantity
    FROM public.order_items oi
    JOIN public.orders ord ON ord.id = oi.order_id
    WHERE ord.checkout_session_id = v_session.id
      AND COALESCE(oi.is_service, false) IS NOT TRUE
    ORDER BY oi.listing_id, oi.variant_id NULLS FIRST, oi.id
  LOOP
    SELECT * INTO v_listing
    FROM public.listings
    WHERE id = v_item.listing_id;

    IF NOT FOUND
       OR v_listing.reserved_quantity < v_item.quantity
       OR v_listing.quantity < v_item.quantity THEN
      RAISE EXCEPTION 'INSUFFICIENT_LISTING_RESERVATION';
    END IF;

    IF v_item.variant_id IS NOT NULL THEN
      SELECT * INTO v_variant
      FROM public.listing_variants
      WHERE id = v_item.variant_id
        AND listing_id = v_item.listing_id;

      IF NOT FOUND
         OR v_variant.reserved_quantity < v_item.quantity
         OR v_variant.quantity < v_item.quantity THEN
        RAISE EXCEPTION 'INSUFFICIENT_VARIANT_RESERVATION';
      END IF;
    END IF;

    UPDATE public.listings
    SET quantity = quantity - v_item.quantity,
        reserved_quantity = reserved_quantity - v_item.quantity,
        updated_at = v_now
    WHERE id = v_listing.id;

    IF v_item.variant_id IS NOT NULL THEN
      UPDATE public.listing_variants
      SET quantity = quantity - v_item.quantity,
          reserved_quantity = reserved_quantity - v_item.quantity
      WHERE id = v_variant.id;
    END IF;
  END LOOP;

  UPDATE public.listings l
  SET food_event_closed_at = clock_timestamp()
  WHERE l.is_food AND l.availability_mode = 'pre_order' AND l.food_event_closed_at IS NULL
    AND (CASE WHEN l.has_variants THEN NOT EXISTS (
      SELECT 1 FROM public.listing_variants lv WHERE lv.listing_id=l.id AND lv.active AND lv.quantity>0
    ) ELSE l.quantity=0 END)
    AND EXISTS (
      SELECT 1 FROM public.order_items oi JOIN public.orders o ON o.id=oi.order_id
      WHERE o.checkout_session_id=v_session.id AND oi.listing_id=l.id
    );
  UPDATE public.checkout_sessions
  SET status = 'paid',
      payment_status = 'paid',
      paid_at = v_now,
      transaction_ref = p_transaction_ref,
      verified_at = v_now,
      raw_callback = p_raw_callback,
      bill_creation_attempt_token = NULL,
      updated_at = v_now
  WHERE id = v_session.id;

  -- Generate an independent CSPRNG 6-digit PIN for EVERY child order (product or service)
  FOR v_child_ord IN
    SELECT id
    FROM public.orders
    WHERE checkout_session_id = v_session.id
    ORDER BY id
  LOOP
    v_pin := public.generate_secure_pickup_pin();
    UPDATE public.orders
    SET status = 'paid',
        paid_at = v_now,
        pickup_pin = COALESCE(pickup_pin, v_pin),
        updated_at = v_now
    WHERE id = v_child_ord.id;
  END LOOP;

  RETURN 'confirmed_paid';
END;
$function$
;

CREATE OR REPLACE FUNCTION public.create_cart_checkout_atomic(p_idempotency_key text, p_service_details jsonb DEFAULT NULL::jsonb, p_cart_item_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS TABLE(id uuid, checkout_code text, source text, combined_subtotal_sen integer, fpx_fee_sen integer, total_paid_sen integer, status text, payment_deadline timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_food_deadline timestamptz;
  v_key text := trim(COALESCE(p_idempotency_key, ''));
  v_existing public.checkout_sessions;
  v_session public.checkout_sessions;
  v_cart_item_ids uuid[];
  v_group RECORD;
  v_seller_status text;
  v_ci RECORD;
  v_listing public.listings;
  v_variant public.listing_variants;
  v_unit_sen integer;
  v_combined_subtotal integer := 0;
  v_subtotal integer;
  v_fpx integer := 100;
  v_commission integer;
  v_seller_net integer;
  v_checkout_code text;
  v_order_code text;
  v_child_idempotency_key text;
  v_area_name text;
  v_is_food_order boolean;
  v_order public.orders;
  v_svc_entry jsonb;
  v_svc_req text;
  v_svc_paths text[];
  v_raw_path text;
  v_obj_size bigint;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF length(v_key) < 8 OR length(v_key) > 128 OR position(':' in v_key) > 0 THEN
    RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY';
  END IF;

  IF p_service_details IS NOT NULL AND jsonb_typeof(p_service_details) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_SERVICE_DETAILS';
  END IF;

  IF p_cart_item_ids IS NOT NULL THEN
    IF cardinality(p_cart_item_ids) = 0 THEN
      RAISE EXCEPTION 'INVALID_CART_SELECTION';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(p_cart_item_ids) AS x WHERE x IS NULL) THEN
      RAISE EXCEPTION 'INVALID_CART_SELECTION';
    END IF;
    IF (SELECT count(DISTINCT x) FROM unnest(p_cart_item_ids) AS x) <> cardinality(p_cart_item_ids) THEN
      RAISE EXCEPTION 'DUPLICATE_CART_SELECTION';
    END IF;
  END IF;

  -- Serialize concurrent cart checkout submissions for the same buyer before table locks
  PERFORM pg_advisory_xact_lock(hashtextextended('buyu_cart_checkout:' || v_uid::text, 0));

  -- Fast idempotent return (never overwrites existing briefs or duplicates orders)
  SELECT * INTO v_existing
  FROM public.checkout_sessions cs
  WHERE cs.buyer_id = v_uid
    AND cs.source = 'cart'
    AND cs.idempotency_key = v_key;
  IF FOUND THEN
    RETURN QUERY SELECT
      v_existing.id, v_existing.checkout_code, v_existing.source,
      v_existing.combined_subtotal_sen, v_existing.fpx_fee_sen,
      v_existing.total_paid_sen, v_existing.status, v_existing.payment_deadline;
    RETURN;
  END IF;

  -- Lock & snapshot exact selected buyer cart item IDs (unticked & concurrent additions preserved untouched)
  SELECT array_agg(locked.id ORDER BY locked.listing_id, locked.variant_id NULLS FIRST, locked.id)
  INTO v_cart_item_ids
  FROM (
    SELECT ci.id, ci.listing_id, ci.variant_id
    FROM public.cart_items ci
    WHERE ci.user_id = v_uid
      AND (p_cart_item_ids IS NULL OR ci.id = ANY(p_cart_item_ids))
    ORDER BY ci.listing_id, ci.variant_id NULLS FIRST, ci.id
    FOR UPDATE
  ) AS locked;

  -- Recheck idempotency after acquiring checkout locks
  SELECT * INTO v_existing
  FROM public.checkout_sessions cs
  WHERE cs.buyer_id = v_uid
    AND cs.source = 'cart'
    AND cs.idempotency_key = v_key;
  IF FOUND THEN
    RETURN QUERY SELECT
      v_existing.id, v_existing.checkout_code, v_existing.source,
      v_existing.combined_subtotal_sen, v_existing.fpx_fee_sen,
      v_existing.total_paid_sen, v_existing.status, v_existing.payment_deadline;
    RETURN;
  END IF;

  IF v_cart_item_ids IS NULL OR cardinality(v_cart_item_ids) = 0 THEN
    IF p_cart_item_ids IS NOT NULL THEN
      RAISE EXCEPTION 'STALE_OR_UNAUTHORIZED_CART_SELECTION';
    END IF;
    RAISE EXCEPTION 'CART_EMPTY';
  END IF;

  -- Every explicitly requested cart_item_id must exist and belong to the authenticated buyer
  IF p_cart_item_ids IS NOT NULL AND cardinality(v_cart_item_ids) <> cardinality(p_cart_item_ids) THEN
    RAISE EXCEPTION 'STALE_OR_UNAUTHORIZED_CART_SELECTION';
  END IF;

  -- Pre-lock ALL listings BEFORE variants in deterministic ID order (deadlock-free)
  PERFORM 1
  FROM public.listings l
  WHERE l.id IN (
    SELECT DISTINCT ci.listing_id
    FROM public.cart_items ci
    WHERE ci.id = ANY(v_cart_item_ids)
  )
  ORDER BY l.id
  FOR UPDATE;

  PERFORM 1
  FROM public.listing_variants lv
  WHERE lv.id IN (
    SELECT DISTINCT ci.variant_id
    FROM public.cart_items ci
    WHERE ci.id = ANY(v_cart_item_ids)
      AND ci.variant_id IS NOT NULL
  )
  ORDER BY lv.id
  FOR UPDATE;

  -- Refresh wall-clock timestamp after lock acquisition
  v_now := clock_timestamp();

  -- Validate every snapshotted cart item, reserve stock ONLY for physical products,
  -- and accumulate combined subtotal
  FOR v_ci IN
    SELECT ci.id, ci.listing_id, ci.variant_id, ci.quantity, ci.food_schedule
    FROM public.cart_items ci
    WHERE ci.id = ANY(v_cart_item_ids)
    ORDER BY ci.listing_id, ci.variant_id NULLS FIRST, ci.id
  LOOP
    IF v_ci.quantity IS NULL OR v_ci.quantity < 1 OR v_ci.quantity > 999 THEN
      RAISE EXCEPTION 'INVALID_QUANTITY';
    END IF;

    SELECT l.* INTO v_listing
    FROM public.listings l
    WHERE l.id = v_ci.listing_id;

    IF NOT FOUND OR v_listing.status <> 'published' THEN
      RAISE EXCEPTION 'LISTING_UNAVAILABLE';
    END IF;

    IF v_listing.kind NOT IN ('pre_loved', 'business', 'service') THEN
      RAISE EXCEPTION 'LISTING_NOT_PURCHASABLE';
    END IF;

    IF v_listing.is_food THEN
      IF NOT public.food_terms_valid(v_listing) THEN RAISE EXCEPTION 'FOOD_CLASSIFICATION_REQUIRED'; END IF;
      IF v_listing.availability_mode = 'pre_order' THEN
        IF v_listing.food_event_closed_at IS NOT NULL OR v_listing.preorder_close_at <= clock_timestamp() THEN RAISE EXCEPTION 'FOOD_UNAVAILABLE'; END IF;
        IF v_ci.food_schedule IS DISTINCT FROM public.food_schedule(v_listing) THEN RAISE EXCEPTION 'FOOD_SCHEDULE_RECONFIRM'; END IF;
        v_food_deadline := least(v_food_deadline,v_listing.preorder_close_at);
      END IF;
    END IF;

    IF v_listing.seller_id = v_uid THEN
      RAISE EXCEPTION 'SELF_PURCHASE_FORBIDDEN';
    END IF;

    SELECT p.status INTO v_seller_status
    FROM public.profiles p
    WHERE p.id = v_listing.seller_id;

    IF COALESCE(lower(v_seller_status), '') <> 'active' THEN
      RAISE EXCEPTION 'SELLER_NOT_ACTIVE';
    END IF;

    IF public.is_member_blocked_between(v_uid, v_listing.seller_id) THEN
      RAISE EXCEPTION 'MEMBER_BLOCKED';
    END IF;

    IF v_listing.kind = 'service' THEN
      IF v_listing.accepting_requests IS FALSE THEN
        RAISE EXCEPTION 'SERVICE_PAUSED';
      END IF;

      IF v_ci.variant_id IS NOT NULL THEN
        RAISE EXCEPTION 'UNEXPECTED_VARIANT';
      END IF;

      IF v_ci.quantity > 99 THEN
        RAISE EXCEPTION 'INVALID_SERVICE_QUANTITY';
      END IF;

      v_unit_sen := v_listing.price_sen;
      IF v_unit_sen IS NULL OR v_unit_sen < 200 THEN
        RAISE EXCEPTION 'INVALID_LISTING_PRICE';
      END IF;

      -- Services NEVER reserve or deduct physical inventory
      v_combined_subtotal := v_combined_subtotal + (v_unit_sen * v_ci.quantity);
    ELSE
      IF v_listing.reserved_quantity < 0 OR (v_listing.quantity - v_listing.reserved_quantity) < v_ci.quantity THEN
        RAISE EXCEPTION 'INSUFFICIENT_LISTING_STOCK';
      END IF;

      IF COALESCE(v_listing.has_variants, false) THEN
        IF v_ci.variant_id IS NULL THEN
          RAISE EXCEPTION 'VARIANT_REQUIRED';
        END IF;

        SELECT lv.* INTO v_variant
        FROM public.listing_variants lv
        WHERE lv.id = v_ci.variant_id
          AND lv.listing_id = v_listing.id;

        IF NOT FOUND OR v_variant.active IS NOT TRUE THEN
          RAISE EXCEPTION 'VARIANT_UNAVAILABLE';
        END IF;

        IF v_variant.reserved_quantity < 0 OR (v_variant.quantity - v_variant.reserved_quantity) < v_ci.quantity THEN
          RAISE EXCEPTION 'INSUFFICIENT_VARIANT_STOCK';
        END IF;

        v_unit_sen := v_variant.price_sen;
      ELSE
        IF v_ci.variant_id IS NOT NULL THEN
          RAISE EXCEPTION 'UNEXPECTED_VARIANT';
        END IF;
        v_unit_sen := v_listing.price_sen;
      END IF;

      v_combined_subtotal := v_combined_subtotal + (v_unit_sen * v_ci.quantity);

      UPDATE public.listings l
      SET reserved_quantity = l.reserved_quantity + v_ci.quantity,
          updated_at = v_now
      WHERE l.id = v_listing.id;

      IF COALESCE(v_listing.has_variants, false) THEN
        UPDATE public.listing_variants lv
        SET reserved_quantity = lv.reserved_quantity + v_ci.quantity
        WHERE lv.id = v_variant.id;
      END IF;
    END IF;
  END LOOP;

  IF v_combined_subtotal < 200 THEN
    RAISE EXCEPTION 'INVALID_ORDER_SUBTOTAL';
  END IF;

  -- Create ONE parent checkout session with ONE RM 1.00 FPX fee
  v_checkout_code := 'CHK-' || to_char(v_now AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYMM') || '-'
    || upper(substr(md5(gen_random_uuid()::text), 1, 6));

  INSERT INTO public.checkout_sessions (
    checkout_code, buyer_id, source, idempotency_key,
    combined_subtotal_sen, fpx_fee_sen, total_paid_sen,
    status, payment_deadline
  ) VALUES (
    v_checkout_code, v_uid, 'cart', v_key,
    v_combined_subtotal, v_fpx, v_combined_subtotal + v_fpx,
    'pending_payment', least(v_now + interval '15 minutes',v_food_deadline)
  )
  RETURNING * INTO v_session;

  -- Split child orders by (seller_id, fulfillment_kind: 'product' | 'service')
  FOR v_group IN
    SELECT DISTINCT
      l.seller_id,
      CASE WHEN l.kind = 'service' THEN 'service' WHEN l.is_food AND l.availability_mode = 'pre_order' THEN 'food:' || jsonb_build_array(l.collection_area_id,extract(epoch from l.pickup_window_start),extract(epoch from l.pickup_window_end))::text ELSE 'product' END AS fulfillment_kind
    FROM public.cart_items ci
    JOIN public.listings l ON l.id = ci.listing_id
    WHERE ci.id = ANY(v_cart_item_ids)
    ORDER BY l.seller_id, fulfillment_kind
  LOOP
    SELECT
      COALESCE(SUM(
        CASE
          WHEN l.kind <> 'service' AND COALESCE(l.has_variants, false) THEN lv.price_sen * ci.quantity
          ELSE l.price_sen * ci.quantity
        END
      ), 0)::integer,
      BOOL_OR(l.kind <> 'service' AND COALESCE(l.is_food, false)),
      MIN(ca.name)
    INTO v_subtotal, v_is_food_order, v_area_name
    FROM public.cart_items ci
    JOIN public.listings l ON l.id = ci.listing_id
    LEFT JOIN public.listing_variants lv ON lv.id = ci.variant_id
    LEFT JOIN public.collection_areas ca ON ca.id = l.collection_area_id
    WHERE ci.id = ANY(v_cart_item_ids)
      AND l.seller_id = v_group.seller_id
      AND (CASE WHEN l.kind = 'service' THEN 'service' WHEN l.is_food AND l.availability_mode = 'pre_order' THEN 'food:' || jsonb_build_array(l.collection_area_id,extract(epoch from l.pickup_window_start),extract(epoch from l.pickup_window_end))::text ELSE 'product' END) = v_group.fulfillment_kind;

    IF v_subtotal < 200 THEN
      RAISE EXCEPTION 'INVALID_ORDER_SUBTOTAL';
    END IF;

    v_commission := ROUND(v_subtotal * 0.02)::integer;
    v_seller_net := GREATEST(0, v_subtotal - v_commission);
    v_order_code := 'BU-' || to_char(v_now AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYMM') || '-'
      || upper(substr(md5(gen_random_uuid()::text), 1, 6));

    v_child_idempotency_key := CASE
      WHEN v_group.fulfillment_kind = 'service' THEN v_key || ':svc'
      WHEN v_group.fulfillment_kind LIKE 'food:%' THEN v_key || ':' || md5(v_group.fulfillment_kind)
      ELSE v_key
    END;

    INSERT INTO public.orders (
      order_code, buyer_id, seller_id, source, checkout_session_id,
      subtotal_sen, fpx_fee_sen, total_paid_sen, commission_sen, seller_net_sen,
      status, is_food_order, collection_area_name, payment_deadline, idempotency_key
    ) VALUES (
      v_order_code, v_uid, v_group.seller_id, 'cart', v_session.id,
      v_subtotal, 0, v_subtotal, v_commission, v_seller_net,
      'pending_payment', COALESCE(v_is_food_order, false),
      COALESCE(v_area_name, 'UMSKAL Campus'),
      v_session.payment_deadline, v_child_idempotency_key
    )
    RETURNING * INTO v_order;

    FOR v_ci IN
      SELECT ci.id AS cart_item_id, ci.listing_id, ci.variant_id, ci.quantity,
             l.kind, l.title, l.price_sen AS listing_price_sen, l.has_variants,
             l.image_paths, l.is_food, l.availability_mode, l.service_mode,
             CASE WHEN l.is_food THEN (SELECT ca.name FROM public.collection_areas ca
               WHERE ca.id = l.collection_area_id) END AS food_collection_area_name,
             l.pickup_window_start, l.pickup_window_end, l.preorder_close_at, l.packaged_food_acknowledged, l.pickup_note,
             lv.price_sen AS variant_price_sen, lv.option_values, lv.image_path AS variant_image_path
      FROM public.cart_items ci
      JOIN public.listings l ON l.id = ci.listing_id
      LEFT JOIN public.listing_variants lv ON lv.id = ci.variant_id
      WHERE ci.id = ANY(v_cart_item_ids)
        AND l.seller_id = v_group.seller_id
        AND (CASE WHEN l.kind = 'service' THEN 'service' WHEN l.is_food AND l.availability_mode = 'pre_order' THEN 'food:' || jsonb_build_array(l.collection_area_id,extract(epoch from l.pickup_window_start),extract(epoch from l.pickup_window_end))::text ELSE 'product' END) = v_group.fulfillment_kind
      ORDER BY ci.listing_id, ci.variant_id NULLS FIRST, ci.id
    LOOP
      v_unit_sen := CASE
        WHEN v_ci.kind <> 'service' AND COALESCE(v_ci.has_variants, false) THEN v_ci.variant_price_sen
        ELSE v_ci.listing_price_sen
      END;

      v_svc_req := NULL;
      v_svc_paths := '{}'::text[];

      IF v_ci.kind = 'service' AND p_service_details IS NOT NULL AND p_service_details ? (v_ci.cart_item_id::text) THEN
        v_svc_entry := p_service_details -> (v_ci.cart_item_id::text);
        IF jsonb_typeof(v_svc_entry) <> 'object' THEN
          RAISE EXCEPTION 'INVALID_SERVICE_DETAILS';
        END IF;

        IF v_svc_entry ? 'requirements' AND jsonb_typeof(v_svc_entry -> 'requirements') <> 'null' THEN
          IF jsonb_typeof(v_svc_entry -> 'requirements') <> 'string' THEN
            RAISE EXCEPTION 'INVALID_SERVICE_REQUIREMENTS';
          END IF;
          v_svc_req := NULLIF(trim(v_svc_entry ->> 'requirements'), '');
          IF v_svc_req IS NOT NULL AND char_length(v_svc_req) > 1500 THEN
            RAISE EXCEPTION 'SERVICE_REQUIREMENTS_TOO_LONG';
          END IF;
        END IF;

        IF v_svc_entry ? 'attachment_paths' AND jsonb_typeof(v_svc_entry -> 'attachment_paths') <> 'null' THEN
          IF jsonb_typeof(v_svc_entry -> 'attachment_paths') <> 'array' THEN
            RAISE EXCEPTION 'INVALID_SERVICE_ATTACHMENTS';
          END IF;
          IF jsonb_array_length(v_svc_entry -> 'attachment_paths') > 5 THEN
            RAISE EXCEPTION 'TOO_MANY_SERVICE_ATTACHMENTS';
          END IF;

          FOR v_raw_path IN
            SELECT value
            FROM jsonb_array_elements_text(v_svc_entry -> 'attachment_paths')
          LOOP
            IF v_raw_path IS NULL
               OR position('..' in v_raw_path) > 0
               OR v_raw_path !~ ('^' || v_uid::text || '/validated/' || v_ci.cart_item_id::text || '/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp|pdf)$') THEN
              RAISE EXCEPTION 'INVALID_SERVICE_ATTACHMENT_PATH';
            END IF;

            SELECT COALESCE((o.metadata->>'size')::bigint, 0) INTO v_obj_size
            FROM storage.objects o
            WHERE o.bucket_id = 'service-order-attachments'
              AND o.name = v_raw_path
              AND COALESCE(o.metadata->>'mimetype', '') IN (
                'image/jpeg', 'image/png', 'image/webp', 'application/pdf'
              )
            FOR UPDATE;

            IF NOT FOUND THEN
              RAISE EXCEPTION 'SERVICE_ATTACHMENT_NOT_FOUND';
            END IF;

            IF v_obj_size <= 0 OR v_obj_size > 5242880 THEN
              RAISE EXCEPTION 'SERVICE_ATTACHMENT_SIZE_INVALID';
            END IF;

            IF EXISTS (
              SELECT 1
              FROM public.order_items oi_existing
              WHERE oi_existing.service_attachment_paths @> ARRAY[v_raw_path]
            ) THEN
              RAISE EXCEPTION 'SERVICE_ATTACHMENT_ALREADY_USED';
            END IF;

            IF NOT (v_raw_path = ANY(v_svc_paths)) THEN
              v_svc_paths := array_append(v_svc_paths, v_raw_path);
            END IF;
          END LOOP;
        END IF;
      END IF;

      INSERT INTO public.order_items (
        order_id, listing_id, variant_id, title_snapshot, variant_snapshot,
        unit_sen, quantity, image_path, is_food, availability_mode,
        pickup_window_start, pickup_window_end, preorder_close_at, packaged_food_acknowledged, food_collection_area_name, pickup_note,
        is_service, service_mode, service_requirements, service_attachment_paths
      ) VALUES (
        v_order.id,
        v_ci.listing_id,
        CASE WHEN v_ci.kind = 'service' THEN NULL ELSE v_ci.variant_id END,
        v_ci.title,
        CASE WHEN v_ci.kind = 'service' THEN NULL ELSE v_ci.option_values END,
        v_unit_sen,
        v_ci.quantity,
        CASE WHEN v_ci.kind <> 'service' AND COALESCE(v_ci.has_variants, false) THEN COALESCE(NULLIF(v_ci.variant_image_path, ''), v_ci.image_paths[1], '') ELSE COALESCE(v_ci.image_paths[1], '') END,
        CASE WHEN v_ci.kind = 'service' THEN false ELSE COALESCE(v_ci.is_food, false) END,
        COALESCE(v_ci.availability_mode, 'ready'),
        v_ci.pickup_window_start,
        v_ci.pickup_window_end,
        v_ci.preorder_close_at,
        v_ci.packaged_food_acknowledged,
        v_ci.food_collection_area_name,
        COALESCE(v_ci.pickup_note, ''),
        (v_ci.kind = 'service'),
        CASE WHEN v_ci.kind = 'service' THEN COALESCE(v_ci.service_mode, 'in_person') ELSE NULL END,
        v_svc_req,
        v_svc_paths
      );
    END LOOP;
  END LOOP;

  -- Delete ONLY the checked-out cart items (unticked items stay in cart_items)
  DELETE FROM public.cart_items ci
  WHERE ci.user_id = v_uid
    AND ci.id = ANY(v_cart_item_ids);

  RETURN QUERY SELECT
    v_session.id, v_session.checkout_code, v_session.source,
    v_session.combined_subtotal_sen, v_session.fpx_fee_sen,
    v_session.total_paid_sen, v_session.status, v_session.payment_deadline;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.create_offer_checkout_atomic(p_offer_id uuid, p_idempotency_key text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, checkout_code text, source text, combined_subtotal_sen integer, fpx_fee_sen integer, total_paid_sen integer, status text, payment_deadline timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz;
  v_key text := trim(COALESCE(p_idempotency_key, 'offer-' || p_offer_id::text));
  v_offer public.offers;
  v_listing public.listings;
  v_variant public.listing_variants;
  v_seller_status text;
  v_area_name text;
  v_existing_order public.orders;
  v_session public.checkout_sessions;
  v_order public.orders;
  v_effective_price_sen integer;
  v_subtotal integer;
  v_fpx integer := 100;
  v_commission integer;
  v_seller_net integer;
  v_checkout_code text;
  v_order_code text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  -- Lock order: offers -> checkout_sessions -> orders -> listings -> listing_variants
  SELECT o.* INTO v_offer
  FROM public.offers o
  WHERE o.id = p_offer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OFFER_NOT_FOUND';
  END IF;

  -- Post-lock wall-clock timestamp for authoritative deadline revalidation
  v_now := clock_timestamp();

  IF v_offer.buyer_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN_BUYER_ONLY';
  END IF;

  IF v_offer.seller_id = v_uid THEN
    RAISE EXCEPTION 'SELF_PURCHASE_FORBIDDEN';
  END IF;

  -- Idempotent return ONLY if already linked to a live pending_payment checkout_session
  -- belonging to this exact offer and strictly before its payment deadline
  IF v_offer.order_id IS NOT NULL THEN
    SELECT ord.* INTO v_existing_order
    FROM public.orders ord
    WHERE ord.id = v_offer.order_id;

    IF FOUND AND v_existing_order.checkout_session_id IS NOT NULL THEN
      SELECT cs.* INTO v_session
      FROM public.checkout_sessions cs
      WHERE cs.id = v_existing_order.checkout_session_id
      FOR UPDATE;

      v_now := clock_timestamp();
      IF FOUND
         AND v_session.status = 'pending_payment'
         AND v_now < v_session.payment_deadline THEN
        RETURN QUERY SELECT
          v_session.id, v_session.checkout_code, v_session.source,
          v_session.combined_subtotal_sen, v_session.fpx_fee_sen,
          v_session.total_paid_sen, v_session.status, v_session.payment_deadline;
        RETURN;
      END IF;
    END IF;
    RAISE EXCEPTION 'OFFER_ORDER_ALREADY_TERMINAL';
  END IF;

  IF v_offer.status <> 'accepted'
     OR v_offer.reservation_released_at IS NOT NULL
     OR v_offer.reservation_expires_at IS NULL
     OR v_now >= v_offer.reservation_expires_at THEN
    RAISE EXCEPTION 'OFFER_HOLD_EXPIRED';
  END IF;

  IF public.is_member_blocked_between(v_offer.buyer_id, v_offer.seller_id) THEN
    RAISE EXCEPTION 'MEMBER_BLOCKED';
  END IF;

  SELECT p.status INTO v_seller_status
  FROM public.profiles p
  WHERE p.id = v_offer.seller_id;

  IF COALESCE(lower(v_seller_status), '') <> 'active' THEN
    RAISE EXCEPTION 'SELLER_NOT_ACTIVE';
  END IF;

  SELECT l.* INTO v_listing
  FROM public.listings l
  WHERE l.id = v_offer.listing_id
  FOR UPDATE;

  IF NOT FOUND OR v_listing.seller_id <> v_offer.seller_id THEN
    RAISE EXCEPTION 'LISTING_OWNER_MISMATCH';
  END IF;

  IF v_listing.status <> 'published'
     OR NOT public.is_listing_bargaining_eligible(
       v_listing.kind,
       v_listing.is_food,
       v_listing.availability_mode
     ) THEN
    RAISE EXCEPTION 'LISTING_NOT_ELIGIBLE';
  END IF;

  IF COALESCE(v_listing.has_variants, false) THEN
    IF v_offer.variant_id IS NULL THEN
      RAISE EXCEPTION 'VARIANT_REQUIRED';
    END IF;

    SELECT lv.* INTO v_variant
    FROM public.listing_variants lv
    WHERE lv.id = v_offer.variant_id
      AND lv.listing_id = v_listing.id
    FOR UPDATE;

    IF NOT FOUND OR v_variant.active IS NOT TRUE THEN
      RAISE EXCEPTION 'VARIANT_UNAVAILABLE';
    END IF;

    IF v_variant.reserved_quantity < 1 OR v_variant.quantity < 1 THEN
      RAISE EXCEPTION 'RESERVATION_INTEGRITY_ERROR';
    END IF;

    v_effective_price_sen := v_variant.price_sen;
  ELSE
    IF v_offer.variant_id IS NOT NULL THEN
      RAISE EXCEPTION 'UNEXPECTED_VARIANT';
    END IF;
    v_effective_price_sen := v_listing.price_sen;
  END IF;

  -- Revalidate offer hold deadline using wall clock AFTER acquiring all listing & variant locks
  v_now := clock_timestamp();
  IF v_now >= v_offer.reservation_expires_at THEN
    RAISE EXCEPTION 'OFFER_HOLD_EXPIRED';
  END IF;

  IF v_offer.offer_price_sen < 200 OR v_offer.offer_price_sen > v_effective_price_sen THEN
    RAISE EXCEPTION 'INVALID_OFFER_PRICE';
  END IF;

  -- Reuse existing 1-unit Phase 5B hold without double-reserving
  IF v_listing.reserved_quantity < 1 OR v_listing.quantity < 1 THEN
    RAISE EXCEPTION 'RESERVATION_INTEGRITY_ERROR';
  END IF;

  SELECT ca.name INTO v_area_name
  FROM public.collection_areas ca
  WHERE ca.id = v_listing.collection_area_id;

  v_subtotal := v_offer.offer_price_sen;
  v_commission := ROUND(v_subtotal * 0.02)::integer;
  v_seller_net := GREATEST(0, v_subtotal - v_commission);
  v_checkout_code := 'CHK-' || to_char(v_now AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYMM') || '-'
    || upper(substr(md5(gen_random_uuid()::text), 1, 6));
  v_order_code := 'BU-' || to_char(v_now AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYMM') || '-'
    || upper(substr(md5(gen_random_uuid()::text), 1, 6));

  INSERT INTO public.checkout_sessions (
    checkout_code, buyer_id, source, idempotency_key,
    combined_subtotal_sen, fpx_fee_sen, total_paid_sen,
    status, payment_deadline
  ) VALUES (
    v_checkout_code, v_uid, 'offer', v_key,
    v_subtotal, v_fpx, v_subtotal + v_fpx,
    'pending_payment', v_offer.reservation_expires_at
  )
  RETURNING * INTO v_session;

  INSERT INTO public.orders (
    order_code, buyer_id, seller_id, source, checkout_session_id,
    subtotal_sen, fpx_fee_sen, total_paid_sen, commission_sen, seller_net_sen,
    status, is_food_order, collection_area_name, payment_deadline, idempotency_key
  ) VALUES (
    v_order_code, v_uid, v_offer.seller_id, 'offer', v_session.id,
    v_subtotal, 0, v_subtotal, v_commission, v_seller_net,
    'pending_payment', false, COALESCE(v_area_name, 'UMSKAL Campus'),
    v_offer.reservation_expires_at, v_key
  )
  RETURNING * INTO v_order;

  INSERT INTO public.order_items (
    order_id, listing_id, variant_id, title_snapshot, variant_snapshot,
    unit_sen, quantity, image_path, is_food, availability_mode, pickup_note
  ) VALUES (
    v_order.id,
    v_listing.id,
    CASE WHEN COALESCE(v_listing.has_variants, false) THEN v_variant.id ELSE NULL END,
    v_listing.title,
    CASE WHEN COALESCE(v_listing.has_variants, false) THEN v_variant.option_values ELSE NULL END,
    v_subtotal,
    1,
    CASE WHEN COALESCE(v_listing.has_variants, false) THEN COALESCE(NULLIF(v_offer.variant_image_path, ''), NULLIF(v_variant.image_path, ''), v_listing.image_paths[1], '') ELSE COALESCE(NULLIF(v_offer.variant_image_path, ''), v_listing.image_paths[1], '') END,
    false,
    'ready',
    ''
  );

  UPDATE public.offers o
  SET order_id = v_order.id
  WHERE o.id = v_offer.id;

  RETURN QUERY SELECT
    v_session.id, v_session.checkout_code, v_session.source,
    v_session.combined_subtotal_sen, v_session.fpx_fee_sen,
    v_session.total_paid_sen, v_session.status, v_session.payment_deadline;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.finalize_order_refund_atomic(p_refund_id uuid, p_attempt_token uuid, p_outcome text, p_refund_ref text DEFAULT NULL::text, p_failure_reason text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_refund public.order_refunds;
  v_dispute public.order_disputes;
  v_order public.orders;
  v_attempt public.financial_execution_attempts;
  v_now timestamptz := clock_timestamp();
  v_next_order_status text;
  v_clean_ref text := trim(COALESCE(p_refund_ref, ''));
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('succeeded', 'failed', 'reconciliation_required') THEN
    RAISE EXCEPTION 'INVALID_REFUND_OUTCOME';
  END IF;

  IF p_attempt_token IS NULL THEN
    RAISE EXCEPTION 'MISSING_ATTEMPT_TOKEN';
  END IF;

  SELECT o.* INTO v_order
  FROM public.order_refunds r
  JOIN public.orders o ON o.id = r.order_id
  WHERE r.id = p_refund_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'REFUND_NOT_FOUND'; END IF;

  -- Strict lock order: profiles -> orders -> order_disputes -> order_refunds -> financial_execution_attempts
  PERFORM 1 FROM public.profiles p WHERE p.id = v_order.seller_id FOR UPDATE;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.id = v_order.id FOR UPDATE;
  SELECT d.* INTO v_dispute FROM public.order_disputes d
    WHERE d.id = (SELECT r0.dispute_id FROM public.order_refunds r0 WHERE r0.id = p_refund_id)
    FOR UPDATE;
  SELECT r.* INTO v_refund FROM public.order_refunds r WHERE r.id = p_refund_id FOR UPDATE;

  IF v_refund.status = 'succeeded' THEN
    RETURN 'already_succeeded';
  END IF;

  IF v_refund.status NOT IN ('processing', 'reconciliation_required')
     OR v_refund.attempt_token IS DISTINCT FROM p_attempt_token THEN
    RETURN 'stale_attempt';
  END IF;

  -- P0.12: Lock & validate corresponding execution attempt (entity_type, entity_id, token, logical_tx_id)
  SELECT a.* INTO v_attempt
  FROM public.financial_execution_attempts a
  WHERE a.attempt_token = p_attempt_token
  FOR UPDATE;

  IF NOT FOUND
     OR v_attempt.entity_type <> 'refund'
     OR v_attempt.entity_id <> v_refund.id
     OR v_attempt.logical_tx_id <> v_refund.idempotency_key THEN
    RAISE EXCEPTION 'ATTEMPT_EVIDENCE_MISMATCH';
  END IF;

  IF NOT public.is_order_payment_verified(v_order.id) THEN
    RAISE EXCEPTION 'PAYMENT_UNVERIFIED';
  END IF;

  IF v_dispute.status <> 'resolved'
     OR v_refund.refund_type <> v_dispute.resolution_type
     OR v_refund.refund_amount_sen <> v_dispute.refund_amount_sen
     OR v_order.status <> 'disputed' THEN
    RAISE EXCEPTION 'INVALID_DISPUTE_STATE';
  END IF;

  IF p_outcome = 'failed' THEN
    -- P0.12: Require definitive persisted provider failure; NEVER fabricate provider_recorded_at!
    IF v_attempt.provider_recorded_at IS NULL OR v_attempt.provider_outcome <> 'failed' THEN
      RAISE EXCEPTION 'UNVERIFIED_PROVIDER_FAILURE';
    END IF;

    UPDATE public.order_refunds r
    SET status = 'failed',
        attempt_token = NULL,
        failure_reason = COALESCE(NULLIF(trim(p_failure_reason), ''), v_attempt.failure_or_uncertainty_reason, 'Simulated refund provider failure'),
        updated_at = v_now
    WHERE r.id = v_refund.id;

    UPDATE public.order_disputes d
    SET refund_execution_status = 'failed', updated_at = v_now
    WHERE d.id = v_dispute.id;

    UPDATE public.financial_execution_attempts a
    SET status = 'finalized',
        finalized_at = v_now
    WHERE a.id = v_attempt.id;

    RETURN 'failed';
  END IF;

  IF p_outcome = 'reconciliation_required' THEN
    -- Never downgrade a definitive recorded success or failure to uncertain!
    IF v_attempt.provider_outcome IN ('succeeded', 'failed') THEN
      RAISE EXCEPTION 'CONFLICTING_PROVIDER_OUTCOME';
    END IF;

    UPDATE public.order_refunds r
    SET status = 'reconciliation_required',
        reconciliation_reason = COALESCE(NULLIF(trim(p_failure_reason), ''), v_attempt.failure_or_uncertainty_reason, 'Uncertain refund provider response'),
        updated_at = v_now
    WHERE r.id = v_refund.id;

    UPDATE public.financial_execution_attempts a
    SET status = 'provider_uncertain',
        provider_outcome = 'reconciliation_required',
        failure_or_uncertainty_reason = COALESCE(NULLIF(trim(p_failure_reason), ''), a.failure_or_uncertainty_reason)
    WHERE a.id = v_attempt.id;

    RETURN 'reconciliation_required';
  END IF;

  -- SUCCEEDED: require trusted persisted provider success & matching simulation_ref (NEVER fabricate provider_recorded_at!)
  IF length(v_clean_ref) = 0 OR (v_refund.simulation_mode AND v_clean_ref NOT LIKE 'SIM-RFD-%') THEN
    RAISE EXCEPTION 'INVALID_REFUND_REF';
  END IF;

  IF v_attempt.provider_recorded_at IS NULL
     OR v_attempt.provider_outcome <> 'succeeded'
     OR v_attempt.simulation_ref IS DISTINCT FROM v_clean_ref THEN
    RAISE EXCEPTION 'UNVERIFIED_PROVIDER_SUCCESS';
  END IF;

  UPDATE public.order_refunds r
  SET status = 'succeeded',
      refund_ref = v_clean_ref,
      attempt_token = NULL,
      completed_at = v_now,
      updated_at = v_now
  WHERE r.id = v_refund.id;

  UPDATE public.order_disputes d
  SET refund_execution_status = 'executed',
      refund_ref = v_clean_ref,
      updated_at = v_now
  WHERE d.id = v_dispute.id;

  UPDATE public.financial_execution_attempts a
  SET status = 'finalized',
      finalized_at = v_now
  WHERE a.id = v_attempt.id;

  INSERT INTO public.financial_adjustments (order_id, refund_id, dispute_id, seller_id, kind, amount_sen, note, created_by, created_at)
  VALUES
    (v_order.id, v_refund.id, v_dispute.id, v_order.seller_id, 'refund_product', v_refund.refund_amount_sen, 'Simulated refund ' || v_clean_ref, v_refund.initiated_by, v_now),
    (v_order.id, v_refund.id, v_dispute.id, v_order.seller_id, 'commission_reversal', v_refund.commission_reversal_sen, '2% commission reversal on refunded subtotal', v_refund.initiated_by, v_now),
    (v_order.id, v_refund.id, v_dispute.id, v_order.seller_id, 'seller_earnings_deduction', v_refund.seller_deduction_sen, 'Seller earnings reduction', v_refund.initiated_by, v_now)
  ON CONFLICT (refund_id, kind) DO NOTHING;

  IF v_refund.refund_type = 'full_refund' THEN
    UPDATE public.orders o
    SET status = 'refunded',
        pickup_pin = NULL,
        dispute_settled_at = CASE WHEN v_dispute.settlement_policy_applied THEN v_now ELSE o.dispute_settled_at END,
        updated_at = v_now
    WHERE o.id = v_order.id;
  ELSIF v_dispute.settlement_policy_applied THEN
    IF v_order.completed_at IS NULL THEN
      IF NOT v_dispute.admin_completion_authorized THEN
        RAISE EXCEPTION 'ADMIN_COMPLETION_AUTHORIZATION_REQUIRED';
      END IF;
      UPDATE public.orders o
      SET status = 'completed', completed_at = v_now, completed_method = 'admin_resolve',
          dispute_settled_at = v_now, pickup_pin = NULL, auto_complete_at = NULL,
          admin_fulfilment_verified_at = CASE WHEN v_dispute.admin_fulfilment_verified THEN v_dispute.resolved_at END,
          updated_at = v_now
      WHERE o.id = v_order.id;
    ELSE
      UPDATE public.orders o SET status = 'completed', dispute_settled_at = v_now, updated_at = v_now
      WHERE o.id = v_order.id;
    END IF;
  ELSE
    IF v_dispute.previous_order_status IN ('paid', 'handed_over', 'completed') THEN
      v_next_order_status := v_dispute.previous_order_status;
    ELSIF v_order.completed_at IS NOT NULL THEN
      v_next_order_status := 'completed';
    ELSIF v_order.handed_over_at IS NOT NULL THEN
      v_next_order_status := 'handed_over';
    ELSE
      v_next_order_status := 'paid';
    END IF;

    UPDATE public.orders o
    SET status = v_next_order_status,
        updated_at = v_now
    WHERE o.id = v_order.id;
  END IF;


  PERFORM public.notify_dispute_decision(v_order,v_refund.id,v_refund.refund_type,
    v_refund.refund_amount_sen,true);

  RETURN 'succeeded';
END;
$function$
;

CREATE OR REPLACE FUNCTION public.record_provider_attempt_outcome_atomic(p_attempt_token uuid, p_provider_outcome text, p_simulation_ref text DEFAULT NULL::text, p_reason text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_attempt public.financial_execution_attempts;
  v_clean_ref text := NULLIF(trim(COALESCE(p_simulation_ref, '')), '');
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_attempt_token IS NULL OR p_provider_outcome IS NULL THEN
    RAISE EXCEPTION 'INVALID_PROVIDER_OUTCOME';
  END IF;

  SELECT a.* INTO v_attempt
  FROM public.financial_execution_attempts a
  WHERE a.attempt_token = p_attempt_token
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF (v_attempt.entity_type = 'refund' AND p_provider_outcome NOT IN ('succeeded', 'failed', 'reconciliation_required'))
     OR (v_attempt.entity_type = 'withdrawal' AND p_provider_outcome NOT IN ('paid', 'failed', 'reconciliation_required')) THEN
    RAISE EXCEPTION 'INVALID_PROVIDER_OUTCOME';
  END IF;

  -- Require valid simulation ref prefix for definitive simulated successes
  IF p_provider_outcome = 'succeeded' AND v_attempt.simulation_mode
     AND (v_clean_ref IS NULL OR v_clean_ref NOT LIKE 'SIM-RFD-%') THEN
    RAISE EXCEPTION 'INVALID_REFUND_REF';
  END IF;
  IF p_provider_outcome = 'paid' AND v_attempt.simulation_mode
     AND (v_clean_ref IS NULL OR v_clean_ref NOT LIKE 'SIM-TRF-%') THEN
    RAISE EXCEPTION 'INVALID_TRANSFER_REF';
  END IF;

  -- P0.12 Immutability: definitive recorded success CANNOT become failure, uncertainty, or a different ref!
  IF v_attempt.provider_outcome IN ('succeeded', 'paid') THEN
    IF p_provider_outcome = v_attempt.provider_outcome
       AND v_clean_ref IS NOT DISTINCT FROM v_attempt.simulation_ref THEN
      RETURN true; -- Idempotent identical replay
    END IF;
    RAISE EXCEPTION 'CONFLICTING_PROVIDER_OUTCOME';
  END IF;

  -- P0.12 Immutability: definitive recorded failure CANNOT become success or uncertainty for the same attempt!
  IF v_attempt.provider_outcome = 'failed' THEN
    IF p_provider_outcome = 'failed' THEN
      RETURN true; -- Idempotent identical replay
    END IF;
    RAISE EXCEPTION 'CONFLICTING_PROVIDER_OUTCOME';
  END IF;

  IF v_attempt.status = 'finalized' THEN
    RETURN true;
  END IF;

  -- Unrecorded (NULL) or uncertain ('reconciliation_required') may transition to trusted definitive outcome
  UPDATE public.financial_execution_attempts a
  SET provider_outcome = p_provider_outcome,
      simulation_ref = COALESCE(v_clean_ref, a.simulation_ref),
      failure_or_uncertainty_reason = COALESCE(NULLIF(trim(p_reason), ''), a.failure_or_uncertainty_reason),
      status = CASE
        WHEN p_provider_outcome IN ('succeeded', 'paid') THEN 'provider_succeeded'
        WHEN p_provider_outcome = 'failed' THEN 'provider_failed'
        ELSE 'provider_uncertain'
      END,
      provider_recorded_at = COALESCE(a.provider_recorded_at, v_now)
  WHERE a.id = v_attempt.id;

  RETURN true;
END;
$function$
;

REVOKE ALL ON FUNCTION public.create_cart_checkout_atomic(text, jsonb, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_cart_checkout_atomic(text, jsonb, uuid[]) TO authenticated;

REVOKE ALL ON FUNCTION public.create_offer_checkout_atomic(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_offer_checkout_atomic(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.confirm_checkout_payment_atomic(uuid, text, text, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_checkout_payment_atomic(uuid, text, text, integer, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.admin_resolve_order_dispute_atomic(uuid, text, text, integer, text, boolean, boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_resolve_order_dispute_atomic(uuid, text, text, integer, text, boolean, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.record_provider_attempt_outcome_atomic(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_provider_attempt_outcome_atomic(uuid, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.finalize_order_refund_atomic(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_order_refund_atomic(uuid, uuid, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION
  buyu_rewards.guard_voucher(),
  buyu_rewards.point_candidates(uuid, boolean, timestamptz, timestamptz, boolean),
  buyu_rewards.reconcile_member_points(uuid),
  buyu_rewards.reconcile_points_page(uuid, integer)
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_reward_audit(integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_reward_audit(integer) TO authenticated;

ALTER TABLE public.checkout_sessions
  DROP CONSTRAINT IF EXISTS checkout_sessions_total_paid_check,
  DROP CONSTRAINT IF EXISTS checkout_sessions_discount_sen_check,
  DROP CONSTRAINT IF EXISTS checkout_sessions_payment_status_check,
  DROP COLUMN IF EXISTS discount_sen,
  ADD CONSTRAINT checkout_sessions_check CHECK (total_paid_sen = combined_subtotal_sen + fpx_fee_sen),
  ADD CONSTRAINT checkout_sessions_payment_status_check
    CHECK (payment_status IN ('pending', 'paid', 'failed', 'expired', 'late_payment_review'));

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_discount_sen_check,
  DROP COLUMN IF EXISTS discount_sen;

ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS order_items_listing_kind_check,
  DROP CONSTRAINT IF EXISTS order_items_discount_sen_check,
  DROP COLUMN IF EXISTS listing_kind,
  DROP COLUMN IF EXISTS discount_sen;

ALTER TABLE public.order_refunds
  DROP CONSTRAINT IF EXISTS order_refunds_funding_split_check,
  DROP COLUMN IF EXISTS buyer_refund_sen,
  DROP COLUMN IF EXISTS subsidy_recovery_sen;

ALTER TABLE public.financial_adjustments
  DROP CONSTRAINT IF EXISTS financial_adjustments_kind_check,
  ADD CONSTRAINT financial_adjustments_kind_check
    CHECK (kind IN ('refund_product', 'commission_reversal', 'seller_earnings_deduction'));

COMMIT;