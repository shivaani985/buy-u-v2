-- Review only. Never execute on Buy-U Website. Run with psql -X -v ON_ERROR_STOP=1 on an approved disposable database.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- BEGIN MIGRATION BODY
DO $preflight$
BEGIN
  IF pg_catalog.to_regclass('buyu_rewards.reward_point_ledger') IS NULL
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.policy()
      WHERE rule_version = 1 AND points_capture IS FALSE AND coupon_issuance IS FALSE
        AND discounted_checkout IS FALSE AND points_cutoff IS NULL)
    OR pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL THEN
    RAISE EXCEPTION 'R02B requires installed, default-disabled R02A';
  END IF;
END
$preflight$;

CREATE FUNCTION buyu_rewards.point_rules()
RETURNS TABLE (version integer, verification_points integer, buyer_points integer, seller_points integer,
  minimum_merchandise_sen integer, buyer_daily_awards integer, seller_daily_awards integer)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT 1, 20, 20, 25, 500, 5, 10;
$$;

CREATE FUNCTION buyu_rewards.point_candidates(
  p_member uuid, p_seller boolean, p_cutoff timestamptz, p_as_of timestamptz, p_can_earn boolean DEFAULT true
)
RETURNS TABLE (event_type text, source_type text, source_id uuid, qualified_at timestamptz, points integer)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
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
$$;

CREATE FUNCTION buyu_rewards.reconcile_member_points(p_member uuid)
RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog AS $$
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
$$;

CREATE FUNCTION buyu_rewards.reconcile_points_page(p_after uuid DEFAULT NULL, p_limit integer DEFAULT 5)
RETURNS TABLE (member_id uuid, outcome text, error_code text)
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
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
$$;

CREATE FUNCTION buyu_rewards.point_balance(p_subject uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(sum(l.points_delta), 0)
  FROM buyu_rewards.reward_point_ledger l WHERE l.subject_id = p_subject;
$$;

REVOKE ALL ON FUNCTION buyu_rewards.point_rules(),
  buyu_rewards.point_candidates(uuid, boolean, timestamptz, timestamptz, boolean),
  buyu_rewards.reconcile_member_points(uuid), buyu_rewards.reconcile_points_page(uuid, integer),
  buyu_rewards.point_balance(uuid) FROM PUBLIC, anon, authenticated, service_role;
-- END MIGRATION BODY

-- Disposable Buy-U PostgreSQL only. All fixture changes are rolled back.
DO $off$
BEGIN
  IF buyu_rewards.reconcile_member_points(gen_random_uuid()) <> 'disabled'
    OR EXISTS (SELECT 1 FROM buyu_rewards.reconcile_points_page()) THEN
    RAISE EXCEPTION 'Default-disabled reconciliation wrote or scheduled work';
  END IF;
  IF EXISTS (
    SELECT 1 FROM (VALUES ('anon'), ('authenticated'), ('service_role')) r(role_name)
    WHERE has_schema_privilege(r.role_name, 'buyu_rewards', 'USAGE')
      OR has_function_privilege(r.role_name, 'buyu_rewards.reconcile_member_points(uuid)', 'EXECUTE')
      OR has_function_privilege(r.role_name, 'buyu_rewards.reconcile_points_page(uuid,integer)', 'EXECUTE')
      OR has_function_privilege(r.role_name, 'buyu_rewards.point_balance(uuid)', 'EXECUTE')
      OR has_function_privilege(r.role_name, 'buyu_rewards.point_candidates(uuid,boolean,timestamptz,timestamptz,boolean)', 'EXECUTE')
  ) THEN RAISE EXCEPTION 'Unexpected API-role access to points engine'; END IF;
END
$off$;

-- Model eventual activation only in this disposable transaction. No cron or coupons.
DO $fixture_activation$
BEGIN
  EXECUTE format('CREATE VIEW buyu_rewards.initial_points_activation AS SELECT %L::timestamptz AS cutoff',
    statement_timestamp() - interval '30 days');
END
$fixture_activation$;
CREATE OR REPLACE FUNCTION buyu_rewards.policy()
RETURNS TABLE (rule_version integer, points_capture boolean, coupon_issuance boolean,
  discounted_checkout boolean, points_cutoff timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT 1, true, false, false, cutoff FROM buyu_rewards.initial_points_activation;
$$;

CREATE FUNCTION pg_temp.assert_points(holds boolean, message text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF holds IS DISTINCT FROM true THEN RAISE EXCEPTION '%', message; END IF;
END;
$$;

CREATE FUNCTION pg_temp.points_member(role_name text, confirmed timestamptz, admin_account boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  member uuid := gen_random_uuid();
  suffix text := replace(member::text, '-', '');
BEGIN
  INSERT INTO auth.users (id, email, aud, role, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  VALUES (member, 'r02b-' || suffix || CASE WHEN role_name = 'student' THEN '@iluv.ums.edu.my' ELSE '@ums.edu.my' END,
    'authenticated', 'authenticated', confirmed, jsonb_build_object('is_admin', admin_account),
    jsonb_build_object('full_name', 'R02B Fixture', 'faculty', 'FKI', 'matric_number', 'R' || left(suffix,15)));
  RETURN member;
END;
$$;

CREATE FUNCTION pg_temp.points_checkout(buyer uuid, gross integer, paid timestamptz)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  checkout uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.checkout_sessions (id, checkout_code, buyer_id, source, idempotency_key,
    combined_subtotal_sen, total_paid_sen, status, payment_status, payment_deadline, paid_at, verified_at,
    transaction_ref, bill_code, bill_creation_state)
  VALUES (checkout, 'R02B-' || checkout, buyer, 'cart', checkout::text, gross, gross + 100, 'paid', 'paid',
    paid + interval '1 hour', paid, paid, 'R02B-' || checkout, 'R02B-' || checkout, 'ready');
  INSERT INTO public.payment_transaction_registry (transaction_ref, owner_kind, owner_id, created_at)
  VALUES ('R02B-' || checkout, 'checkout_session', checkout, paid);
  RETURN checkout;
END;
$$;

CREATE FUNCTION pg_temp.points_listing(seller uuid, form text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  listing uuid;
  category text;
  area text;
  tomorrow_myt date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + 1;
BEGIN
  SELECT id INTO STRICT category FROM public.categories
    WHERE active AND kind = CASE WHEN form = 'service' THEN 'service' ELSE 'product' END ORDER BY id LIMIT 1;
  SELECT id INTO STRICT area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;
  INSERT INTO public.listings (seller_id, kind, title, description, category_id, price_sen, quantity,
    is_food, availability_mode, packaged_food_acknowledged, collection_area_id, preorder_close_at,
    pickup_window_start, pickup_window_end, service_mode)
  VALUES (seller, CASE form WHEN 'service' THEN 'service' WHEN 'preloved' THEN 'pre_loved' ELSE 'business' END,
    'R02B fixture listing', 'Synthetic listing for points verification', category, 700, 1,
    form IN ('packaged', 'preorder'), CASE WHEN form = 'preorder' THEN 'pre_order' ELSE 'ready' END,
    form = 'packaged', CASE WHEN form = 'preorder' THEN area END,
    CASE WHEN form = 'preorder' THEN (tomorrow_myt + time '09:00') AT TIME ZONE 'Asia/Kuala_Lumpur' END,
    CASE WHEN form = 'preorder' THEN (tomorrow_myt + time '10:00') AT TIME ZONE 'Asia/Kuala_Lumpur' END,
    CASE WHEN form = 'preorder' THEN (tomorrow_myt + time '11:00') AT TIME ZONE 'Asia/Kuala_Lumpur' END,
    CASE WHEN form = 'service' THEN 'remote' END)
  RETURNING id INTO listing;
  RETURN listing;
END;
$$;

CREATE FUNCTION pg_temp.points_order(parent uuid, buyer uuid, seller uuid, listing uuid, gross integer,
  complete_at timestamptz, final_at timestamptz, method text DEFAULT 'pickup_pin')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  order_key uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.orders (id, order_code, checkout_session_id, buyer_id, seller_id, source, subtotal_sen,
    fpx_fee_sen, total_paid_sen, commission_sen, seller_net_sen, status, payment_deadline,
    paid_at, handed_over_at, completed_at, completed_method, protection_expires_at)
  VALUES (order_key, 'R02B-' || order_key, parent, buyer, seller, 'cart', gross, 0, gross, gross * 2 / 100,
    gross - gross * 2 / 100, 'completed', complete_at, complete_at - interval '1 hour',
    complete_at, complete_at, method, final_at);
  INSERT INTO public.order_items (order_id, listing_id, title_snapshot, unit_sen, quantity, is_food,
    availability_mode, preorder_close_at, pickup_window_start, pickup_window_end, packaged_food_acknowledged,
    is_service, service_mode)
  SELECT order_key, l.id, l.title, gross, 1, l.is_food, l.availability_mode,
    CASE WHEN l.availability_mode = 'pre_order' THEN complete_at - interval '2 days' ELSE l.preorder_close_at END,
    CASE WHEN l.availability_mode = 'pre_order' THEN complete_at - interval '2 hours' ELSE l.pickup_window_start END,
    CASE WHEN l.availability_mode = 'pre_order' THEN complete_at + interval '2 hours' ELSE l.pickup_window_end END,
    l.packaged_food_acknowledged, l.kind = 'service', l.service_mode
  FROM public.listings l WHERE l.id = listing;
  RETURN order_key;
END;
$$;

CREATE FUNCTION pg_temp.points_dispute(order_key uuid, buyer uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  dispute uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.order_disputes (id, order_id, opened_by, reason, dispute_code, previous_order_status)
  VALUES (dispute, order_key, buyer, 'Synthetic points dispute', 'R02B-' || dispute, 'completed');
  RETURN dispute;
END;
$$;

CREATE FUNCTION pg_temp.points_refund(dispute uuid, order_key uuid, admin_key uuid,
  refund_kind text, amount integer, finished timestamptz)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  refund uuid := gen_random_uuid();
BEGIN
  PERFORM set_config('request.jwt.claim.sub', admin_key::text, true);
  UPDATE public.order_disputes SET status = 'under_review', under_review_at = finished, under_review_by = admin_key
  WHERE id = dispute;
  UPDATE public.order_disputes SET status = 'resolved', resolution_type = refund_kind,
    resolution_explanation = 'Synthetic dispute resolution for rewards verifier',
    resolved_at = finished, resolved_by = admin_key, refund_amount_sen = amount, refund_execution_status = 'executed'
  WHERE id = dispute;
  INSERT INTO public.order_refunds (id, refund_code, dispute_id, order_id, refund_type, refund_amount_sen,
    commission_reversal_sen, seller_deduction_sen, status, idempotency_key, completed_at)
  VALUES (refund, 'R02B-' || refund, dispute, order_key, refund_kind, amount,
    amount * 2 / 100, amount - amount * 2 / 100, 'succeeded', refund::text, finished);
  UPDATE public.orders SET status = CASE WHEN refund_kind = 'full_refund' THEN 'refunded' ELSE 'completed' END,
    dispute_settled_at = finished WHERE id = order_key;
END;
$$;

DO $earning$
DECLARE
  cutoff timestamptz := (SELECT points_cutoff FROM buyu_rewards.policy());
  finished timestamptz := (((now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date - 6) + time '16:00')
    AT TIME ZONE 'Asia/Kuala_Lumpur';
  paid timestamptz := finished - interval '4 days';
  buyer uuid := pg_temp.points_member('staff', cutoff - interval '1 day');
  unverified uuid := pg_temp.points_member('staff', NULL);
  seller uuid := pg_temp.points_member('student', cutoff + interval '1 day');
  other_seller uuid := pg_temp.points_member('student', cutoff + interval '1 day');
  admin_key uuid := pg_temp.points_member('staff', cutoff + interval '1 day', true);
  subject uuid := (SELECT reward_subject_id FROM public.profiles WHERE id = buyer);
  seller_subject uuid := (SELECT reward_subject_id FROM public.profiles WHERE id = seller);
  product uuid := pg_temp.points_listing(seller, 'preloved');
  packaged uuid := pg_temp.points_listing(seller, 'packaged');
  preorder uuid := pg_temp.points_listing(seller, 'preorder');
  service uuid := pg_temp.points_listing(other_seller, 'service');
  multi uuid := pg_temp.points_checkout(buyer, 700, paid);
  exact uuid := pg_temp.points_checkout(buyer, 500, paid);
  small uuid := pg_temp.points_checkout(buyer, 499, paid);
  blocked uuid := pg_temp.points_checkout(buyer, 2100, paid);
  partial_checkout uuid := pg_temp.points_checkout(buyer, 700, paid);
  partial_order uuid;
  partial_dispute uuid;
  full_order uuid;
  full_dispute uuid;
  audit_id bigint;
  below_checkout uuid;
  below_order uuid;
  verified_admin_checkout uuid;
  verified_admin_order uuid;
  verified_admin_dispute uuid;
  payment_hold uuid;
  snapshot_hold uuid;
  snapshot_order uuid;
  registry_hold uuid;
BEGIN
  PERFORM pg_temp.assert_points(buyu_rewards.reconcile_member_points(unverified) = 'ineligible', 'Unverified member earned points');
  PERFORM pg_temp.points_order(multi,buyer,seller,packaged,300,paid,finished);
  PERFORM pg_temp.points_order(multi,buyer,other_seller,service,400,paid,finished);
  full_order := pg_temp.points_order(exact,buyer,seller,product,500,paid,finished);
  PERFORM pg_temp.assert_points(public.is_order_payment_verified(full_order),
    'Real order payment RPC rejected the paid fixture');
  PERFORM pg_temp.assert_points(public.confirm_checkout_payment_atomic(exact,'R02B-' || exact,
    'R02B-' || exact,600,'{}'::jsonb) = 'already_paid', 'Real confirmation RPC rejected the registered replay');
  PERFORM pg_temp.points_order(small,buyer,seller,preorder,499,paid,finished);
  PERFORM pg_temp.points_order(blocked,buyer,seller,product,700,paid,finished,'auto_complete');
  PERFORM pg_temp.points_order(blocked,buyer,seller,product,700,paid,finished,'admin_resolve');
  PERFORM pg_temp.points_order(blocked,buyer,other_seller,service,700,paid,now()+interval '1 hour');
  partial_order := pg_temp.points_order(partial_checkout,buyer,seller,packaged,700,paid,finished);
  PERFORM pg_temp.points_order(NULL,buyer,seller,product,700,paid,finished);
  PERFORM pg_temp.points_order(pg_temp.points_checkout(buyer,700,cutoff-interval '1 second'),
    buyer,seller,product,700,paid,finished);
  payment_hold := pg_temp.points_checkout(buyer,700,paid);
  PERFORM pg_temp.points_order(payment_hold,buyer,seller,product,700,paid,finished);
  UPDATE public.checkout_sessions SET verified_at = NULL WHERE id = payment_hold;
  registry_hold := pg_temp.points_checkout(buyer,700,paid);
  PERFORM pg_temp.points_order(registry_hold,buyer,seller,product,700,paid,finished);
  DELETE FROM public.payment_transaction_registry WHERE owner_id = registry_hold;
  snapshot_hold := pg_temp.points_checkout(buyer,700,paid);
  snapshot_order := pg_temp.points_order(snapshot_hold,buyer,seller,product,700,paid,finished);
  UPDATE public.order_items SET unit_sen = 699 WHERE order_id = snapshot_order;

  PERFORM pg_temp.assert_points(buyu_rewards.reconcile_member_points(buyer) = 'reconciled', 'Buyer reconciliation failed');
  PERFORM pg_temp.assert_points(buyu_rewards.point_balance(subject) = 80, 'Verification, RM5 or multi-seller threshold failed');
  PERFORM pg_temp.assert_points((SELECT qualified_at = cutoff FROM buyu_rewards.reward_point_ledger
    WHERE event_type = 'verification' AND subject_id = subject), 'Existing verification failed to backfill from cutoff');
  PERFORM buyu_rewards.reconcile_member_points(seller);
  PERFORM pg_temp.assert_points(buyu_rewards.point_balance(seller_subject) = 70, 'Individual seller eligibility failed');
  PERFORM buyu_rewards.reconcile_member_points(buyer);
  PERFORM pg_temp.assert_points((SELECT count(*) = 4 FROM buyu_rewards.reward_point_ledger
    WHERE subject_id = subject), 'Repeated reconciliation duplicated awards');

  partial_dispute := pg_temp.points_dispute(partial_order, buyer);
  PERFORM buyu_rewards.reconcile_member_points(buyer);
  PERFORM pg_temp.assert_points(buyu_rewards.point_balance(subject) = 60, 'Open dispute did not hold existing entitlement');
  PERFORM pg_temp.points_refund(partial_dispute,partial_order,admin_key,'partial_refund',200,finished);
  PERFORM buyu_rewards.reconcile_member_points(buyer);
  PERFORM buyu_rewards.reconcile_member_points(seller);
  PERFORM pg_temp.assert_points(buyu_rewards.point_balance(subject) = 80
    AND buyu_rewards.point_balance(seller_subject) = 70, 'RM5 partial refund did not retain full awards');
  PERFORM pg_temp.assert_points((SELECT count(*) = 1 FROM buyu_rewards.reward_point_ledger
    WHERE subject_id = subject AND source_id = partial_checkout AND requalifies_after_id IS NOT NULL),
    'Partial refund requalification missing or duplicated');

  full_dispute := pg_temp.points_dispute(full_order,buyer);
  PERFORM pg_temp.points_refund(full_dispute,full_order,admin_key,'full_refund',500,finished);
  INSERT INTO public.admin_audit_logs (admin_id,action,reason)
  VALUES (admin_key,'r02b_verifier_fixture','Synthetic prior points debit') RETURNING id INTO audit_id;
  INSERT INTO buyu_rewards.reward_point_ledger (member_id,subject_id,event_type,points_delta,source_type,source_id,
    idempotency_key,rule_version,qualified_at,reason,audit_log_id)
  VALUES (buyer,subject,'admin_adjustment',-80,'admin',gen_random_uuid(),'r02b-fixture:'||subject,1,
    finished,'Synthetic prior debit representing points no longer available',audit_id);
  PERFORM buyu_rewards.reconcile_member_points(buyer);
  PERFORM buyu_rewards.reconcile_member_points(buyer);
  PERFORM pg_temp.assert_points(buyu_rewards.point_balance(subject) = -20, 'Full refund or negative calculated balance failed');
  PERFORM pg_temp.assert_points((SELECT count(*) = 1 FROM buyu_rewards.reward_point_ledger
    WHERE subject_id = subject AND source_id = exact AND event_type = 'reversal'), 'Refund emitted duplicate reversal');

  below_checkout := pg_temp.points_checkout(buyer,700,paid);
  below_order := pg_temp.points_order(below_checkout,buyer,seller,preorder,700,paid,finished);
  PERFORM buyu_rewards.reconcile_member_points(buyer);
  PERFORM pg_temp.assert_points(buyu_rewards.point_balance(subject) = 0, 'Verified pre-order food did not earn points');
  PERFORM pg_temp.points_refund(pg_temp.points_dispute(below_order,buyer),below_order,admin_key,'partial_refund',201,finished);
  PERFORM buyu_rewards.reconcile_member_points(buyer);
  PERFORM pg_temp.assert_points(buyu_rewards.point_balance(subject) = -20, 'RM4.99 partial refund was not reversed');

  verified_admin_checkout := pg_temp.points_checkout(buyer,700,paid);
  verified_admin_order := pg_temp.points_order(verified_admin_checkout,buyer,seller,product,700,paid,finished,'admin_resolve');
  verified_admin_dispute := pg_temp.points_dispute(verified_admin_order,buyer);
  PERFORM set_config('request.jwt.claim.sub',admin_key::text,true);
  UPDATE public.order_disputes SET status = 'under_review',
    under_review_at = finished, under_review_by = admin_key WHERE id = verified_admin_dispute;
  UPDATE public.order_disputes SET status = 'resolved', resolution_type = 'release_to_seller',
    resolution_explanation = 'Synthetic verified administrative fulfilment',
    resolved_at = finished, resolved_by = admin_key, admin_completion_authorized = true,
    admin_fulfilment_verified = true WHERE id = verified_admin_dispute;
  UPDATE public.orders SET admin_fulfilment_verified_at = finished, dispute_settled_at = finished
    WHERE id = verified_admin_order;
  PERFORM buyu_rewards.reconcile_member_points(buyer);
  PERFORM pg_temp.assert_points(buyu_rewards.point_balance(subject) = 0, 'Verified administrative fulfilment was not counted');
END
$earning$;

DO $limits$
DECLARE
  cutoff timestamptz := (SELECT points_cutoff FROM buyu_rewards.policy());
  midnight timestamptz := ((now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date - 6)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur';
  paid timestamptz := midnight - interval '4 days';
  member uuid := pg_temp.points_member('student', paid);
  peer uuid := pg_temp.points_member('student', paid);
  subject uuid := (SELECT reward_subject_id FROM public.profiles WHERE id = member);
  own_listing uuid := pg_temp.points_listing(member,'service');
  other_listing uuid := pg_temp.points_listing(peer,'business');
  first_parent uuid;
  first_order uuid;
  next_day uuid;
  parent uuid;
BEGIN
  FOR i IN 1..6 LOOP
    parent := pg_temp.points_checkout(member,700,paid);
    IF i = 1 THEN first_parent := parent; END IF;
    PERFORM pg_temp.points_order(parent,member,peer,other_listing,700,paid,midnight + i * interval '1 minute');
  END LOOP;
  FOR i IN 1..11 LOOP
    parent := pg_temp.points_checkout(peer,700,paid);
    PERFORM pg_temp.points_order(parent,peer,member,own_listing,700,paid,midnight + i * interval '1 minute');
  END LOOP;
  next_day := pg_temp.points_checkout(member,700,paid);
  PERFORM pg_temp.points_order(next_day,member,peer,other_listing,700,paid,midnight - interval '1 second');

  PERFORM buyu_rewards.reconcile_member_points(member);
  PERFORM pg_temp.assert_points(buyu_rewards.point_balance(subject) = 390, 'MYT rollover or 350-point daily cap failed');
  PERFORM pg_temp.assert_points((SELECT count(*) = 5 FROM buyu_rewards.reward_point_ledger
    WHERE subject_id = subject AND event_type = 'buyer_earned'
      AND earning_date_myt = (midnight AT TIME ZONE 'Asia/Kuala_Lumpur')::date), 'Buyer cap failed');
  PERFORM pg_temp.assert_points((SELECT count(*) = 10 FROM buyu_rewards.reward_point_ledger
    WHERE subject_id = subject AND event_type = 'seller_earned'), 'Seller cap failed');
  SELECT id INTO STRICT first_order FROM public.orders WHERE checkout_session_id = first_parent;
  PERFORM pg_temp.points_dispute(first_order,member);
  PERFORM buyu_rewards.reconcile_member_points(member);
  PERFORM pg_temp.assert_points(buyu_rewards.point_balance(subject) = 390 AND EXISTS (
    SELECT 1 FROM buyu_rewards.reward_point_ledger WHERE subject_id = subject AND source_id = first_parent
      AND event_type = 'reversal'), 'Cap re-ranking failed to promote the next eligible checkout');

  PERFORM pg_temp.assert_points(NOT EXISTS (SELECT 1 FROM buyu_rewards.point_candidates(member, true, cutoff, now()) a
    JOIN buyu_rewards.point_candidates(member, true, cutoff, now()) b
      ON a.event_type = b.event_type AND a.source_id = b.source_id
    GROUP BY a.event_type,a.source_id HAVING count(*) > 1), 'Duplicate capped source');
END
$limits$;

CREATE FUNCTION buyu_rewards.reject_points_fixture()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.member_id::text = current_setting('buyu.verifier_failed_member', true) THEN
    RAISE EXCEPTION 'Synthetic reconciliation failure' USING ERRCODE = '22000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER r02b_fixture_failure BEFORE INSERT ON buyu_rewards.reward_point_ledger
FOR EACH ROW EXECUTE FUNCTION buyu_rewards.reject_points_fixture();

DO $retry$
DECLARE
  member uuid := pg_temp.points_member('staff', now() - interval '1 day');
  subject uuid := (SELECT reward_subject_id FROM public.profiles WHERE id = member);
  preceding uuid := (SELECT p.id FROM public.profiles p WHERE p.id < member ORDER BY p.id DESC LIMIT 1);
  result record;
BEGIN
  PERFORM set_config('buyu.verifier_failed_member',member::text,true);
  SELECT * INTO STRICT result FROM buyu_rewards.reconcile_points_page(preceding, 1);
  PERFORM pg_temp.assert_points(result.member_id = member AND result.outcome = 'error'
    AND result.error_code = '22000' AND buyu_rewards.point_balance(subject) = 0,
    'Worker error was not returned with a clean ledger');
  PERFORM set_config('buyu.verifier_failed_member','',true);
  SELECT * INTO STRICT result FROM buyu_rewards.reconcile_points_page(preceding, 1);
  PERFORM pg_temp.assert_points(result.member_id = member AND result.outcome = 'reconciled'
    AND buyu_rewards.point_balance(subject) = 20, 'Failed subject did not recover on replay');
END
$retry$;

SELECT 'R02B single-session runtime assertions passed' AS result;
ROLLBACK;
