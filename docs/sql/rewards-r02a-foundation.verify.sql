-- Buy-U Rewards R02A. For an authorised disposable database only.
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

-- Run on an authorised disposable Buy-U database only, using its schema owner.
-- Synthetic rows use no confirmation, provider RPC, bill, or external delivery.
DO $catalog$
BEGIN
  IF (SELECT count(*) FROM pg_class WHERE relnamespace = 'buyu_rewards'::regnamespace AND relkind = 'r') <> 3
    OR (SELECT count(*) FROM pg_class WHERE relnamespace = 'buyu_rewards'::regnamespace AND relrowsecurity) <> 3
    OR has_schema_privilege('service_role', 'buyu_rewards', 'USAGE')
    OR has_function_privilege('service_role', 'buyu_rewards.policy()', 'EXECUTE')
    OR EXISTS (SELECT 1 FROM buyu_rewards.policy()
        WHERE points_capture OR coupon_issuance OR discounted_checkout OR points_cutoff IS NOT NULL OR rule_version <> 1)
    OR (SELECT count(*) FROM buyu_rewards.policy()) <> 1
    OR EXISTS (SELECT 1 FROM public.profiles WHERE reward_subject_id IS NULL) THEN
    RAISE EXCEPTION 'R02A catalog or default policy mismatch';
  END IF;
END
$catalog$;

SAVEPOINT synthetic_fixtures;

CREATE FUNCTION pg_temp.expect_error(sql_text text, expected text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql_text;
  RAISE EXCEPTION 'Expected SQLSTATE % but statement succeeded: %', expected, sql_text;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE <> expected THEN RAISE; END IF;
END;
$$;

CREATE FUNCTION pg_temp.add_points(member uuid, subject uuid, event text, delta bigint,
  source text, source_key uuid, event_key text, reversal uuid DEFAULT NULL,
  requalification uuid DEFAULT NULL)
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO buyu_rewards.reward_point_ledger
    (member_id, subject_id, event_type, points_delta, source_type, source_id, idempotency_key,
      rule_version, reverses_id, requalifies_after_id, qualified_at, reason)
  VALUES (member, subject, event, delta, source, source_key, event_key,
    1, reversal, requalification, '2026-12-02T16:00:00Z', CASE WHEN reversal IS NOT NULL THEN 'Synthetic reversal' END)
  RETURNING id;
$$;

CREATE FUNCTION pg_temp.make_voucher(member uuid, subject uuid, campaign uuid, request_id uuid,
  initial_status text DEFAULT 'available')
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO buyu_rewards.reward_user_vouchers
    (owner_id, subject_id, campaign_id, issuance_request_key, status,
      discount_sen, minimum_spend_sen, points_cost, eligible_listing_types, committed_subsidy_sen, issued_at, expires_at)
  VALUES (member, subject, campaign, request_id, initial_status, 100, 500, 0, ARRAY['business'], 100,
    now(), now() + interval '24 hours')
  RETURNING id;
$$;

DO $integrity$
DECLARE
  member uuid := gen_random_uuid();
  other_member uuid := gen_random_uuid();
  subject uuid;
  other_subject uuid;
  checkout uuid := gen_random_uuid();
  unlinked_checkout uuid := gen_random_uuid();
  source_key uuid := checkout;
  campaign uuid;
  request_id uuid := gen_random_uuid();
  award uuid;
  reversal uuid;
  requalified_award uuid;
  voucher uuid;
  other_voucher uuid;
  third_voucher uuid;
BEGIN
  INSERT INTO auth.users (id,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,aud,role)
  SELECT uid, 'r02a-' || uid || '@ums.edu.my', 'unused-sql-fixture', '{}'::jsonb,
    '{"full_name":"Rewards Fixture"}'::jsonb, 'authenticated', 'authenticated'
  FROM (VALUES (member), (other_member)) AS fixtures(uid);
  SELECT reward_subject_id INTO STRICT subject FROM public.profiles WHERE id = member;
  SELECT reward_subject_id INTO STRICT other_subject FROM public.profiles WHERE id = other_member;
  IF subject IS NULL OR other_subject IS NULL OR subject = other_subject THEN
    RAISE EXCEPTION 'Database did not generate distinct subjects';
  END IF;
  PERFORM set_config('buyu_verifier.member', member::text, true);
  PERFORM set_config('buyu_verifier.other_member', other_member::text, true);
  PERFORM pg_temp.expect_error(format('UPDATE public.profiles SET reward_subject_id = gen_random_uuid() WHERE id = %L',member),'23514');

  INSERT INTO public.checkout_sessions
    (id, checkout_code, buyer_id, source, idempotency_key, combined_subtotal_sen, total_paid_sen, payment_deadline)
  SELECT cid, 'R02A-' || cid, buyer, 'cart', cid::text, 500, 600, now() + interval '30 minutes'
  FROM (VALUES (checkout,member),(unlinked_checkout,member)) AS c(cid,buyer);
  UPDATE public.checkout_sessions SET status = 'expired', payment_status = 'expired' WHERE id = unlinked_checkout;
  DELETE FROM public.checkout_sessions WHERE id = unlinked_checkout;

  INSERT INTO buyu_rewards.reward_voucher_campaigns
    (name, description, discount_sen, minimum_spend_sen, points_cost, issuance_limit, per_account_limit,
      budget_sen, starts_at, ends_at, validity_days, eligible_listing_types)
  VALUES ('Synthetic campaign', '', 100, 500, 0, 5, 3, 500, now(), now() + interval '72 hours', 2, ARRAY['business'])
  RETURNING id INTO campaign;
  PERFORM pg_temp.expect_error('UPDATE buyu_rewards.reward_voucher_campaigns SET validity_days = 31','23514');
  PERFORM pg_temp.expect_error('UPDATE buyu_rewards.reward_voucher_campaigns SET discount_sen = 0','23514');
  PERFORM pg_temp.expect_error($sql$UPDATE buyu_rewards.reward_voucher_campaigns SET eligible_listing_types = ARRAY['free']$sql$,'23514');
  PERFORM pg_temp.expect_error('UPDATE buyu_rewards.reward_voucher_campaigns SET budget_sen = 50','23514');

  PERFORM pg_temp.expect_error(format(
    'SELECT pg_temp.add_points(%L,%L,%L,20,%L,%L,%L)', member,subject,'verification','subject',subject,'verify'),'55000');
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.make_voucher(%L,%L,%L,%L)',member,subject,campaign,request_id),'55000');

  -- Isolate the foundation constraints without changing activation configuration.
  ALTER TABLE buyu_rewards.reward_point_ledger DISABLE TRIGGER rewards_activation_gate;
  ALTER TABLE buyu_rewards.reward_user_vouchers DISABLE TRIGGER rewards_activation_gate;

  award := pg_temp.add_points(member,subject,'buyer_earned',20,'checkout',source_key,'buyer-award');
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.add_points(%L,%L,%L,25,%L,%L,%L)',
    member,subject,'seller_earned','order',source_key,'buyer-award'),'23505');
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.add_points(%L,%L,%L,20,%L,%L,%L)',
    member,subject,'buyer_earned','checkout',source_key,'same-source'),'23505');
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.add_points(%L,%L,%L,0,%L,%L,%L)',
    member,subject,'verification','subject',subject,'zero'),'23514');
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.add_points(%L,%L,%L,20,%L,%L,%L)',
    member,other_subject,'verification','subject',other_subject,'wrong-member'),'23503');
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.add_points(%L,%L,%L,-19,%L,%L,%L,%L)',
    member,subject,'reversal','checkout',source_key,'invalid-reversal',award),'23514');
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.add_points(%L,%L,%L,-20,%L,%L,%L,%L)',
    other_member,other_subject,'reversal','checkout',source_key,'cross-subject',award),'23514');
  reversal := pg_temp.add_points(member,subject,'reversal',-20,'checkout',source_key,'reverse',award);
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.add_points(%L,%L,%L,-20,%L,%L,%L,%L)',
    member,subject,'reversal','checkout',source_key,'duplicate-reversal',award),'23505');
  requalified_award := pg_temp.add_points(member,subject,'buyer_earned',20,'checkout',source_key,'requalify',NULL,reversal);
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.add_points(%L,%L,%L,20,%L,%L,%L,NULL,%L)',
    member,subject,'buyer_earned','checkout',source_key,'duplicate-requalify',reversal),'23505');
  PERFORM pg_temp.add_points(member,subject,'voucher_redeemed',-20,'voucher',gen_random_uuid(),'spent');
  PERFORM pg_temp.add_points(member,subject,'reversal',-20,'checkout',source_key,'reverse-again',requalified_award);
  IF (SELECT sum(points_delta) FROM buyu_rewards.reward_point_ledger WHERE subject_id = subject) <> -20
    OR (SELECT earning_date_myt FROM buyu_rewards.reward_point_ledger WHERE id = award) <> DATE '2026-12-03' THEN
    RAISE EXCEPTION 'Negative balance or MYT earning date mismatch';
  END IF;
  PERFORM pg_temp.expect_error(format('UPDATE buyu_rewards.reward_point_ledger SET points_delta = 1 WHERE id = %L',award),'23514');
  PERFORM pg_temp.expect_error(format('DELETE FROM buyu_rewards.reward_point_ledger WHERE id = %L',award),'23514');

  PERFORM pg_temp.add_points(other_member,other_subject,'verification',20,'subject',other_subject,'other-verification');
  voucher := pg_temp.make_voucher(member,subject,campaign,request_id);
  other_voucher := pg_temp.make_voucher(member,subject,campaign,gen_random_uuid());
  third_voucher := pg_temp.make_voucher(other_member,other_subject,campaign,gen_random_uuid());
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.make_voucher(%L,%L,%L,%L)',
    member,subject,campaign,request_id),'23505');
  PERFORM pg_temp.expect_error(format('UPDATE buyu_rewards.reward_user_vouchers SET status = %L WHERE id = %L','revoked',voucher),'23514');
  PERFORM pg_temp.expect_error(format('UPDATE buyu_rewards.reward_user_vouchers SET discount_sen = 200 WHERE id = %L',voucher),'23514');
  PERFORM pg_temp.expect_error(format('DELETE FROM auth.users WHERE id = %L',other_member),'23514');
  PERFORM pg_temp.expect_error(format(
    'UPDATE buyu_rewards.reward_user_vouchers SET status = %L,reserved_at=now(),reserved_checkout_id=%L WHERE id=%L',
    'reserved',checkout,third_voucher),'23514');
  ALTER TABLE buyu_rewards.reward_user_vouchers ENABLE TRIGGER rewards_activation_gate;
  PERFORM pg_temp.expect_error(format(
    'UPDATE buyu_rewards.reward_user_vouchers SET status = %L,reserved_at=now(),reserved_checkout_id=%L WHERE id=%L',
    'reserved',checkout,voucher),'55000');
  ALTER TABLE buyu_rewards.reward_user_vouchers DISABLE TRIGGER rewards_activation_gate;
  UPDATE buyu_rewards.reward_user_vouchers SET status = 'reserved', reserved_at = now(),
    reserved_checkout_id = checkout WHERE id = voucher;
  PERFORM pg_temp.expect_error(format(
    'UPDATE buyu_rewards.reward_user_vouchers SET status = %L,reserved_at=now(),reserved_checkout_id=%L WHERE id=%L',
    'reserved',checkout,other_voucher),'23505');
  PERFORM pg_temp.expect_error(format('DELETE FROM public.checkout_sessions WHERE id=%L',checkout),'23503');
  UPDATE public.checkout_sessions SET status = 'cancelled' WHERE id = checkout;
  ALTER TABLE buyu_rewards.reward_user_vouchers ENABLE TRIGGER rewards_activation_gate;
  -- Exercise the storage transition only. R05 must supply authoritative payment evidence.
  UPDATE buyu_rewards.reward_user_vouchers SET status = 'used', used_at = now(), terminal_at = now(),
    reserved_checkout_id = NULL, used_checkout_id = checkout, consumed_subsidy_sen = 100 WHERE id = voucher;
  ALTER TABLE buyu_rewards.reward_user_vouchers DISABLE TRIGGER rewards_activation_gate;
  PERFORM pg_temp.expect_error(format(
    'UPDATE buyu_rewards.reward_user_vouchers SET status = %L,reserved_at=now(),reserved_checkout_id=%L WHERE id=%L',
    'reserved',checkout,other_voucher),'23505');
  ALTER TABLE buyu_rewards.reward_user_vouchers ENABLE TRIGGER rewards_activation_gate;

  UPDATE buyu_rewards.reward_user_vouchers SET status = 'expired', terminal_at = expires_at,
    terminal_reason = 'Synthetic expiry' WHERE id = third_voucher;
  DELETE FROM auth.users WHERE id = other_member;
  IF NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers
      WHERE id = third_voucher AND owner_id IS NULL AND subject_id = other_subject)
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger
      WHERE subject_id = other_subject AND member_id IS NULL AND points_delta = 20) THEN
    RAISE EXCEPTION 'Terminal voucher ownership did not detach safely';
  END IF;
  ALTER TABLE buyu_rewards.reward_point_ledger ENABLE TRIGGER rewards_activation_gate;
END
$integrity$;

SET LOCAL ROLE anon;
DO $anon$
BEGIN
  PERFORM 1 FROM buyu_rewards.reward_point_ledger;
  RAISE EXCEPTION 'Anonymous ledger read unexpectedly succeeded';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END
$anon$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', current_setting('buyu_verifier.member'), true);
DO $member$
DECLARE
  statement text;
  original_subject uuid;
BEGIN
  SELECT reward_subject_id INTO STRICT original_subject FROM public.profiles WHERE id = auth.uid();
  UPDATE public.profiles SET display_name = 'Rewards Fixture Edited' WHERE id = auth.uid();
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND
      reward_subject_id = original_subject AND display_name = 'Rewards Fixture Edited') THEN
    RAISE EXCEPTION 'Ordinary profile edit or stable subject failed';
  END IF;
  FOREACH statement IN ARRAY ARRAY[
    'SELECT * FROM buyu_rewards.reward_user_vouchers',
    'INSERT INTO buyu_rewards.reward_point_ledger DEFAULT VALUES',
    'SELECT * FROM buyu_rewards.policy()',
    'UPDATE public.profiles SET reward_subject_id=gen_random_uuid() WHERE id=auth.uid()'
  ] LOOP
    BEGIN
      EXECUTE statement;
      RAISE EXCEPTION 'Ordinary member unexpectedly ran %', statement;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
END
$member$;
RESET ROLE;

-- A fixture-only grant exercises RLS independently from schema/table ACLs.
GRANT USAGE ON SCHEMA buyu_rewards TO authenticated;
GRANT SELECT ON buyu_rewards.reward_point_ledger, buyu_rewards.reward_user_vouchers TO authenticated;
SET LOCAL ROLE authenticated;
DO $rls$
BEGIN
  IF EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers) THEN
    RAISE EXCEPTION 'Private rows leaked despite RLS';
  END IF;
END
$rls$;
RESET ROLE;

DO $populated$
BEGIN
  EXECUTE $rollback_commands$
-- BEGIN ROLLBACK REFUSAL BODY
LOCK TABLE public.profiles, buyu_rewards.reward_point_ledger,
  buyu_rewards.reward_user_vouchers, buyu_rewards.reward_voucher_campaigns IN ACCESS EXCLUSIVE MODE;

DO $rollback_guard$
BEGIN
  IF pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_voucher_campaigns) THEN
    RAISE EXCEPTION 'R02A rollback refused: Rewards activity or activation evidence exists'
      USING ERRCODE = '55000';
  END IF;
END
$rollback_guard$;

DROP TRIGGER rewards_guard_profile_subject ON public.profiles;
DROP TABLE buyu_rewards.reward_user_vouchers;
DROP TABLE buyu_rewards.reward_voucher_campaigns;
DROP TABLE buyu_rewards.reward_point_ledger;
DROP FUNCTION buyu_rewards.guard_activation();
DROP FUNCTION buyu_rewards.guard_voucher();
DROP FUNCTION buyu_rewards.guard_ledger();
DROP FUNCTION buyu_rewards.guard_profile_subject();
DROP FUNCTION buyu_rewards.policy();
ALTER TABLE public.profiles DROP COLUMN reward_subject_id;
DROP SCHEMA buyu_rewards;
-- END ROLLBACK REFUSAL BODY
$rollback_commands$;
  RAISE EXCEPTION 'Populated Rewards foundation was removed';
EXCEPTION WHEN object_not_in_prerequisite_state THEN
  IF SQLERRM NOT LIKE 'R02A rollback refused:%' THEN RAISE; END IF;
END
$populated$;

ROLLBACK TO SAVEPOINT synthetic_fixtures;

-- BEGIN ROLLBACK BODY
LOCK TABLE public.profiles, buyu_rewards.reward_point_ledger,
  buyu_rewards.reward_user_vouchers, buyu_rewards.reward_voucher_campaigns IN ACCESS EXCLUSIVE MODE;

DO $rollback_guard$
BEGIN
  IF pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_voucher_campaigns) THEN
    RAISE EXCEPTION 'R02A rollback refused: Rewards activity or activation evidence exists'
      USING ERRCODE = '55000';
  END IF;
END
$rollback_guard$;

DROP TRIGGER rewards_guard_profile_subject ON public.profiles;
DROP TABLE buyu_rewards.reward_user_vouchers;
DROP TABLE buyu_rewards.reward_voucher_campaigns;
DROP TABLE buyu_rewards.reward_point_ledger;
DROP FUNCTION buyu_rewards.guard_activation();
DROP FUNCTION buyu_rewards.guard_voucher();
DROP FUNCTION buyu_rewards.guard_ledger();
DROP FUNCTION buyu_rewards.guard_profile_subject();
DROP FUNCTION buyu_rewards.policy();
ALTER TABLE public.profiles DROP COLUMN reward_subject_id;
DROP SCHEMA buyu_rewards;
-- END ROLLBACK BODY

DO $empty$
BEGIN
  IF to_regnamespace('buyu_rewards') IS NOT NULL OR EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid = 'public.profiles'::regclass
      AND attname = 'reward_subject_id' AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'Empty rollback left Rewards schema or subject column behind';
  END IF;
END
$empty$;

ROLLBACK;
