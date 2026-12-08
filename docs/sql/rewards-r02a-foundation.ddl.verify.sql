-- Buy-U Website (duwwlcpdidrxkixvflag). Separate execution approval required.
-- Use one psql connection, with -X -v ON_ERROR_STOP=1 -f <this file>.
-- STOP on any error. Reconnect for the separate read-only cleanup check.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '15s';
SET LOCAL idle_in_transaction_session_timeout = '10s';
SET LOCAL transaction_timeout = '30s';
SET LOCAL application_name = 'buyu-r02a-ddl-verifier';

DO $safety$
BEGIN
  IF current_setting('server_version_num')::integer < 170000
    OR current_setting('server_version_num')::integer >= 180000 THEN
    RAISE EXCEPTION 'R02A hosted verifier requires the reviewed PostgreSQL 17 target';
  END IF;
  IF current_user <> 'postgres' OR current_database() <> 'postgres' THEN
    RAISE EXCEPTION 'R02A hosted verifier requires the reviewed project owner connection';
  END IF;
  IF pg_catalog.to_regnamespace('buyu_rewards') IS NOT NULL OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.profiles'::regclass
      AND attname = 'reward_subject_id' AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'R02A hosted verifier requires an untouched baseline';
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job_run_details
      WHERE end_time IS NULL AND status IN ('running','starting','connecting','sending')) THEN
    RAISE EXCEPTION 'R02A hosted verifier requires a quiet window without active cron jobs';
  END IF;
END
$safety$;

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

DO $verify$
DECLARE
  private_schema oid := 'buyu_rewards'::regnamespace;
  ledger regclass := 'buyu_rewards.reward_point_ledger'::regclass;
  campaigns regclass := 'buyu_rewards.reward_voucher_campaigns'::regclass;
  vouchers regclass := 'buyu_rewards.reward_user_vouchers'::regclass;
  profiles regclass := 'public.profiles'::regclass;
  rewards_tables oid[] := ARRAY[ledger::oid, campaigns::oid, vouchers::oid];
  profile_subject smallint;
  failure text;
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_class
      WHERE relnamespace = private_schema AND relkind IN ('r','p')) <> 3
    OR (SELECT count(*) FROM pg_catalog.pg_class
        WHERE oid = ANY(rewards_tables) AND relkind = 'r' AND relrowsecurity) <> 3
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid = ANY(rewards_tables)) THEN
    RAISE EXCEPTION 'R02A expected three private RLS tables and no access policies';
  END IF;

  SELECT string_agg(e.relation || '.' || e.column_name, ', ') INTO failure
  FROM (VALUES
    ('public.profiles', 'reward_subject_id', 'uuid', true),
    ('buyu_rewards.reward_point_ledger', 'id', 'uuid', true),
    ('buyu_rewards.reward_point_ledger', 'member_id', 'uuid', false),
    ('buyu_rewards.reward_point_ledger', 'subject_id', 'uuid', true),
    ('buyu_rewards.reward_point_ledger', 'event_type', 'text', true),
    ('buyu_rewards.reward_point_ledger', 'points_delta', 'bigint', true),
    ('buyu_rewards.reward_point_ledger', 'source_type', 'text', true),
    ('buyu_rewards.reward_point_ledger', 'source_id', 'uuid', true),
    ('buyu_rewards.reward_point_ledger', 'idempotency_key', 'text', true),
    ('buyu_rewards.reward_point_ledger', 'rule_version', 'integer', true),
    ('buyu_rewards.reward_point_ledger', 'reverses_id', 'uuid', false),
    ('buyu_rewards.reward_point_ledger', 'requalifies_after_id', 'uuid', false),
    ('buyu_rewards.reward_point_ledger', 'qualified_at', 'timestamp with time zone', true),
    ('buyu_rewards.reward_point_ledger', 'earning_date_myt', 'date', false),
    ('buyu_rewards.reward_point_ledger', 'created_at', 'timestamp with time zone', true),
    ('buyu_rewards.reward_point_ledger', 'reason', 'text', false),
    ('buyu_rewards.reward_point_ledger', 'audit_log_id', 'bigint', false),
    ('buyu_rewards.reward_voucher_campaigns', 'id', 'uuid', true),
    ('buyu_rewards.reward_voucher_campaigns', 'name', 'text', true),
    ('buyu_rewards.reward_voucher_campaigns', 'description', 'text', true),
    ('buyu_rewards.reward_voucher_campaigns', 'discount_sen', 'integer', true),
    ('buyu_rewards.reward_voucher_campaigns', 'minimum_spend_sen', 'integer', true),
    ('buyu_rewards.reward_voucher_campaigns', 'points_cost', 'bigint', true),
    ('buyu_rewards.reward_voucher_campaigns', 'issuance_limit', 'integer', true),
    ('buyu_rewards.reward_voucher_campaigns', 'per_account_limit', 'integer', true),
    ('buyu_rewards.reward_voucher_campaigns', 'budget_sen', 'bigint', true),
    ('buyu_rewards.reward_voucher_campaigns', 'starts_at', 'timestamp with time zone', true),
    ('buyu_rewards.reward_voucher_campaigns', 'ends_at', 'timestamp with time zone', true),
    ('buyu_rewards.reward_voucher_campaigns', 'validity_days', 'smallint', true),
    ('buyu_rewards.reward_voucher_campaigns', 'eligible_listing_types', 'text[]', true),
    ('buyu_rewards.reward_voucher_campaigns', 'status', 'text', true),
    ('buyu_rewards.reward_voucher_campaigns', 'created_at', 'timestamp with time zone', true),
    ('buyu_rewards.reward_voucher_campaigns', 'updated_at', 'timestamp with time zone', true),
    ('buyu_rewards.reward_voucher_campaigns', 'created_audit_log_id', 'bigint', false),
    ('buyu_rewards.reward_voucher_campaigns', 'updated_audit_log_id', 'bigint', false),
    ('buyu_rewards.reward_user_vouchers', 'id', 'uuid', true),
    ('buyu_rewards.reward_user_vouchers', 'owner_id', 'uuid', false),
    ('buyu_rewards.reward_user_vouchers', 'subject_id', 'uuid', true),
    ('buyu_rewards.reward_user_vouchers', 'campaign_id', 'uuid', true),
    ('buyu_rewards.reward_user_vouchers', 'redemption_ledger_id', 'uuid', false),
    ('buyu_rewards.reward_user_vouchers', 'issuance_request_key', 'uuid', true),
    ('buyu_rewards.reward_user_vouchers', 'status', 'text', true),
    ('buyu_rewards.reward_user_vouchers', 'discount_sen', 'integer', true),
    ('buyu_rewards.reward_user_vouchers', 'minimum_spend_sen', 'integer', true),
    ('buyu_rewards.reward_user_vouchers', 'points_cost', 'bigint', true),
    ('buyu_rewards.reward_user_vouchers', 'eligible_listing_types', 'text[]', true),
    ('buyu_rewards.reward_user_vouchers', 'committed_subsidy_sen', 'integer', true),
    ('buyu_rewards.reward_user_vouchers', 'consumed_subsidy_sen', 'integer', true),
    ('buyu_rewards.reward_user_vouchers', 'reserved_checkout_id', 'uuid', false),
    ('buyu_rewards.reward_user_vouchers', 'used_checkout_id', 'uuid', false),
    ('buyu_rewards.reward_user_vouchers', 'issued_at', 'timestamp with time zone', true),
    ('buyu_rewards.reward_user_vouchers', 'reserved_at', 'timestamp with time zone', false),
    ('buyu_rewards.reward_user_vouchers', 'used_at', 'timestamp with time zone', false),
    ('buyu_rewards.reward_user_vouchers', 'expires_at', 'timestamp with time zone', true),
    ('buyu_rewards.reward_user_vouchers', 'terminal_at', 'timestamp with time zone', false),
    ('buyu_rewards.reward_user_vouchers', 'terminal_reason', 'text', false),
    ('buyu_rewards.reward_user_vouchers', 'audit_log_id', 'bigint', false)
  ) AS e(relation, column_name, data_type, required)
  LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = e.relation::regclass
    AND a.attname = e.column_name AND a.attnum > 0 AND NOT a.attisdropped
  WHERE pg_catalog.format_type(a.atttypid, a.atttypmod) IS DISTINCT FROM e.data_type
    OR a.attnotnull IS DISTINCT FROM e.required;
  IF failure IS NOT NULL OR (SELECT count(*) FROM pg_catalog.pg_attribute
      WHERE attrelid = ANY(rewards_tables) AND attnum > 0 AND NOT attisdropped) <> 56 THEN
    RAISE EXCEPTION 'R02A column definitions differ: %', coalesce(failure, 'unexpected column count');
  END IF;

  SELECT attnum INTO STRICT profile_subject FROM pg_catalog.pg_attribute
  WHERE attrelid = profiles AND attname = 'reward_subject_id' AND NOT attisdropped AND NOT atthasdef;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_attrdef d ON (d.adrelid, d.adnum) = (a.attrelid, a.attnum)
    WHERE a.attrelid = ledger AND a.attname = 'earning_date_myt' AND a.attgenerated = 's'
      AND pg_catalog.pg_get_expr(d.adbin, d.adrelid) LIKE '%qualified_at%Asia/Kuala_Lumpur%'
  ) THEN
    RAISE EXCEPTION 'R02A stored MYT earning date missing';
  END IF;

  SELECT string_agg(e.relation::text, ', ') INTO failure
  FROM (VALUES (ledger, 8, 4), (campaigns, 12, 2), (vouchers, 13, 6))
    AS e(relation, check_count, fk_count)
  WHERE (SELECT count(*) FROM pg_catalog.pg_constraint
         WHERE conrelid = e.relation AND contype = 'c' AND convalidated) <> e.check_count
     OR (SELECT count(*) FROM pg_catalog.pg_constraint
         WHERE conrelid = e.relation AND contype = 'f' AND convalidated) <> e.fk_count;
  IF failure IS NOT NULL THEN
    RAISE EXCEPTION 'R02A validated check or foreign-key count differs: %', failure;
  END IF;

  SELECT string_agg(e.definition, ', ') INTO failure
  FROM (VALUES
    (profiles, 'UNIQUE (reward_subject_id)'), (profiles, 'UNIQUE (id, reward_subject_id)'),
    (ledger, 'PRIMARY KEY (id)'), (ledger, 'UNIQUE (idempotency_key)'),
    (ledger, 'UNIQUE (reverses_id)'), (ledger, 'UNIQUE (requalifies_after_id)'),
    (campaigns, 'PRIMARY KEY (id)'), (vouchers, 'PRIMARY KEY (id)'),
    (vouchers, 'UNIQUE (redemption_ledger_id)'), (vouchers, 'UNIQUE (reserved_checkout_id)'),
    (vouchers, 'UNIQUE (used_checkout_id)'), (vouchers, 'UNIQUE (subject_id, issuance_request_key)')
  ) AS e(relation, definition)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_index i ON i.indexrelid = c.conindid
    WHERE c.conrelid = e.relation AND c.contype IN ('p','u') AND c.convalidated
      AND i.indisvalid AND i.indisready AND pg_catalog.pg_get_constraintdef(c.oid) = e.definition
  );
  IF failure IS NOT NULL THEN RAISE EXCEPTION 'R02A missing key constraints: %', failure; END IF;

  -- Use catalog OIDs and attribute arrays so the SET NULL column list is checked explicitly.
  SELECT string_agg(e.relation::text || '.' || e.source[1], ', ') INTO failure
  FROM (VALUES
    (ledger, 'public.profiles'::regclass, ARRAY['member_id','subject_id'], ARRAY['id','reward_subject_id'], 'n', ARRAY['member_id']),
    (ledger, ledger, ARRAY['reverses_id'], ARRAY['id'], 'r', NULL::text[]),
    (ledger, ledger, ARRAY['requalifies_after_id'], ARRAY['id'], 'r', NULL::text[]),
    (ledger, 'public.admin_audit_logs'::regclass, ARRAY['audit_log_id'], ARRAY['id'], 'r', NULL::text[]),
    (campaigns, 'public.admin_audit_logs'::regclass, ARRAY['created_audit_log_id'], ARRAY['id'], 'r', NULL::text[]),
    (campaigns, 'public.admin_audit_logs'::regclass, ARRAY['updated_audit_log_id'], ARRAY['id'], 'r', NULL::text[]),
    (vouchers, 'public.profiles'::regclass, ARRAY['owner_id','subject_id'], ARRAY['id','reward_subject_id'], 'n', ARRAY['owner_id']),
    (vouchers, campaigns, ARRAY['campaign_id'], ARRAY['id'], 'r', NULL::text[]),
    (vouchers, ledger, ARRAY['redemption_ledger_id'], ARRAY['id'], 'r', NULL::text[]),
    (vouchers, 'public.checkout_sessions'::regclass, ARRAY['reserved_checkout_id'], ARRAY['id'], 'r', NULL::text[]),
    (vouchers, 'public.checkout_sessions'::regclass, ARRAY['used_checkout_id'], ARRAY['id'], 'r', NULL::text[]),
    (vouchers, 'public.admin_audit_logs'::regclass, ARRAY['audit_log_id'], ARRAY['id'], 'r', NULL::text[])
  ) AS e(relation, parent, source, target, delete_action, null_columns)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.conrelid = e.relation AND c.confrelid = e.parent
      AND c.contype = 'f' AND c.convalidated AND c.confdeltype::text = e.delete_action
      AND ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.num ORDER BY k.pos) = e.source
      AND ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.num ORDER BY k.pos) = e.target
      AND array_length(c.confdelsetcols, 1) IS NOT DISTINCT FROM array_length(e.null_columns, 1)
      AND (e.null_columns IS NULL OR ARRAY(SELECT a.attname::text FROM unnest(c.confdelsetcols) WITH ORDINALITY k(num,pos)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.num ORDER BY k.pos) = e.null_columns)
  );
  IF failure IS NOT NULL THEN RAISE EXCEPTION 'R02A foreign key definitions differ: %', failure; END IF;

  SELECT string_agg(e.index_name, ', ') INTO failure
  FROM (VALUES
    (ledger, 'reward_initial_award_idx', true, '%(event_type, source_id)%requalifies_after_id IS NULL%'),
    (ledger, 'reward_ledger_member_idx', false, '%(member_id, created_at DESC, id)%'),
    (ledger, 'reward_ledger_subject_idx', false, '%(subject_id, created_at DESC, id)%'),
    (ledger, 'reward_ledger_source_idx', false, '%(source_type, source_id)%'),
    (ledger, 'reward_ledger_daily_idx', false, '%(subject_id, earning_date_myt, event_type, qualified_at, source_id)%WHERE%'),
    (campaigns, 'reward_campaign_window_idx', false, '%(status, starts_at, ends_at)%'),
    (vouchers, 'reward_voucher_owner_idx', false, '%(owner_id, subject_id)%'),
    (vouchers, 'reward_voucher_wallet_idx', false, '%(subject_id, status, expires_at)%'),
    (vouchers, 'reward_voucher_campaign_idx', false, '%(campaign_id, subject_id, status)%'),
    (vouchers, 'reward_voucher_checkout_idx', true, '%COALESCE(reserved_checkout_id, used_checkout_id)%WHERE%')
  ) AS e(relation, index_name, unique_index, definition_pattern)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
    WHERE i.indrelid = e.relation AND c.relname = e.index_name AND i.indisvalid AND i.indisready
      AND i.indisunique = e.unique_index AND pg_catalog.pg_get_indexdef(i.indexrelid) LIKE e.definition_pattern
  );
  IF failure IS NOT NULL THEN RAISE EXCEPTION 'R02A indexes differ: %', failure; END IF;

  SELECT string_agg(e.trigger_name, ', ') INTO failure
  FROM (VALUES
    (profiles, 'rewards_guard_profile_subject', 'guard_profile_subject', 23),
    (ledger, 'rewards_guard_ledger', 'guard_ledger', 15),
    (ledger, 'rewards_guard_ledger_detachment', 'guard_ledger', 17),
    (vouchers, 'rewards_guard_voucher', 'guard_voucher', 31),
    (ledger, 'rewards_activation_gate', 'guard_activation', 7),
    (vouchers, 'rewards_activation_gate', 'guard_activation', 23)
  ) AS e(relation, trigger_name, handler, trigger_type)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgrelid = e.relation AND t.tgname = e.trigger_name AND t.tgtype = e.trigger_type
      AND NOT t.tgisinternal AND t.tgenabled = 'O' AND p.pronamespace = private_schema AND p.proname = e.handler
  );
  IF failure IS NOT NULL THEN RAISE EXCEPTION 'R02A triggers differ: %', failure; END IF;

  IF (SELECT count(*) FROM pg_catalog.pg_proc WHERE pronamespace = private_schema) <> 5
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = private_schema
      AND (prosecdef OR NOT coalesce(proconfig @> ARRAY['search_path=pg_catalog'], false))) THEN
    RAISE EXCEPTION 'R02A helper signatures, invoker mode or search path differ';
  END IF;

  -- PUBLIC uses grantee OID 0. Test raw defaults and effective grants through role inheritance.
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_namespace n
      CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) a
      WHERE n.oid = private_schema AND a.grantee = 0
    UNION ALL SELECT 1 FROM pg_catalog.pg_class c
      CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))) a
      WHERE c.oid = ANY(rewards_tables) AND a.grantee = 0
    UNION ALL SELECT 1 FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
      WHERE p.pronamespace = private_schema AND a.grantee = 0
  ) OR EXISTS (
    SELECT 1 FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(role_name)
    WHERE pg_catalog.has_schema_privilege(r.role_name, private_schema, 'USAGE,CREATE')
      OR EXISTS (SELECT 1 FROM unnest(rewards_tables) AS t(rel)
        WHERE pg_catalog.has_table_privilege(r.role_name, t.rel, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          OR pg_catalog.has_any_column_privilege(r.role_name, t.rel, 'SELECT,INSERT,UPDATE,REFERENCES'))
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.pronamespace = private_schema
        AND pg_catalog.has_function_privilege(r.role_name, p.oid, 'EXECUTE'))
  ) OR pg_catalog.has_column_privilege('authenticated', profiles, profile_subject, 'UPDATE')
    OR NOT pg_catalog.has_column_privilege('authenticated', profiles, 'display_name', 'UPDATE')
    OR NOT pg_catalog.has_table_privilege('authenticated', profiles, 'SELECT') THEN
    RAISE EXCEPTION 'R02A private privileges or existing profile grants differ';
  END IF;

  IF pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL
    OR (SELECT count(*) FROM buyu_rewards.policy()) <> 1
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.policy()
      WHERE rule_version = 1 AND points_capture IS FALSE AND coupon_issuance IS FALSE
        AND discounted_checkout IS FALSE AND points_cutoff IS NULL) THEN
    RAISE EXCEPTION 'R02A expected all policy controls disabled with no activation anchor';
  END IF;
END
$verify$;

SELECT 'R02A DDL assertions passed. Verify rollback from a fresh session.' AS result;
ROLLBACK;
