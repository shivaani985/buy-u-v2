-- Buy-U Rewards R02A. Fresh, atomic installation. Review before applying.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- BEGIN MIGRATION BODY
DO $preflight$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (VALUES ('profiles', 'id', 'uuid'), ('checkout_sessions', 'id', 'uuid'),
      ('checkout_sessions', 'buyer_id', 'uuid'), ('admin_audit_logs', 'id', 'bigint'))
      AS required(rel, col, type_name)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = pg_catalog.to_regclass('public.' || required.rel)
        AND a.attname = required.col AND a.attnum > 0 AND NOT a.attisdropped
        AND pg_catalog.format_type(a.atttypid, a.atttypmod) = required.type_name
    )
  ) THEN
    RAISE EXCEPTION 'R02A requires the Buy-U profile, checkout and admin audit schema';
  END IF;
END
$preflight$;

CREATE SCHEMA buyu_rewards;
REVOKE ALL ON SCHEMA buyu_rewards FROM PUBLIC, anon, authenticated, service_role;

-- The volatile default backfills without firing existing profile UPDATE triggers.
ALTER TABLE public.profiles
  ADD COLUMN reward_subject_id uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  ADD CONSTRAINT profiles_reward_subject_id_key UNIQUE (reward_subject_id),
  ADD CONSTRAINT profiles_reward_member_subject_key UNIQUE (id, reward_subject_id);
ALTER TABLE public.profiles ALTER COLUMN reward_subject_id DROP DEFAULT;

CREATE FUNCTION buyu_rewards.guard_profile_subject()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.reward_subject_id := pg_catalog.gen_random_uuid();
  ELSIF NEW.reward_subject_id IS DISTINCT FROM OLD.reward_subject_id THEN
    RAISE EXCEPTION 'Rewards subject is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER rewards_guard_profile_subject
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION buyu_rewards.guard_profile_subject();

CREATE FUNCTION buyu_rewards.policy()
RETURNS TABLE (
  rule_version integer, points_capture boolean, coupon_issuance boolean,
  discounted_checkout boolean, points_cutoff timestamptz
)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  capture_enabled constant boolean := false;
  issuance_enabled constant boolean := false;
  checkout_enabled constant boolean := false;
  sandbox_verified constant boolean := false;
  cutoff timestamptz;
BEGIN
  -- First activation must CREATE this private one-row view in a separate reviewed
  -- migration. Ordinary pause/resume edits only the flags, never the anchor.
  IF pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL THEN
    EXECUTE 'SELECT cutoff FROM buyu_rewards.initial_points_activation' INTO STRICT cutoff;
    IF NOT pg_catalog.isfinite(cutoff) OR cutoff > statement_timestamp() THEN
      cutoff := NULL;
    END IF;
  END IF;
  RETURN QUERY SELECT 1, capture_enabled AND cutoff IS NOT NULL, issuance_enabled,
    checkout_enabled AND sandbox_verified, cutoff;
END;
$$;

CREATE TABLE buyu_rewards.reward_point_ledger (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  member_id uuid,
  subject_id uuid NOT NULL,
  event_type text NOT NULL,
  points_delta bigint NOT NULL CHECK (points_delta BETWEEN -2147483647 AND 2147483647 AND points_delta <> 0),
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  idempotency_key text NOT NULL UNIQUE CHECK (length(btrim(idempotency_key)) BETWEEN 1 AND 200),
  rule_version integer NOT NULL CHECK (rule_version > 0),
  reverses_id uuid UNIQUE REFERENCES buyu_rewards.reward_point_ledger(id) ON DELETE RESTRICT,
  requalifies_after_id uuid UNIQUE REFERENCES buyu_rewards.reward_point_ledger(id) ON DELETE RESTRICT,
  qualified_at timestamptz NOT NULL CHECK (isfinite(qualified_at)),
  earning_date_myt date GENERATED ALWAYS AS ((qualified_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date) STORED,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  reason text CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  audit_log_id bigint REFERENCES public.admin_audit_logs(id) ON DELETE RESTRICT,
  FOREIGN KEY (member_id, subject_id)
    REFERENCES public.profiles(id, reward_subject_id) ON DELETE SET NULL (member_id),
  CHECK (
    (event_type = 'verification' AND source_type = 'subject' AND source_id = subject_id AND points_delta > 0)
    OR (event_type = 'buyer_earned' AND source_type = 'checkout' AND points_delta > 0)
    OR (event_type = 'seller_earned' AND source_type = 'order' AND points_delta > 0)
    OR (event_type = 'voucher_redeemed' AND source_type = 'voucher' AND points_delta < 0)
    OR (event_type = 'reversal' AND source_type IN ('subject', 'checkout', 'order', 'voucher', 'admin') AND reason IS NOT NULL)
    OR (event_type = 'admin_adjustment' AND source_type = 'admin' AND reason IS NOT NULL AND audit_log_id IS NOT NULL)
  ),
  CHECK ((event_type = 'reversal') = (reverses_id IS NOT NULL)),
  CHECK (requalifies_after_id IS NULL OR event_type IN ('buyer_earned', 'seller_earned'))
);

CREATE UNIQUE INDEX reward_initial_award_idx ON buyu_rewards.reward_point_ledger (event_type, source_id)
  WHERE event_type IN ('verification', 'buyer_earned', 'seller_earned') AND requalifies_after_id IS NULL;
CREATE INDEX reward_ledger_member_idx ON buyu_rewards.reward_point_ledger (member_id, created_at DESC, id);
CREATE INDEX reward_ledger_subject_idx ON buyu_rewards.reward_point_ledger (subject_id, created_at DESC, id);
CREATE INDEX reward_ledger_source_idx ON buyu_rewards.reward_point_ledger (source_type, source_id);
CREATE INDEX reward_ledger_daily_idx ON buyu_rewards.reward_point_ledger (subject_id, earning_date_myt, event_type, qualified_at, source_id)
  WHERE event_type IN ('buyer_earned', 'seller_earned');

CREATE TABLE buyu_rewards.reward_voucher_campaigns (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL CHECK (length(description) <= 2000),
  discount_sen integer NOT NULL CHECK (discount_sen > 0),
  minimum_spend_sen integer NOT NULL CHECK (minimum_spend_sen >= discount_sen),
  points_cost bigint NOT NULL CHECK (points_cost BETWEEN 0 AND 2147483647),
  issuance_limit integer NOT NULL CHECK (issuance_limit > 0),
  per_account_limit integer NOT NULL CHECK (per_account_limit BETWEEN 1 AND issuance_limit),
  budget_sen bigint NOT NULL CHECK (budget_sen >= discount_sen),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  validity_days smallint NOT NULL CHECK (validity_days BETWEEN 1 AND 30),
  eligible_listing_types text[] NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'active', 'paused', 'ended')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  created_audit_log_id bigint REFERENCES public.admin_audit_logs(id) ON DELETE RESTRICT,
  updated_audit_log_id bigint REFERENCES public.admin_audit_logs(id) ON DELETE RESTRICT,
  CHECK (isfinite(starts_at) AND isfinite(ends_at) AND starts_at < ends_at),
  -- Food uses business kind in the stored listing schema.
  CHECK (array_ndims(eligible_listing_types) = 1 AND cardinality(eligible_listing_types) BETWEEN 1 AND 3
    AND eligible_listing_types <@ ARRAY['pre_loved', 'business', 'service']::text[])
);

CREATE INDEX reward_campaign_window_idx ON buyu_rewards.reward_voucher_campaigns (status, starts_at, ends_at);

CREATE TABLE buyu_rewards.reward_user_vouchers (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  owner_id uuid,
  subject_id uuid NOT NULL,
  campaign_id uuid NOT NULL REFERENCES buyu_rewards.reward_voucher_campaigns(id) ON DELETE RESTRICT,
  redemption_ledger_id uuid UNIQUE REFERENCES buyu_rewards.reward_point_ledger(id) ON DELETE RESTRICT,
  issuance_request_key uuid NOT NULL,
  status text NOT NULL DEFAULT 'available',
  -- Typed issued terms. Never derive existing voucher terms from mutable campaign fields.
  discount_sen integer NOT NULL CHECK (discount_sen > 0),
  minimum_spend_sen integer NOT NULL CHECK (minimum_spend_sen >= discount_sen),
  points_cost bigint NOT NULL CHECK (points_cost BETWEEN 0 AND 2147483647),
  eligible_listing_types text[] NOT NULL,
  committed_subsidy_sen integer NOT NULL CHECK (committed_subsidy_sen = discount_sen),
  consumed_subsidy_sen integer NOT NULL DEFAULT 0
    CHECK (consumed_subsidy_sen BETWEEN 0 AND committed_subsidy_sen),
  reserved_checkout_id uuid UNIQUE REFERENCES public.checkout_sessions(id) ON DELETE RESTRICT,
  used_checkout_id uuid UNIQUE REFERENCES public.checkout_sessions(id) ON DELETE RESTRICT,
  issued_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  reserved_at timestamptz,
  used_at timestamptz,
  expires_at timestamptz NOT NULL,
  terminal_at timestamptz,
  terminal_reason text CHECK (length(btrim(terminal_reason)) BETWEEN 1 AND 500),
  audit_log_id bigint REFERENCES public.admin_audit_logs(id) ON DELETE RESTRICT,
  FOREIGN KEY (owner_id, subject_id)
    REFERENCES public.profiles(id, reward_subject_id) ON DELETE SET NULL (owner_id),
  UNIQUE (subject_id, issuance_request_key),
  CHECK ((points_cost > 0) = (redemption_ledger_id IS NOT NULL)),
  CHECK (isfinite(issued_at) AND isfinite(expires_at) AND expires_at > issued_at
    AND expires_at <= issued_at + interval '720 hours'),
  CHECK (reserved_at IS NULL OR (reserved_at >= issued_at AND reserved_at < expires_at)),
  CHECK (used_at IS NULL OR (isfinite(used_at) AND used_at >= reserved_at)),
  CHECK (terminal_at IS NULL OR (isfinite(terminal_at) AND terminal_at >= issued_at)),
  CHECK (array_ndims(eligible_listing_types) = 1 AND cardinality(eligible_listing_types) BETWEEN 1 AND 3
    AND eligible_listing_types <@ ARRAY['pre_loved', 'business', 'service']::text[]),
  CHECK (
    (status = 'available' AND owner_id IS NOT NULL AND reserved_checkout_id IS NULL AND reserved_at IS NULL
      AND used_checkout_id IS NULL AND used_at IS NULL AND consumed_subsidy_sen = 0
      AND terminal_at IS NULL AND terminal_reason IS NULL)
    OR (status = 'reserved' AND owner_id IS NOT NULL AND reserved_checkout_id IS NOT NULL AND reserved_at IS NOT NULL
      AND used_checkout_id IS NULL AND used_at IS NULL AND consumed_subsidy_sen = 0
      AND terminal_at IS NULL AND terminal_reason IS NULL)
    OR (status = 'used' AND reserved_checkout_id IS NULL AND reserved_at IS NOT NULL
      AND used_checkout_id IS NOT NULL AND used_at IS NOT NULL AND consumed_subsidy_sen > 0
      AND terminal_at IS NOT NULL AND terminal_at = used_at AND terminal_reason IS NULL)
    OR (status IN ('expired', 'revoked') AND reserved_checkout_id IS NULL AND reserved_at IS NULL
      AND used_checkout_id IS NULL AND used_at IS NULL AND consumed_subsidy_sen = 0
      AND terminal_at IS NOT NULL AND terminal_reason IS NOT NULL
      AND (status <> 'expired' OR terminal_at >= expires_at)
      AND (status <> 'revoked' OR audit_log_id IS NOT NULL))
  )
);

CREATE INDEX reward_voucher_owner_idx ON buyu_rewards.reward_user_vouchers (owner_id, subject_id);
CREATE INDEX reward_voucher_wallet_idx ON buyu_rewards.reward_user_vouchers (subject_id, status, expires_at);
CREATE INDEX reward_voucher_campaign_idx ON buyu_rewards.reward_user_vouchers (campaign_id, subject_id, status);
CREATE UNIQUE INDEX reward_voucher_checkout_idx
  ON buyu_rewards.reward_user_vouchers ((COALESCE(reserved_checkout_id, used_checkout_id)))
  WHERE reserved_checkout_id IS NOT NULL OR used_checkout_id IS NOT NULL;

CREATE FUNCTION buyu_rewards.guard_ledger()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  original buyu_rewards.reward_point_ledger;
  prior_reversal buyu_rewards.reward_point_ledger;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Rewards ledger is append-only' USING ERRCODE = '23514';
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.member_id IS NULL OR NEW.member_id IS NOT NULL
      OR (to_jsonb(NEW) - 'member_id') IS DISTINCT FROM (to_jsonb(OLD) - 'member_id')
      OR EXISTS (SELECT 1 FROM public.profiles WHERE id = OLD.member_id) THEN
      RAISE EXCEPTION 'Rewards ledger is append-only' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.member_id IS NULL THEN
    RAISE EXCEPTION 'A linked member is required at ledger entry creation' USING ERRCODE = '23514';
  END IF;
  IF NEW.reverses_id IS NOT NULL THEN
    SELECT * INTO original FROM buyu_rewards.reward_point_ledger WHERE id = NEW.reverses_id;
    IF NOT FOUND OR original.event_type = 'reversal'
      OR (NEW.subject_id, NEW.source_type, NEW.source_id, NEW.points_delta)
         IS DISTINCT FROM (original.subject_id, original.source_type, original.source_id, -original.points_delta)
      OR NEW.qualified_at < original.qualified_at THEN
      RAISE EXCEPTION 'Invalid Rewards ledger reversal' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.requalifies_after_id IS NOT NULL THEN
    SELECT * INTO prior_reversal FROM buyu_rewards.reward_point_ledger WHERE id = NEW.requalifies_after_id;
    SELECT * INTO original FROM buyu_rewards.reward_point_ledger WHERE id = prior_reversal.reverses_id;
    IF NOT FOUND OR prior_reversal.event_type <> 'reversal'
      OR (NEW.subject_id, NEW.event_type, NEW.source_type, NEW.source_id)
         IS DISTINCT FROM (original.subject_id, original.event_type, original.source_type, original.source_id) THEN
      RAISE EXCEPTION 'Invalid Rewards ledger requalification' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER rewards_guard_ledger BEFORE INSERT OR DELETE
ON buyu_rewards.reward_point_ledger FOR EACH ROW EXECUTE FUNCTION buyu_rewards.guard_ledger();
CREATE TRIGGER rewards_guard_ledger_detachment AFTER UPDATE
ON buyu_rewards.reward_point_ledger FOR EACH ROW EXECUTE FUNCTION buyu_rewards.guard_ledger();

CREATE FUNCTION buyu_rewards.guard_voucher()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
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
$$;

CREATE TRIGGER rewards_guard_voucher BEFORE INSERT OR UPDATE OR DELETE
ON buyu_rewards.reward_user_vouchers FOR EACH ROW EXECUTE FUNCTION buyu_rewards.guard_voucher();

CREATE FUNCTION buyu_rewards.guard_activation()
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
    IF config.coupon_issuance IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Rewards coupon issuance is disabled' USING ERRCODE = '55000';
    END IF;
  ELSIF OLD.status = 'available' AND NEW.status = 'reserved'
    AND config.discounted_checkout IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Discounted checkout is disabled' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER rewards_activation_gate BEFORE INSERT ON buyu_rewards.reward_point_ledger
FOR EACH ROW EXECUTE FUNCTION buyu_rewards.guard_activation();
CREATE TRIGGER rewards_activation_gate BEFORE INSERT OR UPDATE ON buyu_rewards.reward_user_vouchers
FOR EACH ROW EXECUTE FUNCTION buyu_rewards.guard_activation();

ALTER TABLE buyu_rewards.reward_point_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE buyu_rewards.reward_voucher_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE buyu_rewards.reward_user_vouchers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA buyu_rewards FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA buyu_rewards FROM PUBLIC, anon, authenticated, service_role;
-- END MIGRATION BODY

COMMIT;
