-- Buy-U Rewards R06: Isolated Sandbox Verification Gate, Automated Workers, and Ops Monitoring.
-- Requires installed, default-disabled R02A, R02B, R03, R04, and R05.
-- Keeps all three global Rewards controls OFF (points_capture = false, coupon_issuance = false, discounted_checkout = false).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- BEGIN MIGRATION BODY
DO $preflight$
BEGIN
  IF to_regprocedure('buyu_rewards.point_balance(uuid)') IS NULL
    OR to_regprocedure('public.issue_reward_coupon(uuid,uuid)') IS NULL
    OR to_regprocedure('public.get_my_rewards(integer,integer,integer)') IS NULL
    OR to_regprocedure('public.record_late_payment_resolution_evidence_atomic(uuid,text,text,integer,text,timestamptz,jsonb)') IS NULL
    OR to_regclass('buyu_rewards.reward_late_payment_resolutions') IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM buyu_rewards.policy()
      WHERE rule_version = 1
        AND points_capture IS FALSE
        AND coupon_issuance IS FALSE
        AND discounted_checkout IS FALSE
        AND points_cutoff IS NULL
    ) THEN
    RAISE EXCEPTION 'R06 requires installed, default-disabled R02A-R05';
  END IF;
END
$preflight$;

-- -----------------------------------------------------------------------------
-- 1. Private, time-bounded sandbox verification allowlist (max 4 hours, owner-only)
-- -----------------------------------------------------------------------------
CREATE TABLE buyu_rewards.sandbox_verification_campaigns (
  campaign_id uuid PRIMARY KEY REFERENCES buyu_rewards.reward_voucher_campaigns(id) ON DELETE RESTRICT,
  budget_ceiling_sen bigint NOT NULL CHECK (budget_ceiling_sen > 0)
);
ALTER TABLE buyu_rewards.sandbox_verification_campaigns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE buyu_rewards.sandbox_verification_campaigns FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE buyu_rewards.sandbox_verification_allowlist (
  member_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
  campaign_id uuid NOT NULL REFERENCES buyu_rewards.reward_voucher_campaigns(id) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '4 hours')
);

ALTER TABLE buyu_rewards.sandbox_verification_allowlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE buyu_rewards.sandbox_verification_allowlist
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION buyu_rewards.register_sandbox_campaign()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  campaign buyu_rewards.reward_voucher_campaigns;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM buyu_rewards.policy() WHERE NOT points_capture AND NOT coupon_issuance
    AND NOT discounted_checkout AND points_cutoff IS NULL) THEN
    RAISE EXCEPTION 'Sandbox allowlisting requires all global Rewards controls off before activation';
  END IF;
  SELECT * INTO STRICT campaign FROM buyu_rewards.reward_voucher_campaigns WHERE id = NEW.campaign_id FOR UPDATE;
  IF campaign.points_cost <> 0 OR campaign.status = 'ended' OR (
    NOT EXISTS (SELECT 1 FROM buyu_rewards.sandbox_verification_campaigns WHERE campaign_id = campaign.id)
    AND EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers WHERE campaign_id = campaign.id)
  ) THEN RAISE EXCEPTION 'Sandbox campaign must be dedicated, unended and zero-points'; END IF;
  INSERT INTO buyu_rewards.sandbox_verification_campaigns VALUES (campaign.id,campaign.budget_sen)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER rewards_register_sandbox_campaign BEFORE INSERT OR UPDATE OF campaign_id, member_id
ON buyu_rewards.sandbox_verification_allowlist FOR EACH ROW EXECUTE FUNCTION buyu_rewards.register_sandbox_campaign();

CREATE FUNCTION buyu_rewards.sandbox_campaign(p_campaign uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM buyu_rewards.sandbox_verification_campaigns WHERE campaign_id = p_campaign);
$$;

CREATE FUNCTION buyu_rewards.sandbox_verification_allowed(p_member uuid, p_campaign uuid)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
    FROM buyu_rewards.sandbox_verification_allowlist a
    JOIN buyu_rewards.sandbox_verification_campaigns s ON s.campaign_id = a.campaign_id
    JOIN buyu_rewards.reward_voucher_campaigns c ON c.id = s.campaign_id
    WHERE a.member_id = p_member
      AND a.campaign_id = p_campaign
      AND c.points_cost = 0 AND c.budget_sen <= s.budget_ceiling_sen AND c.status <> 'ended'
      AND clock_timestamp() < a.expires_at
  );
$$;

CREATE FUNCTION buyu_rewards.sandbox_verification_member_active(p_member uuid)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
    FROM buyu_rewards.sandbox_verification_allowlist a
    WHERE a.member_id = p_member
      AND clock_timestamp() < a.expires_at
  );
$$;

-- -----------------------------------------------------------------------------
-- 2. Scoped sandbox gate on guard_activation, issue_reward_coupon,
--    reserve_and_allocate_checkout_voucher, and get_checkout_reward_coupons.
--    Global controls remain FALSE for all ordinary members; zero financial bypass.
CREATE OR REPLACE FUNCTION public.get_my_rewards(p_catalog_offset integer DEFAULT 0, p_wallet_offset integer DEFAULT 0,
  p_history_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  caller_id uuid := auth.uid();
  subject uuid;
  config record;
  as_of timestamptz := statement_timestamp();
  page_size constant integer := 12;
BEGIN
  IF p_catalog_offset IS NULL OR p_wallet_offset IS NULL OR p_history_offset IS NULL
    OR least(p_catalog_offset,p_wallet_offset,p_history_offset) < 0
    OR greatest(p_catalog_offset,p_wallet_offset,p_history_offset) > 120000 THEN
    RAISE EXCEPTION 'Invalid Rewards page offset' USING ERRCODE = '22023';
  END IF;
  SELECT p.reward_subject_id INTO subject FROM public.profiles p JOIN auth.users u ON u.id = p.id
  WHERE p.id = caller_id AND p.status = 'active'
    AND isfinite(u.email_confirmed_at) AND u.email_confirmed_at <= as_of
    AND ((p.university_role = 'student' AND u.email ~* '^[^@]+@iluv\.ums\.edu\.my$')
      OR (p.university_role = 'staff' AND u.email ~* '^[^@]+@ums\.edu\.my$'));
  IF NOT FOUND THEN RAISE EXCEPTION 'Ineligible Rewards member' USING ERRCODE = '42501'; END IF;
  SELECT * INTO STRICT config FROM buyu_rewards.policy();

  RETURN jsonb_build_object(
    'balance', buyu_rewards.point_balance(subject),
    'points_capture', config.points_capture, 'coupon_issuance', config.coupon_issuance OR buyu_rewards.sandbox_verification_member_active(caller_id),
    'discounted_checkout', config.discounted_checkout,
    'campaigns', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.points_cost, c.ends_at, c.id) FROM (
      SELECT c.id, c.name, c.description, c.discount_sen, c.minimum_spend_sen, c.points_cost, c.validity_days,
        c.ends_at, c.eligible_listing_types,
        CASE WHEN (SELECT count(*) FROM buyu_rewards.reward_user_vouchers v
          WHERE v.campaign_id = c.id AND v.subject_id = subject) >= c.per_account_limit THEN 'account_limit'
          WHEN usage.issued >= c.issuance_limit
            OR c.budget_sen - usage.outstanding_sen - usage.gross_consumed_sen < c.discount_sen THEN 'unavailable'
          ELSE 'open' END AS availability
      FROM buyu_rewards.reward_voucher_campaigns c
      CROSS JOIN LATERAL buyu_rewards.campaign_usage(c.id) usage
      WHERE c.status IN ('active','scheduled') AND c.starts_at <= as_of AND c.ends_at > as_of
        AND (NOT buyu_rewards.sandbox_campaign(c.id) OR buyu_rewards.sandbox_verification_allowed(caller_id,c.id))
      ORDER BY c.points_cost, c.ends_at, c.id LIMIT page_size + 1 OFFSET p_catalog_offset
    ) c), '[]'::jsonb),
    'wallet', coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.issued_at DESC, v.id DESC) FROM (
      SELECT v.id, v.status, v.discount_sen, v.minimum_spend_sen, v.points_cost, v.eligible_listing_types,
        v.issued_at, v.expires_at, v.used_at,
        v.status = 'available' AND v.expires_at <= as_of AS awaiting_expiry
      FROM buyu_rewards.reward_user_vouchers v WHERE v.subject_id = subject AND v.owner_id = caller_id
      ORDER BY v.issued_at DESC, v.id DESC LIMIT page_size + 1 OFFSET p_wallet_offset
    ) v), '[]'::jsonb),
    'history', coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.created_at DESC, h.id DESC) FROM (
      SELECT l.id, l.event_type, l.points_delta, l.created_at, l.source_type
      FROM buyu_rewards.reward_point_ledger l WHERE l.subject_id = subject AND l.member_id = caller_id
      ORDER BY l.created_at DESC, l.id DESC LIMIT page_size + 1 OFFSET p_history_offset
    ) h), '[]'::jsonb));
END;
$$;

-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION buyu_rewards.guard_activation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  config record;
BEGIN
  IF (TG_TABLE_NAME = 'reward_user_vouchers' AND TG_OP = 'UPDATE') THEN
    IF OLD.status <> 'available' OR NEW.status <> 'reserved' THEN
      RETURN NEW;
    END IF;
  ELSIF TG_TABLE_NAME = 'reward_point_ledger' THEN
    IF NEW.event_type = 'reversal' THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT * INTO STRICT config FROM buyu_rewards.policy();
  IF TG_TABLE_NAME = 'reward_point_ledger' THEN
    IF NEW.event_type = 'voucher_redeemed' THEN
      IF config.coupon_issuance IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Rewards coupon issuance is disabled' USING ERRCODE = '55000';
      END IF;
    ELSIF NEW.event_type IN ('verification', 'buyer_earned', 'seller_earned') THEN
      IF config.points_capture IS DISTINCT FROM true OR config.points_cutoff IS NULL
        OR (NEW.event_type <> 'verification' AND NEW.qualified_at < config.points_cutoff) THEN
        RAISE EXCEPTION 'Rewards points capture is disabled or outside activation' USING ERRCODE = '55000';
      END IF;
    ELSIF NEW.event_type = 'admin_adjustment' AND config.points_cutoff IS NULL THEN
      RAISE EXCEPTION 'Rewards has never been activated' USING ERRCODE = '55000';
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    IF (config.coupon_issuance IS DISTINCT FROM true OR buyu_rewards.sandbox_campaign(NEW.campaign_id))
      AND NOT (NEW.points_cost = 0 AND buyu_rewards.sandbox_verification_allowed(NEW.owner_id, NEW.campaign_id)) THEN
      RAISE EXCEPTION 'Rewards coupon issuance is disabled' USING ERRCODE = '55000';
    END IF;
  ELSIF OLD.status = 'available' AND NEW.status = 'reserved'
    AND (config.discounted_checkout IS DISTINCT FROM true OR buyu_rewards.sandbox_campaign(NEW.campaign_id))
    AND NOT buyu_rewards.sandbox_verification_allowed(NEW.owner_id, NEW.campaign_id) THEN
    RAISE EXCEPTION 'Discounted checkout is disabled' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_reward_coupon(p_campaign uuid, p_request_key uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  member_id uuid := auth.uid();
  subject uuid;
  campaign buyu_rewards.reward_voucher_campaigns;
  prior buyu_rewards.reward_user_vouchers;
  usage record;
  config record;
  voucher_id uuid := gen_random_uuid();
  redemption_id uuid;
  issued_at timestamptz;
BEGIN
  IF p_campaign IS NULL OR p_request_key IS NULL THEN
    RAISE EXCEPTION 'Coupon campaign and request key are required' USING ERRCODE = '22023';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Coupon issuance requires READ COMMITTED' USING ERRCODE = '25001';
  END IF;
  SELECT p.reward_subject_id INTO subject FROM public.profiles p WHERE p.id = member_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ineligible Rewards member' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(subject::text, 24402));
  PERFORM 1 FROM public.profiles p JOIN auth.users u ON u.id = p.id
  WHERE p.id = member_id AND p.reward_subject_id = subject AND p.status = 'active'
    AND isfinite(u.email_confirmed_at) AND u.email_confirmed_at <= clock_timestamp()
    AND ((p.university_role = 'student' AND u.email ~* '^[^@]+@iluv\.ums\.edu\.my$')
      OR (p.university_role = 'staff' AND u.email ~* '^[^@]+@ums\.edu\.my$'))
  FOR SHARE OF p, u NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ineligible Rewards member' USING ERRCODE = '42501'; END IF;

  SELECT * INTO prior FROM buyu_rewards.reward_user_vouchers v
  WHERE v.subject_id = subject AND v.issuance_request_key = p_request_key;
  IF FOUND THEN
    IF prior.campaign_id <> p_campaign THEN
      RAISE EXCEPTION 'Coupon request key belongs to another campaign' USING ERRCODE = '22023';
    END IF;
    RETURN prior.id;
  END IF;

  SELECT * INTO STRICT config FROM buyu_rewards.policy();
  IF (NOT config.coupon_issuance OR buyu_rewards.sandbox_campaign(p_campaign))
    AND NOT buyu_rewards.sandbox_verification_allowed(member_id, p_campaign) THEN
    RAISE EXCEPTION 'Rewards coupon issuance is disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO campaign FROM buyu_rewards.reward_voucher_campaigns c WHERE c.id = p_campaign FOR UPDATE;
  issued_at := clock_timestamp();
  IF NOT FOUND OR campaign.status NOT IN ('active','scheduled')
    OR issued_at < campaign.starts_at OR issued_at >= campaign.ends_at THEN
    RAISE EXCEPTION 'Coupon campaign is unavailable' USING ERRCODE = '55000';
  END IF;
  IF buyu_rewards.sandbox_campaign(p_campaign)
    AND NOT buyu_rewards.sandbox_verification_allowed(member_id, p_campaign) THEN
    RAISE EXCEPTION 'Rewards coupon issuance is disabled' USING ERRCODE = '55000';
  END IF;
  IF NOT config.coupon_issuance AND campaign.points_cost <> 0 THEN
    RAISE EXCEPTION 'Sandbox verification campaign must be zero-points while issuance is disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO STRICT usage FROM buyu_rewards.campaign_usage(p_campaign);
  IF usage.issued >= campaign.issuance_limit
    OR (SELECT count(*) FROM buyu_rewards.reward_user_vouchers v
      WHERE v.campaign_id = p_campaign AND v.subject_id = subject) >= campaign.per_account_limit THEN
    RAISE EXCEPTION 'Coupon issuance limit reached' USING ERRCODE = '55000';
  END IF;
  IF campaign.budget_sen - usage.outstanding_sen - usage.gross_consumed_sen < campaign.discount_sen THEN
    RAISE EXCEPTION 'Coupon campaign budget exhausted' USING ERRCODE = '55000';
  END IF;
  IF campaign.points_cost > 0 THEN
    IF buyu_rewards.point_balance(subject) < campaign.points_cost THEN
      RAISE EXCEPTION 'Insufficient BU Points' USING ERRCODE = '55000';
    END IF;
    INSERT INTO buyu_rewards.reward_point_ledger
      (member_id, subject_id, event_type, points_delta, source_type, source_id, idempotency_key, rule_version, qualified_at)
    VALUES (member_id, subject, 'voucher_redeemed', -campaign.points_cost, 'voucher', voucher_id,
      'coupon:issue:' || voucher_id, config.rule_version, issued_at)
    RETURNING id INTO redemption_id;
  END IF;
  INSERT INTO buyu_rewards.reward_user_vouchers
    (id, owner_id, subject_id, campaign_id, redemption_ledger_id, issuance_request_key,
      discount_sen, minimum_spend_sen, points_cost, eligible_listing_types, committed_subsidy_sen, issued_at, expires_at)
  VALUES (voucher_id, member_id, subject, p_campaign, redemption_id, p_request_key,
    campaign.discount_sen, campaign.minimum_spend_sen, campaign.points_cost, campaign.eligible_listing_types,
    campaign.discount_sen, issued_at, least(campaign.ends_at, issued_at + campaign.validity_days * interval '24 hours'));
  RETURN voucher_id;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_reward_coupon(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.issue_reward_coupon(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION buyu_rewards.reserve_and_allocate_checkout_voucher(
  p_checkout_session_id uuid,
  p_buyer_id uuid,
  p_voucher_id uuid
)
RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_config record;
  v_subject uuid;
  v_voucher buyu_rewards.reward_user_vouchers;
  v_now timestamptz;
  v_eligible_total bigint := 0;
  v_order_discount_sum integer := 0;
  v_order_rec record;
  v_item_discount_sum integer := 0;
BEGIN
  SELECT * INTO STRICT v_config FROM buyu_rewards.policy();
  IF v_config.discounted_checkout IS DISTINCT FROM true
     AND NOT buyu_rewards.sandbox_verification_member_active(p_buyer_id) THEN
    RAISE EXCEPTION 'DISCOUNTED_CHECKOUT_DISABLED' USING ERRCODE = '55000';
  END IF;

  SELECT p.reward_subject_id INTO v_subject
  FROM public.profiles p
  WHERE p.id = p_buyer_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'REWARDS_MEMBER_INELIGIBLE' USING ERRCODE = '42501';
  END IF;

  -- Global lock order: subject advisory lock (24402) -> profiles/users FOR SHARE -> voucher FOR UPDATE
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_subject::text, 24402));

  PERFORM 1
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE p.id = p_buyer_id
    AND p.reward_subject_id = v_subject
    AND p.status = 'active'
    AND isfinite(u.email_confirmed_at) AND u.email_confirmed_at <= clock_timestamp()
    AND ((p.university_role = 'student' AND u.email ~* '^[^@]+@iluv\.ums\.edu\.my$')
      OR (p.university_role = 'staff' AND u.email ~* '^[^@]+@ums\.edu\.my$'))
  FOR SHARE OF p, u NOWAIT;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'REWARDS_MEMBER_INELIGIBLE' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_voucher
  FROM buyu_rewards.reward_user_vouchers v
  WHERE v.id = p_voucher_id
    AND v.owner_id = p_buyer_id
    AND v.subject_id = v_subject
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'COUPON_NOT_FOUND' USING ERRCODE = '22023';
  END IF;

  -- Enforce exact campaign match when operating under isolated sandbox allowlist
  IF (v_config.discounted_checkout IS DISTINCT FROM true OR buyu_rewards.sandbox_campaign(v_voucher.campaign_id))
     AND NOT buyu_rewards.sandbox_verification_allowed(p_buyer_id, v_voucher.campaign_id) THEN
    RAISE EXCEPTION 'DISCOUNTED_CHECKOUT_DISABLED' USING ERRCODE = '55000';
  END IF;

  v_now := clock_timestamp();

  IF v_voucher.status <> 'available' THEN
    RAISE EXCEPTION 'COUPON_NOT_AVAILABLE' USING ERRCODE = '55000';
  END IF;

  IF v_voucher.expires_at <= v_now THEN
    RAISE EXCEPTION 'COUPON_EXPIRED' USING ERRCODE = '55000';
  END IF;

  SELECT coalesce(sum(oi.unit_sen::bigint * oi.quantity), 0)
  INTO v_eligible_total
  FROM public.orders o
  JOIN public.order_items oi ON oi.order_id = o.id
  LEFT JOIN public.listings l ON l.id = oi.listing_id
  WHERE o.checkout_session_id = p_checkout_session_id
    AND coalesce(oi.listing_kind, l.kind) = ANY(v_voucher.eligible_listing_types);

  IF v_eligible_total <= 0 THEN
    RAISE EXCEPTION 'COUPON_NO_ELIGIBLE_ITEMS' USING ERRCODE = '22023';
  END IF;

  IF v_eligible_total < v_voucher.minimum_spend_sen THEN
    RAISE EXCEPTION 'COUPON_MIN_SPEND_NOT_MET' USING ERRCODE = '22023';
  END IF;

  IF v_voucher.discount_sen > v_eligible_total THEN
    RAISE EXCEPTION 'COUPON_EXCEEDS_ELIGIBLE_SUBTOTAL' USING ERRCODE = '22023';
  END IF;

  WITH order_elig AS (
    SELECT o.id AS order_id,
      coalesce(sum(oi.unit_sen::bigint * oi.quantity)
        FILTER (WHERE coalesce(oi.listing_kind, l.kind) = ANY(v_voucher.eligible_listing_types)), 0)::bigint AS elig_sen
    FROM public.orders o
    JOIN public.order_items oi ON oi.order_id = o.id
    LEFT JOIN public.listings l ON l.id = oi.listing_id
    WHERE o.checkout_session_id = p_checkout_session_id
    GROUP BY o.id
  ), weighted AS (
    SELECT order_id, elig_sen,
      ((v_voucher.discount_sen::bigint * elig_sen) / v_eligible_total)::integer AS base_sen,
      ((v_voucher.discount_sen::bigint * elig_sen) % v_eligible_total) AS rem
    FROM order_elig
    WHERE elig_sen > 0
  ), ranked AS (
    SELECT order_id, elig_sen, base_sen,
      row_number() OVER (ORDER BY rem DESC, order_id ASC) AS rn,
      v_voucher.discount_sen - sum(base_sen) OVER () AS leftover
    FROM weighted
  ), alloc AS (
    SELECT order_id,
      (base_sen + CASE WHEN rn <= leftover THEN 1 ELSE 0 END)::integer AS alloc_sen
    FROM ranked
  )
  UPDATE public.orders o
  SET discount_sen = coalesce(a.alloc_sen, 0)
  FROM alloc a
  WHERE o.id = a.order_id;

  SELECT coalesce(sum(o.discount_sen), 0)::integer INTO v_order_discount_sum
  FROM public.orders o
  WHERE o.checkout_session_id = p_checkout_session_id;

  IF v_order_discount_sum <> v_voucher.discount_sen THEN
    RAISE EXCEPTION 'COUPON_ORDER_ALLOCATION_MISMATCH' USING ERRCODE = '23514';
  END IF;

  FOR v_order_rec IN
    SELECT o.id AS order_id, o.discount_sen
    FROM public.orders o
    WHERE o.checkout_session_id = p_checkout_session_id
      AND o.discount_sen > 0
    ORDER BY o.id
  LOOP
    WITH item_elig AS (
      SELECT oi.id AS item_id,
        (oi.unit_sen::bigint * oi.quantity) AS line_sen
      FROM public.order_items oi
      LEFT JOIN public.listings l ON l.id = oi.listing_id
      WHERE oi.order_id = v_order_rec.order_id
        AND coalesce(oi.listing_kind, l.kind) = ANY(v_voucher.eligible_listing_types)
    ), totals AS (
      SELECT sum(line_sen) AS elig_total FROM item_elig
    ), weighted AS (
      SELECT ie.item_id, ie.line_sen,
        ((v_order_rec.discount_sen::bigint * ie.line_sen) / t.elig_total)::integer AS base_sen,
        ((v_order_rec.discount_sen::bigint * ie.line_sen) % t.elig_total) AS rem
      FROM item_elig ie CROSS JOIN totals t
    ), ranked AS (
      SELECT item_id, base_sen,
        row_number() OVER (ORDER BY rem DESC, item_id ASC) AS rn,
        v_order_rec.discount_sen - sum(base_sen) OVER () AS leftover
      FROM weighted
    ), alloc AS (
      SELECT item_id,
        (base_sen + CASE WHEN rn <= leftover THEN 1 ELSE 0 END)::integer AS alloc_sen
      FROM ranked
    )
    UPDATE public.order_items oi
    SET discount_sen = a.alloc_sen
    FROM alloc a
    WHERE oi.id = a.item_id;

    SELECT coalesce(sum(oi.discount_sen), 0)::integer INTO v_item_discount_sum
    FROM public.order_items oi
    WHERE oi.order_id = v_order_rec.order_id;

    IF v_item_discount_sum <> v_order_rec.discount_sen THEN
      RAISE EXCEPTION 'COUPON_ITEM_ALLOCATION_MISMATCH' USING ERRCODE = '23514';
    END IF;
  END LOOP;

  UPDATE public.checkout_sessions cs
  SET discount_sen = v_voucher.discount_sen,
      total_paid_sen = cs.combined_subtotal_sen - v_voucher.discount_sen + cs.fpx_fee_sen,
      updated_at = v_now
  WHERE cs.id = p_checkout_session_id;

  UPDATE buyu_rewards.reward_user_vouchers
  SET status = 'reserved',
      reserved_checkout_id = p_checkout_session_id,
      reserved_at = v_now
  WHERE id = v_voucher.id;

  RETURN v_voucher.discount_sen;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_checkout_reward_coupons(
  p_cart_item_ids uuid[] DEFAULT NULL,
  p_offer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_subject uuid;
  v_config record;
  v_sandbox_member boolean := false;
  v_now timestamptz := statement_timestamp();
  v_pre_loved_sen bigint := 0;
  v_business_sen bigint := 0;
  v_service_sen bigint := 0;
BEGIN
  SELECT * INTO STRICT v_config FROM buyu_rewards.policy();

  SELECT p.reward_subject_id INTO v_subject
  FROM public.profiles p JOIN auth.users u ON u.id = p.id
  WHERE p.id = v_uid AND p.status = 'active'
    AND isfinite(u.email_confirmed_at) AND u.email_confirmed_at <= v_now
    AND ((p.university_role = 'student' AND u.email ~* '^[^@]+@iluv\.ums\.edu\.my$')
      OR (p.university_role = 'staff' AND u.email ~* '^[^@]+@ums\.edu\.my$'));
  IF NOT FOUND THEN
    RETURN jsonb_build_object('discounted_checkout', false, 'eligible_member', false, 'coupons', '[]'::jsonb);
  END IF;

  v_sandbox_member := buyu_rewards.sandbox_verification_member_active(v_uid);

  IF p_offer_id IS NOT NULL THEN
    SELECT
      coalesce(sum(o.offer_price_sen) FILTER (WHERE l.kind = 'pre_loved'), 0),
      coalesce(sum(o.offer_price_sen) FILTER (WHERE l.kind = 'business'), 0),
      0::bigint
    INTO v_pre_loved_sen, v_business_sen, v_service_sen
    FROM public.offers o
    JOIN public.listings l ON l.id = o.listing_id
    WHERE o.id = p_offer_id AND o.buyer_id = v_uid;
  ELSE
    SELECT
      coalesce(sum(
        CASE WHEN l.kind <> 'service' AND coalesce(l.has_variants, false) THEN lv.price_sen * ci.quantity
             ELSE l.price_sen * ci.quantity END
      ) FILTER (WHERE l.kind = 'pre_loved'), 0),
      coalesce(sum(
        CASE WHEN l.kind <> 'service' AND coalesce(l.has_variants, false) THEN lv.price_sen * ci.quantity
             ELSE l.price_sen * ci.quantity END
      ) FILTER (WHERE l.kind = 'business'), 0),
      coalesce(sum(l.price_sen * ci.quantity) FILTER (WHERE l.kind = 'service'), 0)
    INTO v_pre_loved_sen, v_business_sen, v_service_sen
    FROM public.cart_items ci
    JOIN public.listings l ON l.id = ci.listing_id
    LEFT JOIN public.listing_variants lv ON lv.id = ci.variant_id
    WHERE ci.user_id = v_uid
      AND (p_cart_item_ids IS NULL OR ci.id = ANY(p_cart_item_ids));
  END IF;

  RETURN jsonb_build_object(
    'discounted_checkout', (v_config.discounted_checkout IS TRUE OR v_sandbox_member),
    'eligible_member', true,
    'coupons', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', v.id,
        'campaign_name', c.name,
        'discount_sen', v.discount_sen,
        'minimum_spend_sen', v.minimum_spend_sen,
        'eligible_listing_types', v.eligible_listing_types,
        'expires_at', v.expires_at,
        'eligible_subtotal_sen', v.elig_sen,
        'eligible', (v.checkout_allowed AND v.elig_sen >= v.minimum_spend_sen AND v.discount_sen <= v.elig_sen),
        'ineligibility_reason', CASE
          WHEN NOT v.checkout_allowed THEN 'Discounted checkout is currently unavailable.'
          WHEN v.elig_sen <= 0 THEN 'No eligible listing types in this checkout.'
          WHEN v.elig_sen < v.minimum_spend_sen THEN
            'Requires RM ' || to_char(v.minimum_spend_sen / 100.0, 'FM999999990.00') || ' eligible spend (currently RM ' || to_char(v.elig_sen / 100.0, 'FM999999990.00') || ').'
          WHEN v.discount_sen > v.elig_sen THEN 'Coupon discount exceeds eligible merchandise subtotal.'
          ELSE NULL
        END
      ) ORDER BY
        (v.checkout_allowed AND v.elig_sen >= v.minimum_spend_sen AND v.discount_sen <= v.elig_sen) DESC,
        v.discount_sen DESC, v.expires_at ASC, v.id ASC)
      FROM (
        SELECT rv.*,
          ((v_config.discounted_checkout IS TRUE AND NOT buyu_rewards.sandbox_campaign(rv.campaign_id))
            OR buyu_rewards.sandbox_verification_allowed(v_uid, rv.campaign_id)) AS checkout_allowed,
          (CASE WHEN 'pre_loved' = ANY(rv.eligible_listing_types) THEN v_pre_loved_sen ELSE 0 END
           + CASE WHEN 'business' = ANY(rv.eligible_listing_types) THEN v_business_sen ELSE 0 END
           + CASE WHEN 'service' = ANY(rv.eligible_listing_types) THEN v_service_sen ELSE 0 END) AS elig_sen
        FROM buyu_rewards.reward_user_vouchers rv
        WHERE rv.subject_id = v_subject
          AND rv.owner_id = v_uid
          AND rv.status = 'available'
          AND rv.expires_at > v_now
          AND (NOT buyu_rewards.sandbox_campaign(rv.campaign_id)
            OR buyu_rewards.sandbox_verification_allowed(v_uid, rv.campaign_id))
      ) v
      JOIN buyu_rewards.reward_voucher_campaigns c ON c.id = v.campaign_id
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_checkout_reward_coupons(uuid[], uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_checkout_reward_coupons(uuid[], uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. Automated Worker Checkpoints, Bounded Worker RPCs & Operational Monitoring
-- -----------------------------------------------------------------------------
CREATE TABLE buyu_rewards.worker_checkpoints (
  worker_name text PRIMARY KEY CHECK (worker_name IN ('points_reconciliation', 'coupon_expiry', 'reservation_reconciliation')),
  cursor_id uuid,
  last_run_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  last_outcome text NOT NULL,
  processed_count integer NOT NULL DEFAULT 0 CHECK (processed_count >= 0),
  error_count integer NOT NULL DEFAULT 0 CHECK (error_count >= 0),
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE buyu_rewards.worker_checkpoints ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE buyu_rewards.worker_checkpoints
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.run_rewards_points_worker_batch(p_limit integer DEFAULT 10)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_cursor uuid;
  v_next_cursor uuid := NULL;
  v_now timestamptz := clock_timestamp();
  v_policy record;
  v_row record;
  v_processed integer := 0;
  v_reconciled integer := 0;
  v_busy integer := 0;
  v_errors integer := 0;
  v_wrapped boolean := false;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'Points worker batch size must be between 1 and 20' USING ERRCODE = '22023';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Points worker requires READ COMMITTED' USING ERRCODE = '25001';
  END IF;

  SELECT * INTO STRICT v_policy FROM buyu_rewards.policy();
  IF v_policy.points_capture IS DISTINCT FROM true OR v_policy.points_cutoff IS NULL THEN
    RETURN jsonb_build_object('status', 'disabled', 'processed', 0, 'reconciled', 0, 'busy', 0, 'errors', 0, 'wrapped', false);
  END IF;

  -- Non-blocking worker lock prevents overlapping cursor sweeps
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('buyu_rewards:points_worker', 24403)) THEN
    RETURN jsonb_build_object('status', 'busy', 'processed', 0, 'reconciled', 0, 'busy', 1, 'errors', 0, 'wrapped', false);
  END IF;

  SELECT wc.cursor_id INTO v_cursor
  FROM buyu_rewards.worker_checkpoints wc
  WHERE wc.worker_name = 'points_reconciliation';

  FOR v_row IN
    SELECT * FROM buyu_rewards.reconcile_points_page(v_cursor, p_limit)
  LOOP
    v_processed := v_processed + 1;
    v_next_cursor := v_row.member_id;
    IF v_row.outcome = 'reconciled' THEN v_reconciled := v_reconciled + 1;
    ELSIF v_row.outcome = 'busy' THEN v_busy := v_busy + 1;
    ELSIF v_row.outcome = 'error' THEN v_errors := v_errors + 1;
    END IF;
  END LOOP;

  IF v_processed < p_limit THEN
    v_next_cursor := NULL;
    v_wrapped := true;
  END IF;

  INSERT INTO buyu_rewards.worker_checkpoints (worker_name, cursor_id, last_run_at, last_outcome, processed_count, error_count, details)
  VALUES (
    'points_reconciliation', v_next_cursor, v_now,
    CASE WHEN v_errors > 0 THEN 'completed_with_errors' ELSE 'ok' END,
    v_processed, v_errors,
    jsonb_build_object('reconciled', v_reconciled, 'busy', v_busy, 'wrapped', v_wrapped)
  )
  ON CONFLICT (worker_name) DO UPDATE SET
    cursor_id = EXCLUDED.cursor_id,
    last_run_at = EXCLUDED.last_run_at,
    last_outcome = EXCLUDED.last_outcome,
    processed_count = EXCLUDED.processed_count,
    error_count = EXCLUDED.error_count,
    details = EXCLUDED.details;

  RETURN jsonb_build_object(
    'status', CASE WHEN v_errors > 0 THEN 'completed_with_errors' ELSE 'ok' END,
    'processed', v_processed,
    'reconciled', v_reconciled,
    'busy', v_busy,
    'errors', v_errors,
    'wrapped', v_wrapped,
    'cursor_id', v_next_cursor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.run_rewards_points_worker_batch(integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.run_rewards_points_worker_batch(integer) TO service_role;

CREATE FUNCTION public.run_rewards_coupon_expiry_batch(p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_expired integer := 0;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Coupon expiry batch size must be between 1 and 100' USING ERRCODE = '22023';
  END IF;
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('buyu_rewards:expiry_worker', 24403)) THEN
    RETURN jsonb_build_object('status', 'busy', 'expired_count', 0, 'ran_at', v_now);
  END IF;

  -- Continues even when coupon_issuance is paused; never touches reserved vouchers.
  v_expired := buyu_rewards.expire_coupons(p_limit);

  INSERT INTO buyu_rewards.worker_checkpoints (worker_name, cursor_id, last_run_at, last_outcome, processed_count, error_count, details)
  VALUES ('coupon_expiry', NULL, v_now, 'ok', v_expired, 0, jsonb_build_object('expired_count', v_expired))
  ON CONFLICT (worker_name) DO UPDATE SET
    last_run_at = EXCLUDED.last_run_at,
    last_outcome = EXCLUDED.last_outcome,
    processed_count = EXCLUDED.processed_count,
    error_count = EXCLUDED.error_count,
    details = EXCLUDED.details;

  RETURN jsonb_build_object('status', 'ok', 'expired_count', v_expired, 'ran_at', v_now);
END;
$$;

REVOKE ALL ON FUNCTION public.run_rewards_coupon_expiry_batch(integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.run_rewards_coupon_expiry_batch(integer) TO service_role;

CREATE FUNCTION public.get_rewards_unresolved_reservations_batch(
  p_min_age_minutes integer DEFAULT 15,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  voucher_id uuid,
  checkout_session_id uuid,
  checkout_code text,
  checkout_status text,
  payment_status text,
  bill_code text,
  bill_creation_state text,
  payment_deadline timestamptz,
  reserved_at timestamptz,
  transaction_ref text,
  total_paid_sen integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  cursor_id_before uuid;
BEGIN
  IF p_min_age_minutes IS NULL OR p_min_age_minutes NOT BETWEEN 0 AND 10080
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Invalid unresolved reservation batch parameters' USING ERRCODE = '22023';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('buyu_rewards:reservation_worker', 24403)) THEN RETURN; END IF;
  SELECT wc.cursor_id INTO cursor_id_before FROM buyu_rewards.worker_checkpoints wc
  WHERE wc.worker_name = 'reservation_reconciliation';

  RETURN QUERY WITH candidates AS MATERIALIZED (
  SELECT
    v.id AS voucher_id,
    cs.id AS checkout_session_id,
    cs.checkout_code,
    cs.status AS checkout_status,
    cs.payment_status,
    cs.bill_code,
    cs.bill_creation_state,
    cs.payment_deadline,
    v.reserved_at,
    cs.transaction_ref,
    cs.total_paid_sen
  FROM buyu_rewards.reward_user_vouchers v
  JOIN public.checkout_sessions cs ON cs.id = v.reserved_checkout_id
  WHERE v.status = 'reserved'
    AND cs.status IN ('cancelled', 'expired')
    AND cs.payment_status NOT IN ('paid', 'late_payment_review', 'late_payment_refunded')
    AND cs.paid_at IS NULL
    AND v.reserved_at <= statement_timestamp() - make_interval(mins => p_min_age_minutes)
    AND (cursor_id_before IS NULL OR v.id > cursor_id_before)
  ORDER BY v.id
  LIMIT p_limit
  ), advance AS (
    INSERT INTO buyu_rewards.worker_checkpoints (worker_name,cursor_id,last_run_at,last_outcome,processed_count)
    SELECT 'reservation_reconciliation', CASE WHEN count(*) = p_limit
      THEN (array_agg(c.voucher_id ORDER BY c.voucher_id DESC))[1] END, statement_timestamp(),'selected',count(*)::integer
    FROM candidates c
    ON CONFLICT (worker_name) DO UPDATE SET cursor_id = EXCLUDED.cursor_id,last_run_at = EXCLUDED.last_run_at,
      last_outcome = EXCLUDED.last_outcome,processed_count = EXCLUDED.processed_count
  )
  SELECT c.* FROM candidates c ORDER BY c.voucher_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_rewards_unresolved_reservations_batch(integer, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_rewards_unresolved_reservations_batch(integer, integer) TO service_role;

CREATE FUNCTION public.get_rewards_ops_health()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  RETURN jsonb_build_object(
    'checked_at', v_now,
    'policy', (SELECT to_jsonb(p) FROM buyu_rewards.policy() p),
    'active_sandbox_allowlist', (
      SELECT count(*)::integer FROM buyu_rewards.sandbox_verification_allowlist a WHERE v_now < a.expires_at
    ),
    'stale_reservations_over_24h', (
      SELECT count(*)::integer
      FROM buyu_rewards.reward_user_vouchers v
      WHERE v.status = 'reserved' AND v.reserved_at <= v_now - interval '24 hours'
    ),
    'unresolved_late_payment_reviews', (
      SELECT count(*)::integer
      FROM public.checkout_sessions cs
      WHERE cs.payment_status = 'late_payment_review'
    ),
    'checkpoints', coalesce((
      SELECT jsonb_object_agg(wc.worker_name, jsonb_build_object(
        'cursor_id', wc.cursor_id,
        'last_run_at', wc.last_run_at,
        'last_outcome', wc.last_outcome,
        'processed_count', wc.processed_count,
        'error_count', wc.error_count,
        'details', wc.details
      ))
      FROM buyu_rewards.worker_checkpoints wc
    ), '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_rewards_ops_health() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_rewards_ops_health() TO service_role;

-- Admin-only read RPC for unresolved late-payment review checkouts holding a reserved coupon
CREATE FUNCTION public.admin_get_late_payment_reviews()
RETURNS TABLE (
  checkout_session_id uuid,
  checkout_code text,
  buyer_id uuid,
  checkout_status text,
  payment_status text,
  bill_code text,
  transaction_ref text,
  total_paid_sen integer,
  discount_sen integer,
  voucher_id uuid,
  verified_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  PERFORM buyu_rewards.require_campaign_admin();
  RETURN QUERY
  SELECT
    cs.id AS checkout_session_id,
    cs.checkout_code,
    cs.buyer_id,
    cs.status AS checkout_status,
    cs.payment_status,
    cs.bill_code,
    cs.transaction_ref,
    cs.total_paid_sen,
    cs.discount_sen,
    v.id AS voucher_id,
    cs.verified_at
  FROM public.checkout_sessions cs
  JOIN buyu_rewards.reward_user_vouchers v
    ON v.reserved_checkout_id = cs.id AND v.status = 'reserved'
  WHERE cs.payment_status = 'late_payment_review'
  ORDER BY cs.verified_at ASC NULLS LAST, cs.id ASC
  LIMIT 50;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_late_payment_reviews() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_get_late_payment_reviews() TO authenticated;

CREATE TABLE buyu_rewards.sandbox_verification_evidence (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  standard_checkout_id uuid NOT NULL REFERENCES public.checkout_sessions(id) ON DELETE RESTRICT,
  minimum_checkout_id uuid NOT NULL REFERENCES public.checkout_sessions(id) ON DELETE RESTRICT,
  final_nonpayment_id uuid NOT NULL REFERENCES buyu_rewards.reward_coupon_nonpayment_evidence(id) ON DELETE RESTRICT,
  late_payment_checkout_id uuid NOT NULL REFERENCES buyu_rewards.reward_late_payment_resolutions(checkout_session_id) ON DELETE RESTRICT,
  review_reference text NOT NULL CHECK (length(btrim(review_reference)) BETWEEN 1 AND 500),
  verified_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE buyu_rewards.sandbox_verification_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE buyu_rewards.sandbox_verification_evidence FROM PUBLIC, anon, authenticated, service_role;

-- Owner attests completion of the live checklist and supplies durable database evidence.
CREATE FUNCTION buyu_rewards.record_sandbox_verification(
  p_standard uuid, p_minimum uuid, p_nonpayment uuid, p_late_payment uuid, p_review_reference text
) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF p_standard = p_minimum OR (SELECT count(*) FROM public.checkout_sessions cs
    JOIN buyu_rewards.reward_user_vouchers v ON v.used_checkout_id = cs.id AND v.status = 'used'
    JOIN buyu_rewards.sandbox_verification_campaigns sc ON sc.campaign_id = v.campaign_id
    JOIN public.payment_transaction_registry tx ON tx.transaction_ref = cs.transaction_ref
      AND tx.owner_kind = 'checkout_session' AND tx.owner_id = cs.id
    WHERE cs.payment_status = 'paid' AND cs.paid_at IS NOT NULL AND cs.verified_at IS NOT NULL
      AND ((cs.id = p_standard AND cs.combined_subtotal_sen = 2000 AND cs.discount_sen = 300 AND cs.total_paid_sen = 1800)
        OR (cs.id = p_minimum AND cs.discount_sen = cs.combined_subtotal_sen AND cs.total_paid_sen = 100))) <> 2
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_coupon_nonpayment_evidence e
      JOIN buyu_rewards.reward_user_vouchers v ON v.id = e.voucher_id
      JOIN buyu_rewards.sandbox_verification_campaigns sc ON sc.campaign_id = v.campaign_id
      WHERE e.id = p_nonpayment AND e.evidence_type = 'provider_bill_final_nonpayment'
        AND e.bill_code IS NOT NULL AND e.provider_checked_at IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_late_payment_resolutions r
      JOIN buyu_rewards.reward_coupon_nonpayment_evidence e ON e.checkout_session_id = r.checkout_session_id
        AND e.evidence_type = 'late_payment_refund_resolved'
      JOIN buyu_rewards.reward_user_vouchers v ON v.id = e.voucher_id
      JOIN buyu_rewards.sandbox_verification_campaigns sc ON sc.campaign_id = v.campaign_id
      WHERE r.checkout_session_id = p_late_payment AND r.resolution_type = 'refunded_late_payment'
        AND r.coupon_resolved_at IS NOT NULL AND r.audit_log_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Live sandbox checklist lacks durable financial evidence' USING ERRCODE = '55000';
  END IF;
  INSERT INTO buyu_rewards.sandbox_verification_evidence
    (standard_checkout_id,minimum_checkout_id,final_nonpayment_id,late_payment_checkout_id,review_reference)
  VALUES (p_standard,p_minimum,p_nonpayment,p_late_payment,btrim(p_review_reference));
END;
$$;

REVOKE ALL ON FUNCTION
  buyu_rewards.record_sandbox_verification(uuid,uuid,uuid,uuid,text),
  buyu_rewards.register_sandbox_campaign(),
  buyu_rewards.sandbox_campaign(uuid),
  buyu_rewards.sandbox_verification_allowed(uuid, uuid),
  buyu_rewards.sandbox_verification_member_active(uuid),
  buyu_rewards.guard_activation(),
  buyu_rewards.reserve_and_allocate_checkout_voucher(uuid, uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;
-- END MIGRATION BODY

COMMIT;
