-- One authorised DDL-only rehearsal on Buy-U Website (duwwlcpdidrxkixvflag).
-- Use psql -X -W -v ON_ERROR_STOP=1. Run the read-only baseline file on the same connection first.
BEGIN;
SET LOCAL application_name = 'buyu-r02b-ddl-verifier';
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '15s';
SET LOCAL idle_in_transaction_session_timeout = '10s';
SET LOCAL transaction_timeout = '30s';

DO $quiet_window$
BEGIN
  IF current_user <> 'postgres' OR current_database() <> 'postgres'
    OR current_setting('server_version_num')::integer <> 170012 THEN
    RAISE EXCEPTION 'R02B unexpected owner, database, or PostgreSQL version';
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job_run_details
     WHERE end_time IS NULL AND status IN ('running','starting','connecting','sending'))
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_locks WHERE pid IS DISTINCT FROM pg_backend_pid()
      AND relation IN ('public.profiles'::regclass,'public.checkout_sessions'::regclass,
        'public.orders'::regclass,'public.payments'::regclass,'public.admin_audit_logs'::regclass,
        'buyu_rewards.reward_point_ledger'::regclass))
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_stat_activity
      WHERE pid <> pg_backend_pid() AND datname = current_database() AND state = 'active'
        AND query ~* '(checkout_sessions|confirm_checkout_payment|create_cart_checkout|create_offer_checkout|toyyibpay)')
    OR EXISTS (SELECT 1 FROM public.checkout_sessions WHERE created_at >= now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'R02B quiet-window check failed';
  END IF;
END
$quiet_window$;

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

DO $verifier$
DECLARE
  mismatches text;
BEGIN
  SELECT string_agg(e.signature, ', ') INTO mismatches
  FROM (VALUES
    ('buyu_rewards.point_rules()', 'sql', 'i', 0,
      'TABLE(version integer, verification_points integer, buyer_points integer, seller_points integer, minimum_merchandise_sen integer, buyer_daily_awards integer, seller_daily_awards integer)'),
    ('buyu_rewards.point_candidates(uuid,boolean,timestamptz,timestamptz,boolean)', 'sql', 's', 1,
      'TABLE(event_type text, source_type text, source_id uuid, qualified_at timestamp with time zone, points integer)'),
    ('buyu_rewards.reconcile_member_points(uuid)', 'plpgsql', 'v', 0, 'text'),
    ('buyu_rewards.reconcile_points_page(uuid,integer)', 'plpgsql', 'v', 2,
      'TABLE(member_id uuid, outcome text, error_code text)'),
    ('buyu_rewards.point_balance(uuid)', 'sql', 's', 0, 'numeric')
  ) e(signature, language, volatility, defaults, result)
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.signature)
  LEFT JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE p.oid IS NULL OR p.prokind <> 'f' OR p.prosecdef
    OR l.lanname IS DISTINCT FROM e.language OR p.provolatile::text IS DISTINCT FROM e.volatility
    OR p.pronargdefaults IS DISTINCT FROM e.defaults OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']
    OR pg_catalog.pg_get_function_result(p.oid) IS DISTINCT FROM e.result
    OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f',p.proowner))) a
      WHERE a.grantee <> p.proowner)
    OR EXISTS (SELECT 1 FROM (VALUES ('anon'),('authenticated'),('service_role')) r(role_name)
      WHERE pg_catalog.has_function_privilege(r.role_name,p.oid,'EXECUTE'));
  IF mismatches IS NOT NULL
    OR (SELECT count(*) FROM pg_catalog.pg_proc WHERE pronamespace = 'buyu_rewards'::regnamespace) <> 10 THEN
    RAISE EXCEPTION 'R02B function signature or private invoker privileges differ: %', mismatches;
  END IF;

  IF (SELECT count(*) FROM buyu_rewards.point_rules()) <> 1 OR NOT EXISTS (
    SELECT 1 FROM buyu_rewards.point_rules()
    WHERE (version,verification_points,buyer_points,seller_points,minimum_merchandise_sen,buyer_daily_awards,seller_daily_awards)
      = (1,20,20,25,500,5,10)
  ) THEN RAISE EXCEPTION 'R02B rule constants differ'; END IF;
  IF buyu_rewards.reconcile_member_points(NULL::uuid) IS DISTINCT FROM 'disabled'
    OR EXISTS (SELECT 1 FROM buyu_rewards.reconcile_points_page(NULL,1))
    OR buyu_rewards.point_balance(NULL::uuid) IS DISTINCT FROM 0::numeric
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_voucher_campaigns)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers)
    OR pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.policy()
      WHERE rule_version = 1 AND points_capture IS FALSE AND coupon_issuance IS FALSE
        AND discounted_checkout IS FALSE AND points_cutoff IS NULL) THEN
    RAISE EXCEPTION 'R02B disabled-state assertions failed';
  END IF;
END
$verifier$;

SELECT 'R02B_DDL_PASS';
ROLLBACK;
