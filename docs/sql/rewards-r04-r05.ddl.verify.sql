-- Hosted DDL-only rollback rehearsal for coordinated R04 + R05. No fixtures.
-- Run with: psql -v r04_r05_installed=true -f rewards-r04-r05.ddl.verify.sql
BEGIN;
SET LOCAL application_name = 'buyu-r04-r05-ddl-verifier';
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '15s';
SET LOCAL idle_in_transaction_session_timeout = '10s';
SET LOCAL transaction_timeout = '30s';

DO $quiet_window$
BEGIN
  IF current_user <> 'postgres' OR current_database() <> 'postgres'
    OR current_setting('server_version_num')::integer <> 170012 THEN
    RAISE EXCEPTION 'R04/R05 unexpected owner, database, or PostgreSQL version';
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job_run_details
     WHERE end_time IS NULL AND status IN ('running','starting','connecting','sending'))
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_locks WHERE pid IS DISTINCT FROM pg_backend_pid()
      AND relation IN ('public.profiles'::regclass,'public.checkout_sessions'::regclass,
        'public.orders'::regclass,'public.order_items'::regclass,'public.payments'::regclass,
        'public.order_disputes'::regclass,'public.order_refunds'::regclass,
        'public.financial_adjustments'::regclass,'public.admin_audit_logs'::regclass,
        'buyu_rewards.reward_point_ledger'::regclass,'buyu_rewards.reward_user_vouchers'::regclass))
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_stat_activity
      WHERE pid <> pg_backend_pid() AND datname = current_database() AND state = 'active'
        AND query ~* '(checkout_sessions|confirm_checkout_payment|create_cart_checkout|create_offer_checkout|finalize_order_refund|admin_resolve_order_dispute|toyyibpay)')
    OR EXISTS (SELECT 1 FROM public.checkout_sessions WHERE created_at >= now() - interval '5 minutes')
    OR EXISTS (SELECT 1 FROM public.order_refunds WHERE updated_at >= now() - interval '5 minutes') THEN
    RAISE EXCEPTION 'R04/R05 quiet-window check failed';
  END IF;
END
$quiet_window$;

-- BEGIN R04 MIGRATION BODY
CREATE FUNCTION public.get_my_rewards(p_catalog_offset integer DEFAULT 0, p_wallet_offset integer DEFAULT 0,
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
    'points_capture', config.points_capture, 'coupon_issuance', config.coupon_issuance,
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

CREATE FUNCTION public.issue_confirmed_reward_coupon(p_campaign uuid, p_request_key uuid, p_terms jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  caller_id uuid := auth.uid();
  subject uuid;
  campaign buyu_rewards.reward_voucher_campaigns;
BEGIN
  IF p_campaign IS NULL OR p_request_key IS NULL OR jsonb_typeof(p_terms) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Coupon confirmation is invalid' USING ERRCODE = '22023';
  END IF;
  SELECT p.reward_subject_id INTO subject FROM public.profiles p JOIN auth.users u ON u.id = p.id
  WHERE p.id = caller_id AND p.status = 'active'
    AND isfinite(u.email_confirmed_at) AND u.email_confirmed_at <= statement_timestamp()
    AND ((p.university_role = 'student' AND u.email ~* '^[^@]+@iluv\.ums\.edu\.my$')
      OR (p.university_role = 'staff' AND u.email ~* '^[^@]+@ums\.edu\.my$'));
  IF NOT FOUND THEN RAISE EXCEPTION 'Ineligible Rewards member' USING ERRCODE = '42501'; END IF;

  -- Preserve R03's subject-before-campaign order and its original result on retry.
  PERFORM pg_advisory_xact_lock(hashtextextended(subject::text, 24402));
  IF EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers v
    WHERE v.subject_id = subject AND v.issuance_request_key = p_request_key) THEN
    RETURN public.issue_reward_coupon(p_campaign,p_request_key);
  END IF;
  SELECT * INTO campaign FROM buyu_rewards.reward_voucher_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND OR campaign.ends_at IS DISTINCT FROM ((p_terms ->> 'ends_at')::timestamptz)
    OR p_terms - 'ends_at' IS DISTINCT FROM jsonb_build_object(
      'discount_sen',campaign.discount_sen,'minimum_spend_sen',campaign.minimum_spend_sen,
      'points_cost',campaign.points_cost,'validity_days',campaign.validity_days,
      'eligible_listing_types',campaign.eligible_listing_types) THEN
    RAISE EXCEPTION 'Coupon terms changed. Refresh to review the current offer' USING ERRCODE = '55000';
  END IF;
  RETURN public.issue_reward_coupon(p_campaign,p_request_key);
END;
$$;

CREATE FUNCTION public.admin_reward_audit(p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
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
$$;

REVOKE ALL ON FUNCTION public.get_my_rewards(integer,integer,integer), public.admin_reward_audit(integer),
  public.issue_confirmed_reward_coupon(uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_rewards(integer,integer,integer), public.admin_reward_audit(integer),
  public.issue_confirmed_reward_coupon(uuid,uuid,jsonb)
  TO authenticated;
-- END R04 MIGRATION BODY

-- BEGIN R05 MIGRATION BODY
DO $preflight$
BEGIN
  IF to_regprocedure('buyu_rewards.point_balance(uuid)') IS NULL
    OR to_regprocedure('public.issue_reward_coupon(uuid,uuid)') IS NULL
    OR to_regprocedure('public.get_my_rewards(integer,integer,integer)') IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM buyu_rewards.policy()
      WHERE rule_version = 1
        AND points_capture IS FALSE
        AND coupon_issuance IS FALSE
        AND discounted_checkout IS FALSE
        AND points_cutoff IS NULL
    ) THEN
    RAISE EXCEPTION 'R05 requires installed, default-disabled R02A, R02B, R03, and R04';
  END IF;
END
$preflight$;

-- -----------------------------------------------------------------------------
-- 1. Schema extensions for checkout/order/item discount & refund attribution
-- -----------------------------------------------------------------------------
ALTER TABLE public.checkout_sessions
  ADD COLUMN IF NOT EXISTS discount_sen integer NOT NULL DEFAULT 0;

DO $cs_constraints$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_catalog.pg_constraint c
    WHERE c.conrelid = 'public.checkout_sessions'::regclass
      AND c.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(c.oid) LIKE '%total_paid_sen%'
  LOOP
    EXECUTE format('ALTER TABLE public.checkout_sessions DROP CONSTRAINT %I', v_conname);
  END LOOP;

  ALTER TABLE public.checkout_sessions
    DROP CONSTRAINT IF EXISTS checkout_sessions_discount_sen_check,
    DROP CONSTRAINT IF EXISTS checkout_sessions_payment_status_check,
    ADD CONSTRAINT checkout_sessions_discount_sen_check
      CHECK (discount_sen >= 0 AND discount_sen <= combined_subtotal_sen),
    ADD CONSTRAINT checkout_sessions_total_paid_check
      CHECK (total_paid_sen = combined_subtotal_sen - discount_sen + fpx_fee_sen),
    ADD CONSTRAINT checkout_sessions_payment_status_check
      CHECK (payment_status IN ('pending', 'paid', 'failed', 'expired', 'late_payment_review', 'late_payment_refunded'));
END
$cs_constraints$;

GRANT SELECT (discount_sen) ON public.checkout_sessions TO authenticated;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS discount_sen integer NOT NULL DEFAULT 0;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_discount_sen_check,
  ADD CONSTRAINT orders_discount_sen_check
    CHECK (discount_sen >= 0 AND discount_sen <= subtotal_sen);

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS listing_kind text,
  ADD COLUMN IF NOT EXISTS discount_sen integer NOT NULL DEFAULT 0;

ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS order_items_listing_kind_check,
  ADD CONSTRAINT order_items_listing_kind_check
    CHECK (listing_kind IS NULL OR listing_kind IN ('pre_loved', 'business', 'service')),
  DROP CONSTRAINT IF EXISTS order_items_discount_sen_check,
  ADD CONSTRAINT order_items_discount_sen_check
    CHECK (discount_sen >= 0 AND discount_sen <= unit_sen * quantity);

ALTER TABLE public.order_refunds
  ADD COLUMN IF NOT EXISTS buyer_refund_sen integer,
  ADD COLUMN IF NOT EXISTS subsidy_recovery_sen integer NOT NULL DEFAULT 0;

UPDATE public.order_refunds
SET buyer_refund_sen = refund_amount_sen
WHERE buyer_refund_sen IS NULL;

ALTER TABLE public.order_refunds
  ALTER COLUMN buyer_refund_sen SET NOT NULL,
  DROP CONSTRAINT IF EXISTS order_refunds_funding_split_check,
  ADD CONSTRAINT order_refunds_funding_split_check
    CHECK (
      buyer_refund_sen >= 0
      AND subsidy_recovery_sen >= 0
      AND buyer_refund_sen + subsidy_recovery_sen = refund_amount_sen
    );

DO $fa_kind$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_catalog.pg_constraint c
    WHERE c.conrelid = 'public.financial_adjustments'::regclass
      AND c.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(c.oid) LIKE '%refund_product%'
  LOOP
    EXECUTE format('ALTER TABLE public.financial_adjustments DROP CONSTRAINT %I', v_conname);
  END LOOP;

  ALTER TABLE public.financial_adjustments
    ADD CONSTRAINT financial_adjustments_kind_check
      CHECK (kind IN ('refund_product', 'commission_reversal', 'seller_earnings_deduction', 'subsidy_recovery'));
END
$fa_kind$;

-- -----------------------------------------------------------------------------
-- 2. Private R05 audit, recovery, replacement, and nonpayment evidence tables
-- -----------------------------------------------------------------------------
CREATE TABLE buyu_rewards.reward_subsidy_recoveries (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  voucher_id uuid NOT NULL REFERENCES buyu_rewards.reward_user_vouchers(id) ON DELETE RESTRICT,
  campaign_id uuid NOT NULL REFERENCES buyu_rewards.reward_voucher_campaigns(id) ON DELETE RESTRICT,
  checkout_session_id uuid NOT NULL REFERENCES public.checkout_sessions(id) ON DELETE RESTRICT,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  refund_id uuid NOT NULL UNIQUE REFERENCES public.order_refunds(id) ON DELETE RESTRICT,
  recovered_sen integer NOT NULL CHECK (recovered_sen > 0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE INDEX reward_subsidy_recovery_campaign_idx
  ON buyu_rewards.reward_subsidy_recoveries (campaign_id, created_at DESC);
CREATE INDEX reward_subsidy_recovery_voucher_idx
  ON buyu_rewards.reward_subsidy_recoveries (voucher_id);

CREATE TABLE buyu_rewards.reward_voucher_replacements (
  original_voucher_id uuid PRIMARY KEY REFERENCES buyu_rewards.reward_user_vouchers(id) ON DELETE RESTRICT,
  replacement_voucher_id uuid NOT NULL UNIQUE REFERENCES buyu_rewards.reward_user_vouchers(id) ON DELETE RESTRICT,
  original_checkout_id uuid NOT NULL REFERENCES public.checkout_sessions(id) ON DELETE RESTRICT,
  admin_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  audit_log_id bigint NOT NULL REFERENCES public.admin_audit_logs(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CHECK (original_voucher_id <> replacement_voucher_id)
);

CREATE TABLE buyu_rewards.reward_coupon_nonpayment_evidence (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  voucher_id uuid NOT NULL REFERENCES buyu_rewards.reward_user_vouchers(id) ON DELETE RESTRICT,
  checkout_session_id uuid NOT NULL REFERENCES public.checkout_sessions(id) ON DELETE RESTRICT,
  outcome text NOT NULL CHECK (outcome IN ('released_available', 'expired_after_nonpayment')),
  evidence_type text NOT NULL CHECK (evidence_type IN (
    'no_bill_created_cancelled', 'provider_bill_final_nonpayment', 'late_payment_refund_resolved'
  )),
  bill_code text,
  provider_checked_at timestamptz,
  evidence jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

CREATE INDEX reward_nonpayment_evidence_checkout_idx
  ON buyu_rewards.reward_coupon_nonpayment_evidence (checkout_session_id, created_at DESC);

CREATE TABLE buyu_rewards.reward_late_payment_resolutions (
  checkout_session_id uuid PRIMARY KEY REFERENCES public.checkout_sessions(id) ON DELETE RESTRICT,
  resolution_type text NOT NULL CHECK (resolution_type IN ('refunded_late_payment', 'accepted_settlement')),
  original_transaction_ref text NOT NULL CHECK (length(btrim(original_transaction_ref)) > 0),
  expected_amount_sen integer NOT NULL CHECK (expected_amount_sen > 0),
  execution_ref text NOT NULL CHECK (length(btrim(execution_ref)) > 0),
  provider_checked_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  coupon_resolved_at timestamptz,
  coupon_resolved_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  coupon_outcome text CHECK (coupon_outcome IS NULL OR coupon_outcome IN (
    'released_available', 'expired_after_nonpayment', 'consumed_after_settlement'
  )),
  audit_log_id bigint REFERENCES public.admin_audit_logs(id) ON DELETE RESTRICT,
  CHECK (
    (resolution_type = 'refunded_late_payment' AND execution_ref LIKE 'SIM-LATE-RFD-%')
    OR (resolution_type = 'accepted_settlement' AND execution_ref = original_transaction_ref)
  ),
  CHECK (
    (coupon_resolved_at IS NULL AND coupon_resolved_by IS NULL AND coupon_outcome IS NULL AND audit_log_id IS NULL)
    OR (coupon_resolved_at IS NOT NULL AND coupon_resolved_by IS NOT NULL AND coupon_outcome IS NOT NULL AND audit_log_id IS NOT NULL)
  )
);

ALTER TABLE buyu_rewards.reward_subsidy_recoveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE buyu_rewards.reward_voucher_replacements ENABLE ROW LEVEL SECURITY;
ALTER TABLE buyu_rewards.reward_coupon_nonpayment_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE buyu_rewards.reward_late_payment_resolutions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  buyu_rewards.reward_subsidy_recoveries,
  buyu_rewards.reward_voucher_replacements,
  buyu_rewards.reward_coupon_nonpayment_evidence,
  buyu_rewards.reward_late_payment_resolutions
FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION buyu_rewards.guard_late_payment_resolution()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Late-payment resolution history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.coupon_resolved_at IS NOT NULL THEN
      RAISE EXCEPTION 'Completed late-payment resolution is immutable' USING ERRCODE = '23514';
    END IF;
    IF (NEW.checkout_session_id, NEW.resolution_type, NEW.original_transaction_ref,
        NEW.expected_amount_sen, NEW.execution_ref, NEW.provider_checked_at, NEW.recorded_at)
       IS DISTINCT FROM
       (OLD.checkout_session_id, OLD.resolution_type, OLD.original_transaction_ref,
        OLD.expected_amount_sen, OLD.execution_ref, OLD.provider_checked_at, OLD.recorded_at) THEN
      RAISE EXCEPTION 'Late-payment execution evidence is immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER rewards_guard_late_payment_resolution
BEFORE UPDATE OR DELETE ON buyu_rewards.reward_late_payment_resolutions
FOR EACH ROW EXECUTE FUNCTION buyu_rewards.guard_late_payment_resolution();

-- Guard subsidy recoveries: append-only and never exceed consumed subsidy or order discount
CREATE FUNCTION buyu_rewards.guard_subsidy_recovery()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  v_voucher buyu_rewards.reward_user_vouchers;
  v_order_discount integer;
  v_prior_voucher_recovered bigint;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    RAISE EXCEPTION 'Subsidy recovery ledger is append-only' USING ERRCODE = '23514';
  END IF;

  -- Serialize concurrent subsidy recoveries for the same multi-seller voucher
  SELECT * INTO v_voucher
  FROM buyu_rewards.reward_user_vouchers
  WHERE id = NEW.voucher_id
  FOR UPDATE;

  IF NOT FOUND OR v_voucher.status <> 'used'
    OR v_voucher.campaign_id <> NEW.campaign_id
    OR v_voucher.used_checkout_id IS DISTINCT FROM NEW.checkout_session_id THEN
    RAISE EXCEPTION 'Invalid subsidy recovery voucher link' USING ERRCODE = '23514';
  END IF;

  SELECT o.discount_sen INTO v_order_discount
  FROM public.orders o
  WHERE o.id = NEW.order_id AND o.checkout_session_id = NEW.checkout_session_id;

  IF NOT FOUND OR NEW.recovered_sen > v_order_discount THEN
    RAISE EXCEPTION 'Subsidy recovery exceeds order discount allocation' USING ERRCODE = '23514';
  END IF;

  SELECT coalesce(sum(r.recovered_sen), 0) INTO v_prior_voucher_recovered
  FROM buyu_rewards.reward_subsidy_recoveries r
  WHERE r.voucher_id = NEW.voucher_id;

  IF v_prior_voucher_recovered + NEW.recovered_sen > v_voucher.consumed_subsidy_sen THEN
    RAISE EXCEPTION 'Subsidy recovery exceeds consumed voucher subsidy' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER rewards_guard_subsidy_recovery
BEFORE INSERT OR UPDATE OR DELETE ON buyu_rewards.reward_subsidy_recoveries
FOR EACH ROW EXECUTE FUNCTION buyu_rewards.guard_subsidy_recovery();

-- -----------------------------------------------------------------------------
-- 3. Update R02A voucher guard to support:
--    (a) reserved -> expired transition after authoritative nonpayment past expiry
--    (b) zero-points replacement voucher insert under transaction-local GUC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION buyu_rewards.guard_voucher()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  campaign buyu_rewards.reward_voucher_campaigns;
  redemption buyu_rewards.reward_point_ledger;
  is_replacement boolean := current_setting('buyu_rewards.replacement_insert', true) = 'on';
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Rewards voucher history cannot be deleted' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    SELECT * INTO campaign FROM buyu_rewards.reward_voucher_campaigns WHERE id = NEW.campaign_id FOR SHARE;
    IF NOT FOUND OR NEW.status <> 'available' OR NEW.issued_at < campaign.starts_at
      OR NEW.expires_at > LEAST(campaign.ends_at, NEW.issued_at + campaign.validity_days * interval '24 hours')
      OR (NEW.discount_sen, NEW.minimum_spend_sen, NEW.eligible_listing_types)
         IS DISTINCT FROM (campaign.discount_sen, campaign.minimum_spend_sen, campaign.eligible_listing_types)
      OR (NOT is_replacement AND NEW.points_cost IS DISTINCT FROM campaign.points_cost)
      OR (is_replacement AND NEW.points_cost <> 0) THEN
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
  ELSIF OLD.status = 'reserved' AND NEW.status = 'expired' THEN
    IF NEW.reserved_checkout_id IS NOT NULL OR NEW.reserved_at IS NOT NULL
      OR NEW.terminal_at IS NULL OR NEW.terminal_at < OLD.expires_at OR NEW.terminal_reason IS NULL THEN
      RAISE EXCEPTION 'Invalid reserved voucher expiry transition' USING ERRCODE = '23514';
    END IF;
  ELSIF NOT (OLD.status = 'reserved' AND NEW.status = 'available') THEN
    RAISE EXCEPTION 'Invalid voucher lifecycle transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Pure financial helpers: refund split & largest-remainder discount allocation
-- -----------------------------------------------------------------------------
CREATE FUNCTION buyu_rewards.calculate_coupon_refund_split(
  p_subtotal_sen integer,
  p_discount_sen integer,
  p_gross_refund_sen integer
)
RETURNS TABLE (buyer_refund_sen integer, subsidy_recovery_sen integer)
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  v_buyer_funded integer;
  v_buyer_refund integer;
  v_subsidy_rec integer;
BEGIN
  IF p_subtotal_sen IS NULL OR p_subtotal_sen <= 0
    OR p_discount_sen IS NULL OR p_discount_sen < 0 OR p_discount_sen > p_subtotal_sen
    OR p_gross_refund_sen IS NULL OR p_gross_refund_sen < 0 OR p_gross_refund_sen > p_subtotal_sen THEN
    RAISE EXCEPTION 'INVALID_COUPON_REFUND_SPLIT_INPUT' USING ERRCODE = '22023';
  END IF;

  IF p_discount_sen = 0 THEN
    RETURN QUERY SELECT p_gross_refund_sen, 0;
    RETURN;
  END IF;

  v_buyer_funded := p_subtotal_sen - p_discount_sen;

  IF p_gross_refund_sen = p_subtotal_sen THEN
    RETURN QUERY SELECT v_buyer_funded, p_discount_sen;
    RETURN;
  END IF;

  -- Exact integer half-up rounding: round(R * B / G), bounded so neither exceeds its original share.
  v_buyer_refund := ((p_gross_refund_sen::bigint * v_buyer_funded::bigint * 2 + p_subtotal_sen::bigint)
    / (2 * p_subtotal_sen::bigint))::integer;
  v_buyer_refund := least(v_buyer_funded, greatest(p_gross_refund_sen - p_discount_sen, v_buyer_refund));
  v_subsidy_rec := p_gross_refund_sen - v_buyer_refund;

  RETURN QUERY SELECT v_buyer_refund, v_subsidy_rec;
END;
$$;

-- Private helper: reserve voucher and allocate discount deterministically across
-- eligible orders (tie-breaker: order_id ASC) and eligible items (order_item_id ASC).
CREATE FUNCTION buyu_rewards.reserve_and_allocate_checkout_voucher(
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
  IF v_config.discounted_checkout IS DISTINCT FROM true THEN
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

  v_now := clock_timestamp();

  IF v_voucher.status <> 'available' THEN
    RAISE EXCEPTION 'COUPON_NOT_AVAILABLE' USING ERRCODE = '55000';
  END IF;

  IF v_voucher.expires_at <= v_now THEN
    RAISE EXCEPTION 'COUPON_EXPIRED' USING ERRCODE = '55000';
  END IF;

  -- Calculate eligible merchandise subtotal from immutable order_items snapshots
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

  -- Deterministic largest-remainder allocation across eligible child orders (tie-breaker: order_id ASC)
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

  -- Deterministic largest-remainder allocation across eligible items within each discounted order (tie-breaker: order_item_id ASC)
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

  -- Update parent checkout session discounted total
  UPDATE public.checkout_sessions cs
  SET discount_sen = v_voucher.discount_sen,
      total_paid_sen = cs.combined_subtotal_sen - v_voucher.discount_sen + cs.fpx_fee_sen,
      updated_at = v_now
  WHERE cs.id = p_checkout_session_id;

  -- Reserve voucher atomically (enforced by R02A guard_voucher & guard_activation triggers)
  UPDATE buyu_rewards.reward_user_vouchers
  SET status = 'reserved',
      reserved_checkout_id = p_checkout_session_id,
      reserved_at = v_now
  WHERE id = v_voucher.id;

  RETURN v_voucher.discount_sen;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Checkout creation RPCs (backward-compatible optional p_voucher_id)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_cart_checkout_atomic(text, jsonb, uuid[]);

CREATE OR REPLACE FUNCTION public.create_cart_checkout_atomic(
  p_idempotency_key text,
  p_service_details jsonb DEFAULT NULL,
  p_cart_item_ids   uuid[] DEFAULT NULL,
  p_voucher_id      uuid DEFAULT NULL
)
RETURNS TABLE (
  id                    uuid,
  checkout_code         text,
  source                text,
  combined_subtotal_sen integer,
  fpx_fee_sen           integer,
  total_paid_sen        integer,
  status                text,
  payment_deadline      timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
  v_discount_sen integer := 0;
  v_reward_subject uuid;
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

  -- Global lock order: subject lock (24402) BEFORE cart_items / listings / variants (prevents checkout vs payment deadlock)
  IF p_voucher_id IS NOT NULL THEN
    SELECT p.reward_subject_id INTO v_reward_subject
    FROM public.profiles p
    WHERE p.id = v_uid;
    IF v_reward_subject IS NOT NULL THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_reward_subject::text, 24402));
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

  v_now := clock_timestamp();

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
      IF NOT public.food_terms_valid(v_listing) THEN
        RAISE EXCEPTION 'FOOD_CLASSIFICATION_REQUIRED';
      END IF;
      IF v_listing.availability_mode = 'pre_order' THEN
        IF v_listing.food_event_closed_at IS NOT NULL OR v_listing.preorder_close_at <= clock_timestamp() THEN
          RAISE EXCEPTION 'FOOD_UNAVAILABLE';
        END IF;
        IF v_ci.food_schedule IS DISTINCT FROM public.food_schedule(v_listing) THEN
          RAISE EXCEPTION 'FOOD_SCHEDULE_RECONFIRM';
        END IF;
        v_food_deadline := least(v_food_deadline, v_listing.preorder_close_at);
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

  v_checkout_code := 'CHK-' || to_char(v_now AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYMM') || '-'
    || upper(substr(md5(gen_random_uuid()::text), 1, 6));

  INSERT INTO public.checkout_sessions (
    checkout_code, buyer_id, source, idempotency_key,
    combined_subtotal_sen, discount_sen, fpx_fee_sen, total_paid_sen,
    status, payment_deadline
  ) VALUES (
    v_checkout_code, v_uid, 'cart', v_key,
    v_combined_subtotal, 0, v_fpx, v_combined_subtotal + v_fpx,
    'pending_payment', least(v_now + interval '15 minutes', v_food_deadline)
  )
  RETURNING * INTO v_session;

  FOR v_group IN
    SELECT DISTINCT
      l.seller_id,
      CASE
        WHEN l.kind = 'service' THEN 'service'
        WHEN l.is_food AND l.availability_mode = 'pre_order'
          THEN 'food:' || jsonb_build_array(l.collection_area_id, extract(epoch from l.pickup_window_start), extract(epoch from l.pickup_window_end))::text
        ELSE 'product'
      END AS fulfillment_kind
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
      AND (CASE
        WHEN l.kind = 'service' THEN 'service'
        WHEN l.is_food AND l.availability_mode = 'pre_order'
          THEN 'food:' || jsonb_build_array(l.collection_area_id, extract(epoch from l.pickup_window_start), extract(epoch from l.pickup_window_end))::text
        ELSE 'product'
      END) = v_group.fulfillment_kind;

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
      subtotal_sen, discount_sen, fpx_fee_sen, total_paid_sen, commission_sen, seller_net_sen,
      status, is_food_order, collection_area_name, payment_deadline, idempotency_key
    ) VALUES (
      v_order_code, v_uid, v_group.seller_id, 'cart', v_session.id,
      v_subtotal, 0, 0, v_subtotal, v_commission, v_seller_net,
      'pending_payment', COALESCE(v_is_food_order, false),
      COALESCE(v_area_name, 'UMSKAL Campus'),
      v_session.payment_deadline, v_child_idempotency_key
    )
    RETURNING * INTO v_order;

    FOR v_ci IN
      SELECT ci.id AS cart_item_id, ci.listing_id, ci.variant_id, ci.quantity,
             l.kind, l.title, l.price_sen AS listing_price_sen, l.has_variants,
             l.image_paths, l.is_food, l.availability_mode, l.service_mode,
             l.pickup_window_start, l.pickup_window_end, l.preorder_close_at, l.packaged_food_acknowledged, l.pickup_note,
             lv.price_sen AS variant_price_sen, lv.option_values
      FROM public.cart_items ci
      JOIN public.listings l ON l.id = ci.listing_id
      LEFT JOIN public.listing_variants lv ON lv.id = ci.variant_id
      WHERE ci.id = ANY(v_cart_item_ids)
        AND l.seller_id = v_group.seller_id
        AND (CASE
          WHEN l.kind = 'service' THEN 'service'
          WHEN l.is_food AND l.availability_mode = 'pre_order'
            THEN 'food:' || jsonb_build_array(l.collection_area_id, extract(epoch from l.pickup_window_start), extract(epoch from l.pickup_window_end))::text
          ELSE 'product'
        END) = v_group.fulfillment_kind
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
        pickup_window_start, pickup_window_end, preorder_close_at, packaged_food_acknowledged, pickup_note,
        is_service, service_mode, service_requirements, service_attachment_paths,
        listing_kind, discount_sen
      ) VALUES (
        v_order.id,
        v_ci.listing_id,
        CASE WHEN v_ci.kind = 'service' THEN NULL ELSE v_ci.variant_id END,
        v_ci.title,
        CASE WHEN v_ci.kind = 'service' THEN NULL ELSE v_ci.option_values END,
        v_unit_sen,
        v_ci.quantity,
        COALESCE(v_ci.image_paths[1], ''),
        CASE WHEN v_ci.kind = 'service' THEN false ELSE COALESCE(v_ci.is_food, false) END,
        COALESCE(v_ci.availability_mode, 'ready'),
        v_ci.pickup_window_start,
        v_ci.pickup_window_end,
        v_ci.preorder_close_at,
        v_ci.packaged_food_acknowledged,
        COALESCE(v_ci.pickup_note, ''),
        (v_ci.kind = 'service'),
        CASE WHEN v_ci.kind = 'service' THEN COALESCE(v_ci.service_mode, 'in_person') ELSE NULL END,
        v_svc_req,
        v_svc_paths,
        v_ci.kind,
        0
      );
    END LOOP;
  END LOOP;

  -- Reserve & allocate Rewards coupon atomically before cart deletion / bill creation
  IF p_voucher_id IS NOT NULL THEN
    v_discount_sen := buyu_rewards.reserve_and_allocate_checkout_voucher(
      v_session.id, v_uid, p_voucher_id
    );
    SELECT cs.* INTO STRICT v_session FROM public.checkout_sessions cs WHERE cs.id = v_session.id;
  END IF;

  DELETE FROM public.cart_items ci
  WHERE ci.user_id = v_uid
    AND ci.id = ANY(v_cart_item_ids);

  RETURN QUERY SELECT
    v_session.id, v_session.checkout_code, v_session.source,
    v_session.combined_subtotal_sen, v_session.fpx_fee_sen,
    v_session.total_paid_sen, v_session.status, v_session.payment_deadline;
END;
$$;

REVOKE ALL ON FUNCTION public.create_cart_checkout_atomic(text, jsonb, uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_cart_checkout_atomic(text, jsonb, uuid[], uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.create_offer_checkout_atomic(uuid, text);

CREATE OR REPLACE FUNCTION public.create_offer_checkout_atomic(
  p_offer_id uuid,
  p_idempotency_key text DEFAULT NULL,
  p_voucher_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id                    uuid,
  checkout_code         text,
  source                text,
  combined_subtotal_sen integer,
  fpx_fee_sen           integer,
  total_paid_sen        integer,
  status                text,
  payment_deadline      timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
  v_discount_sen integer := 0;
  v_reward_subject uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  -- Global lock order: subject lock (24402) BEFORE offers / listings / variants
  IF p_voucher_id IS NOT NULL THEN
    SELECT p.reward_subject_id INTO v_reward_subject
    FROM public.profiles p
    WHERE p.id = v_uid;
    IF v_reward_subject IS NOT NULL THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_reward_subject::text, 24402));
    END IF;
  END IF;

  SELECT o.* INTO v_offer
  FROM public.offers o
  WHERE o.id = p_offer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OFFER_NOT_FOUND';
  END IF;

  v_now := clock_timestamp();

  IF v_offer.buyer_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN_BUYER_ONLY';
  END IF;

  IF v_offer.seller_id = v_uid THEN
    RAISE EXCEPTION 'SELF_PURCHASE_FORBIDDEN';
  END IF;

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

  v_now := clock_timestamp();
  IF v_now >= v_offer.reservation_expires_at THEN
    RAISE EXCEPTION 'OFFER_HOLD_EXPIRED';
  END IF;

  IF v_offer.offer_price_sen < 200 OR v_offer.offer_price_sen > v_effective_price_sen THEN
    RAISE EXCEPTION 'INVALID_OFFER_PRICE';
  END IF;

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
    combined_subtotal_sen, discount_sen, fpx_fee_sen, total_paid_sen,
    status, payment_deadline
  ) VALUES (
    v_checkout_code, v_uid, 'offer', v_key,
    v_subtotal, 0, v_fpx, v_subtotal + v_fpx,
    'pending_payment', v_offer.reservation_expires_at
  )
  RETURNING * INTO v_session;

  INSERT INTO public.orders (
    order_code, buyer_id, seller_id, source, checkout_session_id,
    subtotal_sen, discount_sen, fpx_fee_sen, total_paid_sen, commission_sen, seller_net_sen,
    status, is_food_order, collection_area_name, payment_deadline, idempotency_key
  ) VALUES (
    v_order_code, v_uid, v_offer.seller_id, 'offer', v_session.id,
    v_subtotal, 0, 0, v_subtotal, v_commission, v_seller_net,
    'pending_payment', false, COALESCE(v_area_name, 'UMSKAL Campus'),
    v_offer.reservation_expires_at, v_key
  )
  RETURNING * INTO v_order;

  INSERT INTO public.order_items (
    order_id, listing_id, variant_id, title_snapshot, variant_snapshot,
    unit_sen, quantity, image_path, is_food, availability_mode,
    pickup_window_start, pickup_note, listing_kind, discount_sen
  ) VALUES (
    v_order.id, v_listing.id, v_offer.variant_id, v_listing.title,
    CASE WHEN v_offer.variant_id IS NOT NULL THEN v_variant.option_values ELSE NULL END,
    v_subtotal, 1, COALESCE(v_listing.image_paths[1], ''),
    false, COALESCE(v_listing.availability_mode, 'ready'),
    v_listing.pickup_window_start, COALESCE(v_listing.pickup_note, ''),
    v_listing.kind, 0
  );

  UPDATE public.offers o
  SET order_id = v_order.id
  WHERE o.id = v_offer.id;

  IF p_voucher_id IS NOT NULL THEN
    v_discount_sen := buyu_rewards.reserve_and_allocate_checkout_voucher(
      v_session.id, v_uid, p_voucher_id
    );
    SELECT cs.* INTO STRICT v_session FROM public.checkout_sessions cs WHERE cs.id = v_session.id;
  END IF;

  RETURN QUERY SELECT
    v_session.id, v_session.checkout_code, v_session.source,
    v_session.combined_subtotal_sen, v_session.fpx_fee_sen,
    v_session.total_paid_sen, v_session.status, v_session.payment_deadline;
END;
$$;

REVOKE ALL ON FUNCTION public.create_offer_checkout_atomic(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_offer_checkout_atomic(uuid, text, uuid) TO authenticated;

-- -----------------------------------------------------------------------------
-- 6. Payment confirmation with atomic coupon consumption & late-payment hold
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_checkout_payment_atomic(
  p_checkout_session_id uuid,
  p_bill_code text,
  p_transaction_ref text,
  p_amount_sen integer,
  p_raw_callback jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_source text;
  v_peek_buyer_id uuid;
  v_peek_discount_sen integer;
  v_offer public.offers;
  v_session public.checkout_sessions;
  v_voucher_subject uuid;
  v_voucher buyu_rewards.reward_user_vouchers;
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
  v_child_discount_sum integer := 0;
  v_items_total_sum integer := 0;
  v_items_discount_sum integer := 0;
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

  SELECT cs.source, cs.buyer_id, cs.discount_sen
  INTO v_source, v_peek_buyer_id, v_peek_discount_sen
  FROM public.checkout_sessions cs
  WHERE cs.id = p_checkout_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_FOUND';
  END IF;

  -- Global lock order: acquire subject lock (24402) BEFORE offers / checkout_sessions / orders / listings / variants
  IF v_peek_discount_sen > 0 THEN
    SELECT v.subject_id INTO v_voucher_subject
    FROM buyu_rewards.reward_user_vouchers v
    WHERE v.reserved_checkout_id = p_checkout_session_id
       OR v.used_checkout_id = p_checkout_session_id
    LIMIT 1;

    IF v_voucher_subject IS NULL THEN
      SELECT p.reward_subject_id INTO v_voucher_subject
      FROM public.profiles p
      WHERE p.id = v_peek_buyer_id;
    END IF;

    IF v_voucher_subject IS NOT NULL THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_voucher_subject::text, 24402));
    END IF;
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
     OR v_session.total_paid_sen <> (v_session.combined_subtotal_sen - v_session.discount_sen + v_session.fpx_fee_sen) THEN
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

  -- Completed late-payment resolution is terminal: duplicate callbacks must never reopen late_payment_review
  IF v_session.payment_status = 'late_payment_refunded'
     OR EXISTS (
       SELECT 1 FROM buyu_rewards.reward_late_payment_resolutions r
       WHERE r.checkout_session_id = v_session.id AND r.coupon_resolved_at IS NOT NULL
     ) THEN
    IF v_session.transaction_ref = p_transaction_ref THEN
      RETURN 'late_payment_resolved';
    END IF;
    RAISE EXCEPTION 'LATE_PAYMENT_TRANSACTION_REF_CONFLICT';
  END IF;

  -- Late payment: preserve any reserved voucher in 'reserved' status until admin resolves review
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

  -- Verify voucher under already-acquired subject lock (re-entrant safety check if subject was null during peek)
  IF v_session.discount_sen > 0 THEN
    IF v_voucher_subject IS NULL THEN
      SELECT v.subject_id INTO v_voucher_subject
      FROM buyu_rewards.reward_user_vouchers v
      WHERE v.reserved_checkout_id = v_session.id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'COUPON_RESERVATION_INVALID' USING ERRCODE = '55000';
      END IF;
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_voucher_subject::text, 24402));
    END IF;

    SELECT * INTO v_voucher
    FROM buyu_rewards.reward_user_vouchers v
    WHERE v.reserved_checkout_id = v_session.id
    FOR UPDATE;

    IF NOT FOUND
       OR v_voucher.subject_id IS DISTINCT FROM v_voucher_subject
       OR v_voucher.status <> 'reserved'
       OR v_voucher.owner_id <> v_session.buyer_id
       OR v_voucher.discount_sen <> v_session.discount_sen THEN
      RAISE EXCEPTION 'COUPON_RESERVATION_INVALID' USING ERRCODE = '55000';
    END IF;
  ELSE
    IF EXISTS (
      SELECT 1 FROM buyu_rewards.reward_user_vouchers v
      WHERE v.reserved_checkout_id = v_session.id OR v.used_checkout_id = v_session.id
    ) THEN
      RAISE EXCEPTION 'UNEXPECTED_COUPON_ON_FULL_PRICE_CHECKOUT' USING ERRCODE = '55000';
    END IF;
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
    COALESCE(SUM(subtotal_sen), 0)::integer,
    COALESCE(SUM(discount_sen), 0)::integer
  INTO v_total_children, v_invalid_children, v_child_subtotal_sum, v_child_discount_sum
  FROM public.orders
  WHERE checkout_session_id = v_session.id;

  IF v_total_children = 0 OR v_invalid_children > 0 THEN
    RAISE EXCEPTION 'CHECKOUT_CHILD_ORDERS_INVALID';
  END IF;

  IF v_child_subtotal_sum <> v_session.combined_subtotal_sen
     OR v_child_discount_sum <> v_session.discount_sen THEN
    RAISE EXCEPTION 'CHECKOUT_SUBTOTAL_MISMATCH';
  END IF;

  SELECT
    COALESCE(SUM(oi.unit_sen * oi.quantity), 0)::integer,
    COALESCE(SUM(oi.discount_sen), 0)::integer
  INTO v_items_total_sum, v_items_discount_sum
  FROM public.order_items oi
  JOIN public.orders ord ON ord.id = oi.order_id
  WHERE ord.checkout_session_id = v_session.id;

  IF v_items_total_sum <> v_session.combined_subtotal_sen
     OR v_items_discount_sum <> v_session.discount_sen THEN
    RAISE EXCEPTION 'CHECKOUT_ITEMS_TOTAL_MISMATCH';
  END IF;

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

  FOR v_item IN
    SELECT oi.listing_id, oi.variant_id, oi.quantity
    FROM public.order_items oi
    JOIN public.orders ord ON ord.id = oi.order_id
    WHERE ord.checkout_session_id = v_session.id
      AND COALESCE(oi.is_service, false) IS NOT TRUE
    ORDER BY oi.listing_id, oi.variant_id NULLS FIRST, oi.id
  LOOP
    SELECT * INTO v_listing FROM public.listings WHERE id = v_item.listing_id;

    IF NOT FOUND
       OR v_listing.reserved_quantity < v_item.quantity
       OR v_listing.quantity < v_item.quantity THEN
      RAISE EXCEPTION 'INSUFFICIENT_LISTING_RESERVATION';
    END IF;

    IF v_item.variant_id IS NOT NULL THEN
      SELECT * INTO v_variant
      FROM public.listing_variants
      WHERE id = v_item.variant_id AND listing_id = v_item.listing_id;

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

  -- Consume coupon atomically exactly once on verified payment
  IF v_session.discount_sen > 0 THEN
    UPDATE buyu_rewards.reward_user_vouchers
    SET status = 'used',
        reserved_checkout_id = NULL,
        used_checkout_id = v_session.id,
        used_at = v_now,
        terminal_at = v_now,
        consumed_subsidy_sen = v_session.discount_sen
    WHERE id = v_voucher.id;
  END IF;

  RETURN 'confirmed_paid';
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_checkout_payment_atomic(uuid, text, text, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_checkout_payment_atomic(uuid, text, text, integer, jsonb) TO service_role;

-- -----------------------------------------------------------------------------
-- 7. Authoritative nonpayment coupon release (service_role only)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.release_reserved_coupon_after_nonpayment_atomic(
  p_checkout_session_id uuid,
  p_evidence_type text,
  p_bill_code text DEFAULT NULL,
  p_provider_checked_at timestamptz DEFAULT NULL,
  p_evidence jsonb DEFAULT '{}'::jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_session public.checkout_sessions;
  v_voucher_subject uuid;
  v_voucher buyu_rewards.reward_user_vouchers;
  v_now timestamptz := clock_timestamp();
  v_outcome text;
BEGIN
  IF p_checkout_session_id IS NULL
    OR p_evidence_type NOT IN ('no_bill_created_cancelled', 'provider_bill_final_nonpayment')
    OR p_evidence IS NULL OR jsonb_typeof(p_evidence) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_NONPAYMENT_EVIDENCE' USING ERRCODE = '22023';
  END IF;

  -- Global lock order: peek subject_id -> subject lock (24402) BEFORE checkout_sessions -> voucher FOR UPDATE
  SELECT v.subject_id INTO v_voucher_subject
  FROM buyu_rewards.reward_user_vouchers v
  WHERE v.reserved_checkout_id = p_checkout_session_id;

  IF v_voucher_subject IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_voucher_subject::text, 24402));
  END IF;

  SELECT * INTO v_session
  FROM public.checkout_sessions cs
  WHERE cs.id = p_checkout_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_FOUND';
  END IF;

  IF v_session.paid_at IS NOT NULL
    OR v_session.status = 'paid'
    OR v_session.payment_status IN ('paid', 'late_payment_review', 'late_payment_refunded') THEN
    RAISE EXCEPTION 'CHECKOUT_PAYMENT_ACTIVE_OR_REVIEW';
  END IF;

  IF v_session.bill_creation_state IN ('creating', 'ambiguous') THEN
    RAISE EXCEPTION 'BILL_STATE_UNCERTAIN';
  END IF;

  v_now := clock_timestamp();

  IF p_evidence_type = 'no_bill_created_cancelled' THEN
    IF v_session.status <> 'cancelled'
      OR v_session.bill_creation_state <> 'not_started'
      OR v_session.bill_code IS NOT NULL
      OR v_session.bill_creation_attempt_token IS NOT NULL THEN
      RAISE EXCEPTION 'NONPAYMENT_NOT_CONCLUSIVE';
    END IF;
  ELSE
    -- provider_bill_final_nonpayment: requires cancelled/expired checkout, matching bill_code,
    -- confirmed provider bill finality, and fresh unfiltered transaction check with zero paid/pending.
    IF v_session.status NOT IN ('cancelled', 'expired')
      OR p_bill_code IS NULL OR btrim(p_bill_code) = ''
      OR v_session.bill_code IS DISTINCT FROM btrim(p_bill_code)
      OR p_provider_checked_at IS NULL OR NOT isfinite(p_provider_checked_at)
      OR (p_evidence ->> 'bill_finality_confirmed') IS DISTINCT FROM 'true'
      OR (p_evidence ->> 'unfiltered_transactions_checked') IS DISTINCT FROM 'true'
      OR (p_evidence ->> 'has_paid_or_pending') IS DISTINCT FROM 'false' THEN
      RAISE EXCEPTION 'NONPAYMENT_NOT_CONCLUSIVE';
    END IF;

    IF p_provider_checked_at > v_now + interval '1 minute' THEN
      RAISE EXCEPTION 'NONPAYMENT_EVIDENCE_FUTURE_TIMESTAMP' USING ERRCODE = '22023';
    END IF;
    IF p_provider_checked_at < v_now - interval '15 minutes' THEN
      RAISE EXCEPTION 'NONPAYMENT_EVIDENCE_STALE_TIMESTAMP' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_voucher_subject IS NULL THEN
    SELECT v.subject_id INTO v_voucher_subject
    FROM buyu_rewards.reward_user_vouchers v
    WHERE v.reserved_checkout_id = v_session.id;
    IF NOT FOUND THEN
      RETURN 'no_reserved_voucher';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_voucher_subject::text, 24402));
  END IF;

  SELECT * INTO v_voucher
  FROM buyu_rewards.reward_user_vouchers v
  WHERE v.reserved_checkout_id = v_session.id
  FOR UPDATE;

  IF NOT FOUND OR v_voucher.subject_id IS DISTINCT FROM v_voucher_subject THEN
    RETURN 'no_reserved_voucher';
  END IF;

  v_now := clock_timestamp();
  IF v_now < v_voucher.expires_at THEN
    UPDATE buyu_rewards.reward_user_vouchers
    SET status = 'available',
        reserved_checkout_id = NULL,
        reserved_at = NULL
    WHERE id = v_voucher.id;
    v_outcome := 'released_available';
  ELSE
    IF v_voucher.redemption_ledger_id IS NOT NULL THEN
      INSERT INTO buyu_rewards.reward_point_ledger
        (member_id, subject_id, event_type, points_delta, source_type, source_id, idempotency_key,
         rule_version, reverses_id, qualified_at, reason)
      SELECT v_voucher.owner_id, l.subject_id, 'reversal', -l.points_delta, l.source_type, l.source_id,
        'coupon:expiry:' || v_voucher.id, l.rule_version, l.id, v_now, 'Unused coupon expired after nonpayment'
      FROM buyu_rewards.reward_point_ledger l
      WHERE l.id = v_voucher.redemption_ledger_id
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    UPDATE buyu_rewards.reward_user_vouchers
    SET status = 'expired',
        reserved_checkout_id = NULL,
        reserved_at = NULL,
        terminal_at = v_now,
        terminal_reason = 'Unused coupon expired after nonpayment'
    WHERE id = v_voucher.id;
    v_outcome := 'expired_after_nonpayment';
  END IF;

  INSERT INTO buyu_rewards.reward_coupon_nonpayment_evidence (
    voucher_id, checkout_session_id, outcome, evidence_type, bill_code, provider_checked_at, evidence
  ) VALUES (
    v_voucher.id, v_session.id, v_outcome, p_evidence_type,
    NULLIF(btrim(coalesce(p_bill_code, '')), ''), p_provider_checked_at, p_evidence
  );

  RETURN v_outcome;
END;
$$;

REVOKE ALL ON FUNCTION public.release_reserved_coupon_after_nonpayment_atomic(uuid, text, text, timestamptz, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.release_reserved_coupon_after_nonpayment_atomic(uuid, text, text, timestamptz, jsonb)
  TO service_role;

-- -----------------------------------------------------------------------------
-- 8. Coupon-aware refunds, subsidy recovery, and subsidy-only internal settlement
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_resolve_order_dispute_atomic(
  p_dispute_id uuid,
  p_resolution_type text,
  p_resolution_explanation text,
  p_refund_amount_sen integer,
  p_admin_notes text,
  p_authorize_completion boolean,
  p_fulfilment_verified boolean
)
RETURNS TABLE(
  id uuid,
  dispute_code text,
  status text,
  resolution_type text,
  refund_amount_sen integer,
  refund_execution_status text,
  order_status text,
  resolved_at timestamp with time zone,
  resolution_explanation text
)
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
  v_buyer_refund_sen integer := 0;
  v_subsidy_recovery_sen integer := 0;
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
  v_provider text;
  v_sim_mode boolean;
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
    SELECT s.buyer_refund_sen, s.subsidy_recovery_sen
    INTO STRICT v_buyer_refund_sen, v_subsidy_recovery_sen
    FROM buyu_rewards.calculate_coupon_refund_split(v_order.subtotal_sen, v_order.discount_sen, v_refund_sen) s;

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

    IF v_buyer_refund_sen = 0 THEN
      v_provider := 'internal_subsidy_recovery';
      v_sim_mode := false;
    ELSE
      v_provider := 'simulated_refund';
      v_sim_mode := true;
    END IF;

    INSERT INTO public.order_refunds (
      refund_code, dispute_id, order_id, original_payment_ref,
      refund_type, refund_amount_sen, buyer_refund_sen, subsidy_recovery_sen,
      commission_reversal_sen, seller_deduction_sen,
      status, provider, simulation_mode, idempotency_key,
      initiated_by, created_at, updated_at
    ) VALUES (
      v_refund_code, v_dispute.id, v_order.id, v_payment_ref,
      v_res_type, v_refund_sen, v_buyer_refund_sen, v_subsidy_recovery_sen,
      v_comm_rev, v_seller_deduct,
      'pending_execution',
      v_provider, v_sim_mode, 'rfd-' || v_dispute.id::text,
      v_uid, v_now, v_now
    )
    ON CONFLICT (dispute_id) DO NOTHING;
  END IF;

  PERFORM public.notify_dispute_decision(
    v_order, v_dispute.id, v_dispute.resolution_type,
    CASE WHEN v_res_type IN ('full_refund', 'partial_refund') THEN v_buyer_refund_sen ELSE 0 END,
    false
  );

  RETURN QUERY SELECT
    v_dispute.id, v_dispute.dispute_code, v_dispute.status, v_dispute.resolution_type,
    v_dispute.refund_amount_sen, v_dispute.refund_execution_status,
    v_next_order_status, v_dispute.resolved_at, v_dispute.resolution_explanation;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_provider_attempt_outcome_atomic(
  p_attempt_token uuid,
  p_provider_outcome text,
  p_simulation_ref text DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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

  IF p_provider_outcome = 'succeeded' THEN
    IF v_attempt.provider = 'internal_subsidy_recovery' THEN
      IF v_clean_ref IS NULL OR v_clean_ref NOT LIKE 'INT-SUB-%' THEN
        RAISE EXCEPTION 'INVALID_REFUND_REF';
      END IF;
    ELSIF v_attempt.simulation_mode AND (v_clean_ref IS NULL OR v_clean_ref NOT LIKE 'SIM-RFD-%') THEN
      RAISE EXCEPTION 'INVALID_REFUND_REF';
    END IF;
  END IF;

  IF p_provider_outcome = 'paid' AND v_attempt.simulation_mode
     AND (v_clean_ref IS NULL OR v_clean_ref NOT LIKE 'SIM-TRF-%') THEN
    RAISE EXCEPTION 'INVALID_TRANSFER_REF';
  END IF;

  IF v_attempt.provider_outcome IN ('succeeded', 'paid') THEN
    IF p_provider_outcome = v_attempt.provider_outcome
       AND v_clean_ref IS NOT DISTINCT FROM v_attempt.simulation_ref THEN
      RETURN true;
    END IF;
    RAISE EXCEPTION 'CONFLICTING_PROVIDER_OUTCOME';
  END IF;

  IF v_attempt.provider_outcome = 'failed' THEN
    IF p_provider_outcome = 'failed' THEN
      RETURN true;
    END IF;
    RAISE EXCEPTION 'CONFLICTING_PROVIDER_OUTCOME';
  END IF;

  IF v_attempt.status = 'finalized' THEN
    RETURN true;
  END IF;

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
$$;

REVOKE ALL ON FUNCTION public.record_provider_attempt_outcome_atomic(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_provider_attempt_outcome_atomic(uuid, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.finalize_order_refund_atomic(
  p_refund_id uuid,
  p_attempt_token uuid,
  p_outcome text,
  p_refund_ref text DEFAULT NULL::text,
  p_failure_reason text DEFAULT NULL::text
)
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
  v_voucher buyu_rewards.reward_user_vouchers;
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
    SET status = 'finalized', finalized_at = v_now
    WHERE a.id = v_attempt.id;

    RETURN 'failed';
  END IF;

  IF p_outcome = 'reconciliation_required' THEN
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

  IF length(v_clean_ref) = 0
     OR (v_refund.provider = 'internal_subsidy_recovery' AND v_clean_ref NOT LIKE 'INT-SUB-%')
     OR (v_refund.provider <> 'internal_subsidy_recovery' AND v_refund.simulation_mode AND v_clean_ref NOT LIKE 'SIM-RFD-%') THEN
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
  SET status = 'finalized', finalized_at = v_now
  WHERE a.id = v_attempt.id;

  INSERT INTO public.financial_adjustments (order_id, refund_id, dispute_id, seller_id, kind, amount_sen, note, created_by, created_at)
  VALUES
    (v_order.id, v_refund.id, v_dispute.id, v_order.seller_id, 'refund_product', v_refund.buyer_refund_sen,
      CASE WHEN v_refund.buyer_refund_sen = 0 THEN 'Subsidy-only internal settlement ' || v_clean_ref ELSE 'Buyer cash refund ' || v_clean_ref END,
      v_refund.initiated_by, v_now),
    (v_order.id, v_refund.id, v_dispute.id, v_order.seller_id, 'commission_reversal', v_refund.commission_reversal_sen,
      '2% commission reversal on refunded subtotal', v_refund.initiated_by, v_now),
    (v_order.id, v_refund.id, v_dispute.id, v_order.seller_id, 'seller_earnings_deduction', v_refund.seller_deduction_sen,
      'Seller earnings reduction', v_refund.initiated_by, v_now)
  ON CONFLICT (refund_id, kind) DO NOTHING;

  -- Record platform subsidy recovery separately (never replenishes gross campaign issuance budget)
  IF v_refund.subsidy_recovery_sen > 0 THEN
    INSERT INTO public.financial_adjustments (order_id, refund_id, dispute_id, seller_id, kind, amount_sen, note, created_by, created_at)
    VALUES (
      v_order.id, v_refund.id, v_dispute.id, v_order.seller_id, 'subsidy_recovery',
      v_refund.subsidy_recovery_sen, 'Platform coupon subsidy recovery ' || v_clean_ref, v_refund.initiated_by, v_now
    )
    ON CONFLICT (refund_id, kind) DO NOTHING;

    SELECT * INTO STRICT v_voucher
    FROM buyu_rewards.reward_user_vouchers v
    WHERE v.used_checkout_id = v_order.checkout_session_id
      AND v.status = 'used';

    INSERT INTO buyu_rewards.reward_subsidy_recoveries (
      voucher_id, campaign_id, checkout_session_id, order_id, refund_id, recovered_sen, created_at
    ) VALUES (
      v_voucher.id, v_voucher.campaign_id, v_order.checkout_session_id,
      v_order.id, v_refund.id, v_refund.subsidy_recovery_sen, v_now
    )
    ON CONFLICT (refund_id) DO NOTHING;
  END IF;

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
    SET status = v_next_order_status, updated_at = v_now
    WHERE o.id = v_order.id;
  END IF;

  PERFORM public.notify_dispute_decision(
    v_order, v_refund.id, v_refund.refund_type, v_refund.buyer_refund_sen, true
  );

  RETURN 'succeeded';
END;
$function$;

REVOKE ALL ON FUNCTION public.finalize_order_refund_atomic(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_order_refund_atomic(uuid, uuid, text, text, text) TO service_role;

-- -----------------------------------------------------------------------------
-- 9. Points Engine R02B Extension: support discounted checkouts via buyer-funded spend
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION buyu_rewards.point_candidates(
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
      AND c.total_paid_sen = c.combined_subtotal_sen::bigint - c.discount_sen + c.fpx_fee_sen
      AND (c.combined_subtotal_sen, c.discount_sen) = (
        SELECT sum(child.subtotal_sen), sum(child.discount_sen)
        FROM public.orders child WHERE child.checkout_session_id = c.id
      )
      AND (
        (c.discount_sen = 0 AND NOT EXISTS (
          SELECT 1 FROM buyu_rewards.reward_user_vouchers v
          WHERE v.used_checkout_id = c.id OR v.reserved_checkout_id = c.id
        ))
        OR (c.discount_sen > 0 AND EXISTS (
          SELECT 1 FROM buyu_rewards.reward_user_vouchers v
          WHERE v.used_checkout_id = c.id AND v.status = 'used'
            AND v.consumed_subsidy_sen = c.discount_sen
        ))
      )
  ), order_evidence AS (
    SELECT o.id, o.checkout_session_id, o.buyer_id, o.seller_id,
      (o.subtotal_sen - o.discount_sen) AS buyer_funded_sen,
      coalesce(r.buyer_refunded_sen, 0) AS buyer_refunded_sen,
      r.refunded_at,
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
            AND sum(i.discount_sen) = o.discount_sen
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
          OR f.buyer_refund_sen + f.subsidy_recovery_sen <> f.refund_amount_sen
          OR NOT EXISTS (SELECT 1 FROM public.order_disputes decision WHERE decision.id = f.dispute_id
            AND decision.order_id = o.id AND decision.status = 'resolved'
            AND decision.refund_execution_status = 'executed' AND decision.resolution_type = f.refund_type
            AND decision.refund_amount_sen = f.refund_amount_sen)), false) AS blocked,
        coalesce(bool_or(f.refund_type = 'full_refund' AND f.status = 'succeeded'), false) AS fully_refunded,
        sum(f.buyer_refund_sen) FILTER (WHERE f.status = 'succeeded') AS buyer_refunded_sen,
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
      AND sum(o.buyer_funded_sen - o.buyer_refunded_sen) FILTER (WHERE o.fulfilled) >= rules.minimum_merchandise_sen
    UNION ALL
    SELECT 'seller_earned', 'order', o.id, greatest(c.verified_at, o.final_at), o.refunded_at,
      rules.seller_points, rules.seller_daily_awards
    FROM order_evidence o JOIN paid_checkouts c ON c.id = o.checkout_session_id
    CROSS JOIN buyu_rewards.point_rules() rules
    WHERE o.seller_id = p_member AND o.fulfilled AND o.final_at <= p_as_of
      AND o.buyer_funded_sen - o.buyer_refunded_sen >= rules.minimum_merchandise_sen
  ), eligible AS (
    SELECT c.event_type, c.source_type, c.source_id, c.points, c.daily_limit,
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

CREATE OR REPLACE FUNCTION buyu_rewards.reconcile_member_points(p_member uuid)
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
    OR policy.rule_version IS DISTINCT FROM rules.version THEN
    RETURN 'disabled';
  END IF;

  SELECT p.reward_subject_id INTO subject FROM public.profiles p WHERE p.id = p_member;
  IF NOT FOUND THEN RETURN 'ineligible'; END IF;

  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Rewards reconciliation requires READ COMMITTED';
  END IF;
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(subject::text, 24402)) THEN
    RETURN 'busy';
  END IF;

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

CREATE OR REPLACE FUNCTION buyu_rewards.reconcile_points_page(p_after uuid DEFAULT NULL, p_limit integer DEFAULT 5)
RETURNS TABLE (member_id uuid, outcome text, error_code text)
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  member_key uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM buyu_rewards.policy() p JOIN buyu_rewards.point_rules() r ON r.version = p.rule_version
    WHERE p.points_capture IS TRUE AND p.points_cutoff IS NOT NULL) THEN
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

-- -----------------------------------------------------------------------------
-- 10. Exceptional replacement voucher (Option B — admin-only, audited, no bypass)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.admin_issue_replacement_reward_coupon(
  p_original_voucher_id uuid,
  p_request_key uuid,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor uuid := buyu_rewards.require_campaign_admin();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_subject uuid;
  v_orig buyu_rewards.reward_user_vouchers;
  v_existing buyu_rewards.reward_voucher_replacements;
  v_prior_by_key buyu_rewards.reward_user_vouchers;
  v_campaign buyu_rewards.reward_voucher_campaigns;
  v_checkout public.checkout_sessions;
  v_usage record;
  v_now timestamptz;
  v_new_id uuid := gen_random_uuid();
  v_audit_id bigint;
BEGIN
  IF p_original_voucher_id IS NULL OR p_request_key IS NULL OR length(v_reason) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Original voucher, request key, and audit reason (1-500 chars) are required' USING ERRCODE = '22023';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Coupon replacement requires READ COMMITTED' USING ERRCODE = '25001';
  END IF;

  -- Global lock order: non-locking peek -> subject lock (24402) -> profiles/users FOR SHARE -> voucher -> campaign
  SELECT v.subject_id INTO v_subject
  FROM buyu_rewards.reward_user_vouchers v
  WHERE v.id = p_original_voucher_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only a consumed coupon linked to a paid checkout can be replaced' USING ERRCODE = '55000';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_subject::text, 24402));

  SELECT * INTO v_orig
  FROM buyu_rewards.reward_user_vouchers v
  WHERE v.id = p_original_voucher_id
  FOR UPDATE;

  IF NOT FOUND OR v_orig.subject_id IS DISTINCT FROM v_subject
     OR v_orig.status <> 'used' OR v_orig.used_checkout_id IS NULL THEN
    RAISE EXCEPTION 'Only a consumed coupon linked to a paid checkout can be replaced' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_existing
  FROM buyu_rewards.reward_voucher_replacements r
  WHERE r.original_voucher_id = p_original_voucher_id;

  IF FOUND THEN
    SELECT * INTO v_prior_by_key
    FROM buyu_rewards.reward_user_vouchers v
    WHERE v.id = v_existing.replacement_voucher_id;
    IF v_prior_by_key.issuance_request_key = p_request_key THEN
      RETURN v_existing.replacement_voucher_id;
    END IF;
    RAISE EXCEPTION 'A replacement coupon has already been issued for this voucher' USING ERRCODE = '55000';
  END IF;

  IF v_orig.owner_id IS NULL THEN
    RAISE EXCEPTION 'Original coupon owner is not an active eligible Rewards member' USING ERRCODE = '55000';
  END IF;

  PERFORM 1 FROM public.profiles p JOIN auth.users u ON u.id = p.id
  WHERE p.id = v_orig.owner_id AND p.reward_subject_id = v_orig.subject_id AND p.status = 'active'
    AND isfinite(u.email_confirmed_at) AND u.email_confirmed_at <= clock_timestamp()
    AND ((p.university_role = 'student' AND u.email ~* '^[^@]+@iluv\.ums\.edu\.my$')
      OR (p.university_role = 'staff' AND u.email ~* '^[^@]+@ums\.edu\.my$'))
  FOR SHARE OF p, u NOWAIT;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Original coupon owner is not an active eligible Rewards member' USING ERRCODE = '55000';
  END IF;

  -- Original paid checkout must be completely financially resolved with zero open liability
  SELECT * INTO STRICT v_checkout
  FROM public.checkout_sessions cs
  WHERE cs.id = v_orig.used_checkout_id;

  IF v_checkout.payment_status = 'late_payment_review'
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.checkout_session_id = v_checkout.id
        AND o.status NOT IN ('completed', 'refunded', 'cancelled', 'expired')
    )
    OR EXISTS (
      SELECT 1 FROM public.order_disputes d
      JOIN public.orders o ON o.id = d.order_id
      WHERE o.checkout_session_id = v_checkout.id
        AND (d.status <> 'resolved' OR d.refund_execution_status IN ('pending_execution', 'failed'))
    )
    OR EXISTS (
      SELECT 1 FROM public.order_refunds r
      JOIN public.orders o ON o.id = r.order_id
      WHERE o.checkout_session_id = v_checkout.id
        AND r.status IN ('pending_execution', 'processing', 'failed', 'reconciliation_required')
    ) THEN
    RAISE EXCEPTION 'Original checkout still has unresolved orders, disputes, or refunds' USING ERRCODE = '55000';
  END IF;

  -- Lock campaign and verify limits, budget, window, and matching immutable terms
  SELECT * INTO v_campaign
  FROM buyu_rewards.reward_voucher_campaigns c
  WHERE c.id = v_orig.campaign_id
  FOR UPDATE;

  v_now := clock_timestamp();

  IF NOT FOUND OR v_campaign.status NOT IN ('active', 'scheduled')
    OR v_now < v_campaign.starts_at OR v_now >= v_campaign.ends_at THEN
    RAISE EXCEPTION 'Campaign is ended, paused, or outside its active window' USING ERRCODE = '55000';
  END IF;

  IF (v_campaign.discount_sen, v_campaign.minimum_spend_sen, v_campaign.eligible_listing_types)
     IS DISTINCT FROM (v_orig.discount_sen, v_orig.minimum_spend_sen, v_orig.eligible_listing_types) THEN
    RAISE EXCEPTION 'Campaign terms no longer match the original voucher terms' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO STRICT v_usage FROM buyu_rewards.campaign_usage(v_campaign.id);
  IF v_usage.issued >= v_campaign.issuance_limit
    OR (SELECT count(*) FROM buyu_rewards.reward_user_vouchers v
      WHERE v.campaign_id = v_campaign.id AND v.subject_id = v_orig.subject_id) >= v_campaign.per_account_limit THEN
    RAISE EXCEPTION 'Campaign issuance or per-account limit reached' USING ERRCODE = '55000';
  END IF;

  IF v_campaign.budget_sen - v_usage.outstanding_sen - v_usage.gross_consumed_sen < v_orig.discount_sen THEN
    RAISE EXCEPTION 'Campaign uncommitted budget is insufficient for replacement' USING ERRCODE = '55000';
  END IF;

  PERFORM set_config('buyu_rewards.replacement_insert', 'on', true);

  INSERT INTO buyu_rewards.reward_user_vouchers (
    id, owner_id, subject_id, campaign_id, redemption_ledger_id, issuance_request_key,
    discount_sen, minimum_spend_sen, points_cost, eligible_listing_types,
    committed_subsidy_sen, issued_at, expires_at
  ) VALUES (
    v_new_id, v_orig.owner_id, v_orig.subject_id, v_campaign.id, NULL, p_request_key,
    v_orig.discount_sen, v_orig.minimum_spend_sen, 0, v_orig.eligible_listing_types,
    v_orig.discount_sen, v_now, least(v_campaign.ends_at, v_now + v_campaign.validity_days * interval '24 hours')
  );

  PERFORM set_config('buyu_rewards.replacement_insert', 'off', true);

  v_audit_id := public.log_admin_audit_internal(
    v_actor, 'rewards_coupon_replaced', 'reward_voucher', v_new_id, v_reason,
    jsonb_build_object(
      'original_voucher_id', v_orig.id,
      'replacement_voucher_id', v_new_id,
      'original_checkout_id', v_orig.used_checkout_id,
      'campaign_id', v_campaign.id,
      'discount_sen', v_orig.discount_sen
    )
  );

  INSERT INTO buyu_rewards.reward_voucher_replacements (
    original_voucher_id, replacement_voucher_id, original_checkout_id, admin_id, audit_log_id, reason, created_at
  ) VALUES (
    v_orig.id, v_new_id, v_orig.used_checkout_id, v_actor, v_audit_id, v_reason, v_now
  );

  RETURN v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_issue_replacement_reward_coupon(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_issue_replacement_reward_coupon(uuid, uuid, text)
  TO authenticated;

-- Record trusted late-payment refund or settlement execution evidence (service_role only).
-- Admin resolution RPC requires this durable record and never trusts an admin-supplied JSON flag alone.
CREATE FUNCTION public.record_late_payment_resolution_evidence_atomic(
  p_checkout_session_id uuid,
  p_resolution_type text,
  p_original_transaction_ref text,
  p_expected_amount_sen integer,
  p_execution_ref text,
  p_provider_checked_at timestamptz,
  p_evidence jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_subject uuid;
  v_session public.checkout_sessions;
  v_existing buyu_rewards.reward_late_payment_resolutions;
  v_now timestamptz := clock_timestamp();
  v_orig_ref text := btrim(coalesce(p_original_transaction_ref, ''));
  v_exec_ref text := btrim(coalesce(p_execution_ref, ''));
BEGIN
  IF p_checkout_session_id IS NULL
    OR p_resolution_type NOT IN ('refunded_late_payment', 'accepted_settlement')
    OR length(v_orig_ref) = 0
    OR p_expected_amount_sen IS NULL OR p_expected_amount_sen <= 0
    OR length(v_exec_ref) = 0
    OR p_provider_checked_at IS NULL OR NOT isfinite(p_provider_checked_at)
    OR p_evidence IS NULL OR jsonb_typeof(p_evidence) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_LATE_PAYMENT_EVIDENCE' USING ERRCODE = '22023';
  END IF;

  IF p_provider_checked_at > v_now + interval '1 minute' THEN
    RAISE EXCEPTION 'LATE_PAYMENT_EVIDENCE_FUTURE_TIMESTAMP' USING ERRCODE = '22023';
  END IF;
  IF p_provider_checked_at < v_now - interval '15 minutes' THEN
    RAISE EXCEPTION 'LATE_PAYMENT_EVIDENCE_STALE_TIMESTAMP' USING ERRCODE = '22023';
  END IF;

  -- Global lock order: peek subject_id -> subject lock (24402) BEFORE checkout_sessions
  SELECT v.subject_id INTO v_subject
  FROM buyu_rewards.reward_user_vouchers v
  WHERE v.reserved_checkout_id = p_checkout_session_id
     OR v.used_checkout_id = p_checkout_session_id
  LIMIT 1;
  IF v_subject IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_subject::text, 24402));
  END IF;

  SELECT * INTO v_session
  FROM public.checkout_sessions cs
  WHERE cs.id = p_checkout_session_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_FOUND' USING ERRCODE = '22023';
  END IF;

  IF v_session.transaction_ref IS DISTINCT FROM v_orig_ref
     OR v_session.total_paid_sen IS DISTINCT FROM p_expected_amount_sen THEN
    RAISE EXCEPTION 'LATE_PAYMENT_EVIDENCE_MISMATCH' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_existing
  FROM buyu_rewards.reward_late_payment_resolutions r
  WHERE r.checkout_session_id = v_session.id
  FOR UPDATE;
  IF FOUND THEN
    IF v_existing.resolution_type = p_resolution_type
       AND v_existing.original_transaction_ref = v_orig_ref
       AND v_existing.expected_amount_sen = p_expected_amount_sen
       AND v_existing.execution_ref = v_exec_ref THEN
      RETURN v_existing.checkout_session_id;
    END IF;
    RAISE EXCEPTION 'LATE_PAYMENT_EVIDENCE_CONFLICT' USING ERRCODE = '55000';
  END IF;

  IF p_resolution_type = 'refunded_late_payment' THEN
    IF v_session.payment_status <> 'late_payment_review'
       OR v_session.status NOT IN ('expired', 'cancelled')
       OR v_exec_ref NOT LIKE 'SIM-LATE-RFD-%' THEN
      RAISE EXCEPTION 'INVALID_LATE_PAYMENT_REFUND_EVIDENCE' USING ERRCODE = '55000';
    END IF;
  ELSE
    IF v_session.status <> 'paid'
       OR v_session.payment_status <> 'paid'
       OR v_session.paid_at IS NULL
       OR v_exec_ref <> v_orig_ref THEN
      RAISE EXCEPTION 'INVALID_LATE_PAYMENT_SETTLEMENT_EVIDENCE' USING ERRCODE = '55000';
    END IF;
  END IF;

  INSERT INTO buyu_rewards.reward_late_payment_resolutions (
    checkout_session_id, resolution_type, original_transaction_ref,
    expected_amount_sen, execution_ref, provider_checked_at, recorded_at, evidence
  ) VALUES (
    v_session.id, p_resolution_type, v_orig_ref,
    p_expected_amount_sen, v_exec_ref, p_provider_checked_at, v_now, p_evidence
  );

  RETURN v_session.id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_late_payment_resolution_evidence_atomic(uuid, text, text, integer, text, timestamptz, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_late_payment_resolution_evidence_atomic(uuid, text, text, integer, text, timestamptz, jsonb)
  TO service_role;

-- Complete late-payment resolution for a reserved coupon (active admin only).
-- Requires durable service_role-recorded execution evidence linked to exact checkout, transaction_ref, and amount.
CREATE FUNCTION public.admin_resolve_late_payment_coupon_atomic(
  p_checkout_session_id uuid,
  p_resolution text,
  p_reason text,
  p_evidence jsonb DEFAULT '{}'::jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor uuid := buyu_rewards.require_campaign_admin();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_session public.checkout_sessions;
  v_res buyu_rewards.reward_late_payment_resolutions;
  v_subject uuid;
  v_voucher buyu_rewards.reward_user_vouchers;
  v_now timestamptz;
  v_outcome text;
  v_audit_id bigint;
BEGIN
  IF p_checkout_session_id IS NULL
    OR p_resolution NOT IN ('refunded_late_payment', 'accepted_settlement')
    OR length(v_reason) NOT BETWEEN 1 AND 500
    OR p_evidence IS NULL OR jsonb_typeof(p_evidence) <> 'object' THEN
    RAISE EXCEPTION 'Invalid late-payment coupon resolution parameters' USING ERRCODE = '22023';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Late-payment resolution requires READ COMMITTED' USING ERRCODE = '25001';
  END IF;

  -- Global lock order: peek subject_id -> subject lock (24402) BEFORE checkout_sessions -> voucher FOR UPDATE
  SELECT v.subject_id INTO v_subject
  FROM buyu_rewards.reward_user_vouchers v
  WHERE v.reserved_checkout_id = p_checkout_session_id
     OR v.used_checkout_id = p_checkout_session_id
  LIMIT 1;
  IF v_subject IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_subject::text, 24402));
  END IF;

  SELECT * INTO v_session
  FROM public.checkout_sessions cs
  WHERE cs.id = p_checkout_session_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_FOUND' USING ERRCODE = '22023';
  END IF;

  -- Require durable trusted execution evidence linked to exact checkout, transaction_ref, and expected amount
  SELECT * INTO v_res
  FROM buyu_rewards.reward_late_payment_resolutions r
  WHERE r.checkout_session_id = v_session.id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LATE_PAYMENT_EVIDENCE_REQUIRED' USING ERRCODE = '55000';
  END IF;

  IF v_res.resolution_type IS DISTINCT FROM p_resolution
     OR v_res.original_transaction_ref IS DISTINCT FROM v_session.transaction_ref
     OR v_res.expected_amount_sen IS DISTINCT FROM v_session.total_paid_sen THEN
    RAISE EXCEPTION 'LATE_PAYMENT_EVIDENCE_MISMATCH' USING ERRCODE = '55000';
  END IF;

  IF v_res.coupon_resolved_at IS NOT NULL THEN
    RETURN v_res.coupon_outcome;
  END IF;

  IF v_subject IS NULL THEN
    SELECT v.subject_id INTO v_subject
    FROM buyu_rewards.reward_user_vouchers v
    WHERE v.reserved_checkout_id = v_session.id;
    IF NOT FOUND THEN
      IF p_resolution = 'accepted_settlement' AND EXISTS (
        SELECT 1 FROM buyu_rewards.reward_user_vouchers v
        WHERE v.used_checkout_id = v_session.id AND v.status = 'used'
      ) THEN
        RETURN 'already_consumed';
      END IF;
      RETURN 'no_reserved_voucher';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_subject::text, 24402));
  END IF;

  SELECT * INTO v_voucher
  FROM buyu_rewards.reward_user_vouchers v
  WHERE v.reserved_checkout_id = v_session.id
  FOR UPDATE;

  IF NOT FOUND OR v_voucher.subject_id IS DISTINCT FROM v_subject OR v_voucher.status <> 'reserved' THEN
    IF p_resolution = 'accepted_settlement' AND EXISTS (
      SELECT 1 FROM buyu_rewards.reward_user_vouchers v
      WHERE v.used_checkout_id = v_session.id AND v.status = 'used'
    ) THEN
      RETURN 'already_consumed';
    END IF;
    RETURN 'no_reserved_voucher';
  END IF;

  v_now := clock_timestamp();

  IF p_resolution = 'accepted_settlement' THEN
    IF v_session.status <> 'paid' OR v_session.payment_status <> 'paid' OR v_session.paid_at IS NULL THEN
      RAISE EXCEPTION 'Late-payment checkout is not authoritatively settled as paid' USING ERRCODE = '55000';
    END IF;

    UPDATE buyu_rewards.reward_user_vouchers
    SET status = 'used',
        reserved_checkout_id = NULL,
        used_checkout_id = v_session.id,
        used_at = v_now,
        terminal_at = v_now,
        consumed_subsidy_sen = v_session.discount_sen
    WHERE id = v_voucher.id;
    v_outcome := 'consumed_after_settlement';
  ELSE
    IF v_session.payment_status <> 'late_payment_review'
      OR v_session.status NOT IN ('expired', 'cancelled') THEN
      RAISE EXCEPTION 'Checkout is not in unresolved late-payment review' USING ERRCODE = '55000';
    END IF;

    IF v_now < v_voucher.expires_at THEN
      UPDATE buyu_rewards.reward_user_vouchers
      SET status = 'available',
          reserved_checkout_id = NULL,
          reserved_at = NULL
      WHERE id = v_voucher.id;
      v_outcome := 'released_available';
    ELSE
      IF v_voucher.redemption_ledger_id IS NOT NULL THEN
        INSERT INTO buyu_rewards.reward_point_ledger
          (member_id, subject_id, event_type, points_delta, source_type, source_id, idempotency_key,
           rule_version, reverses_id, qualified_at, reason)
        SELECT v_voucher.owner_id, l.subject_id, 'reversal', -l.points_delta, l.source_type, l.source_id,
          'coupon:expiry:' || v_voucher.id, l.rule_version, l.id, v_now, 'Unused coupon expired after late-payment refund'
        FROM buyu_rewards.reward_point_ledger l
        WHERE l.id = v_voucher.redemption_ledger_id
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;

      UPDATE buyu_rewards.reward_user_vouchers
      SET status = 'expired',
          reserved_checkout_id = NULL,
          reserved_at = NULL,
          terminal_at = v_now,
          terminal_reason = 'Unused coupon expired after late-payment refund'
      WHERE id = v_voucher.id;
      v_outcome := 'expired_after_nonpayment';
    END IF;

    -- Resolve the late-payment financial review state so duplicate callbacks cannot reopen it
    UPDATE public.checkout_sessions
    SET payment_status = 'late_payment_refunded',
        updated_at = v_now
    WHERE id = v_session.id;

    INSERT INTO buyu_rewards.reward_coupon_nonpayment_evidence (
      voucher_id, checkout_session_id, outcome, evidence_type, bill_code, provider_checked_at, evidence
    ) VALUES (
      v_voucher.id, v_session.id, v_outcome, 'late_payment_refund_resolved',
      v_session.bill_code, v_res.provider_checked_at,
      jsonb_build_object(
        'execution_ref', v_res.execution_ref,
        'original_transaction_ref', v_res.original_transaction_ref,
        'expected_amount_sen', v_res.expected_amount_sen,
        'admin_notes', p_evidence
      )
    );
  END IF;

  v_audit_id := public.log_admin_audit_internal(
    v_actor, 'rewards_late_payment_coupon_resolved', 'reward_voucher', v_voucher.id, v_reason,
    jsonb_build_object(
      'checkout_session_id', v_session.id,
      'resolution', p_resolution,
      'outcome', v_outcome,
      'execution_ref', v_res.execution_ref,
      'original_transaction_ref', v_res.original_transaction_ref,
      'expected_amount_sen', v_res.expected_amount_sen
    )
  );

  UPDATE buyu_rewards.reward_late_payment_resolutions
  SET coupon_resolved_at = v_now,
      coupon_resolved_by = v_actor,
      coupon_outcome = v_outcome,
      audit_log_id = v_audit_id
  WHERE checkout_session_id = v_session.id;

  RETURN v_outcome;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_resolve_late_payment_coupon_atomic(uuid, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_resolve_late_payment_coupon_atomic(uuid, text, text, jsonb)
  TO authenticated;

-- -----------------------------------------------------------------------------
-- 11. Checkout & Admin Read RPCs (server-derived eligibility & subsidy reporting)
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.get_checkout_reward_coupons(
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
    'discounted_checkout', v_config.discounted_checkout,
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
        'eligible', (v_config.discounted_checkout IS TRUE AND v.elig_sen >= v.minimum_spend_sen AND v.discount_sen <= v.elig_sen),
        'ineligibility_reason', CASE
          WHEN v_config.discounted_checkout IS DISTINCT FROM true THEN 'Discounted checkout is currently unavailable.'
          WHEN v.elig_sen <= 0 THEN 'No eligible listing types in this checkout.'
          WHEN v.elig_sen < v.minimum_spend_sen THEN
            'Requires RM ' || to_char(v.minimum_spend_sen / 100.0, 'FM999999990.00') || ' eligible spend (currently RM ' || to_char(v.elig_sen / 100.0, 'FM999999990.00') || ').'
          WHEN v.discount_sen > v.elig_sen THEN 'Coupon discount exceeds eligible merchandise subtotal.'
          ELSE NULL
        END
      ) ORDER BY
        (v_config.discounted_checkout IS TRUE AND v.elig_sen >= v.minimum_spend_sen AND v.discount_sen <= v.elig_sen) DESC,
        v.discount_sen DESC, v.expires_at ASC, v.id ASC)
      FROM (
        SELECT rv.*,
          (CASE WHEN 'pre_loved' = ANY(rv.eligible_listing_types) THEN v_pre_loved_sen ELSE 0 END
           + CASE WHEN 'business' = ANY(rv.eligible_listing_types) THEN v_business_sen ELSE 0 END
           + CASE WHEN 'service' = ANY(rv.eligible_listing_types) THEN v_service_sen ELSE 0 END) AS elig_sen
        FROM buyu_rewards.reward_user_vouchers rv
        WHERE rv.subject_id = v_subject
          AND rv.owner_id = v_uid
          AND rv.status = 'available'
          AND rv.expires_at > v_now
      ) v
      JOIN buyu_rewards.reward_voucher_campaigns c ON c.id = v.campaign_id
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_checkout_reward_coupons(uuid[], uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_checkout_reward_coupons(uuid[], uuid) TO authenticated;

CREATE FUNCTION public.admin_reward_subsidy_report()
RETURNS TABLE (
  campaign_id uuid,
  campaign_name text,
  status text,
  budget_sen bigint,
  outstanding_sen bigint,
  gross_consumed_sen bigint,
  recovered_subsidy_sen bigint,
  net_subsidy_cost_sen bigint,
  uncommitted_sen bigint,
  replacements_issued bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  PERFORM buyu_rewards.require_campaign_admin();
  RETURN QUERY
  SELECT
    c.id,
    c.name,
    c.status,
    c.budget_sen,
    u.outstanding_sen,
    u.gross_consumed_sen,
    coalesce(rec.recovered_sen, 0)::bigint AS recovered_subsidy_sen,
    (u.gross_consumed_sen - coalesce(rec.recovered_sen, 0))::bigint AS net_subsidy_cost_sen,
    (c.budget_sen - u.outstanding_sen - u.gross_consumed_sen)::bigint AS uncommitted_sen,
    coalesce(rep.replacements_issued, 0)::bigint
  FROM buyu_rewards.reward_voucher_campaigns c
  CROSS JOIN LATERAL buyu_rewards.campaign_usage(c.id) u
  LEFT JOIN (
    SELECT r.campaign_id, sum(r.recovered_sen) AS recovered_sen
    FROM buyu_rewards.reward_subsidy_recoveries r
    GROUP BY r.campaign_id
  ) rec ON rec.campaign_id = c.id
  LEFT JOIN (
    SELECT v.campaign_id, count(*) AS replacements_issued
    FROM buyu_rewards.reward_voucher_replacements rep_row
    JOIN buyu_rewards.reward_user_vouchers v ON v.id = rep_row.replacement_voucher_id
    GROUP BY v.campaign_id
  ) rep ON rep.campaign_id = c.id
  ORDER BY c.created_at DESC, c.id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reward_subsidy_report() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_reward_subsidy_report() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_reward_audit(p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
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
      FROM public.admin_audit_logs a
      WHERE a.action IN (
        'rewards_campaign_saved', 'rewards_points_adjusted',
        'rewards_coupon_replaced', 'rewards_late_payment_coupon_resolved'
      )
      ORDER BY a.created_at DESC, a.id DESC LIMIT 13 OFFSET p_offset
    ) a), '[]'::jsonb));
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reward_audit(integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_reward_audit(integer) TO authenticated;

REVOKE ALL ON FUNCTION
  buyu_rewards.guard_late_payment_resolution(),
  buyu_rewards.guard_subsidy_recovery(),
  buyu_rewards.calculate_coupon_refund_split(integer, integer, integer),
  buyu_rewards.reserve_and_allocate_checkout_voucher(uuid, uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;
-- END R05 MIGRATION BODY

\ir rewards-r04-r05.hosted.catalog.sql
ROLLBACK;