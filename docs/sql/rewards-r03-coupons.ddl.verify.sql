-- Hosted DDL-only rehearsal. No fixtures. Run with psql -v r03_installed=true.
BEGIN;
SET LOCAL application_name = 'buyu-r03-ddl-verifier';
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
DO $$
BEGIN
  IF to_regprocedure('buyu_rewards.point_balance(uuid)') IS NULL
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.policy() WHERE rule_version = 1
      AND NOT points_capture AND NOT coupon_issuance AND NOT discounted_checkout AND points_cutoff IS NULL) THEN
    RAISE EXCEPTION 'R03 requires installed, default-disabled R02B';
  END IF;
END;
$$;

CREATE FUNCTION buyu_rewards.campaign_usage(p_campaign uuid)
RETURNS TABLE (issued bigint, outstanding_sen bigint, gross_consumed_sen bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT count(*),
    coalesce(sum(v.committed_subsidy_sen) FILTER (WHERE v.status IN ('available','reserved')), 0),
    coalesce(sum(v.consumed_subsidy_sen), 0)
  FROM buyu_rewards.reward_user_vouchers v WHERE v.campaign_id = p_campaign;
$$;

CREATE FUNCTION public.issue_reward_coupon(p_campaign uuid, p_request_key uuid)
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
  -- Shared with R02B reconciliation and administrative corrections.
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
  IF NOT config.coupon_issuance THEN
    RAISE EXCEPTION 'Rewards coupon issuance is disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO campaign FROM buyu_rewards.reward_voucher_campaigns c WHERE c.id = p_campaign FOR UPDATE;
  issued_at := clock_timestamp();
  IF NOT FOUND OR campaign.status NOT IN ('active','scheduled')
    OR issued_at < campaign.starts_at OR issued_at >= campaign.ends_at THEN
    RAISE EXCEPTION 'Coupon campaign is unavailable' USING ERRCODE = '55000';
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

CREATE FUNCTION buyu_rewards.expire_coupons(p_limit integer)
RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  voucher buyu_rewards.reward_user_vouchers;
  candidate record;
  expired integer := 0;
  as_of timestamptz := statement_timestamp();
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Coupon expiry batch size must be 1-100' USING ERRCODE = '22023';
  END IF;
  FOR candidate IN SELECT v.id, v.subject_id FROM buyu_rewards.reward_user_vouchers v
    WHERE v.status = 'available' AND v.expires_at <= as_of ORDER BY v.expires_at, v.id LIMIT p_limit
  LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended(candidate.subject_id::text, 24402)) THEN CONTINUE; END IF;
    SELECT * INTO voucher FROM buyu_rewards.reward_user_vouchers v
    WHERE v.id = candidate.id AND v.status = 'available' AND v.expires_at <= as_of FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN CONTINUE; END IF;
    IF voucher.redemption_ledger_id IS NOT NULL THEN
      INSERT INTO buyu_rewards.reward_point_ledger
        (member_id, subject_id, event_type, points_delta, source_type, source_id, idempotency_key,
          rule_version, reverses_id, qualified_at, reason)
      SELECT voucher.owner_id, l.subject_id, 'reversal', -l.points_delta, l.source_type, l.source_id,
        'coupon:expiry:' || voucher.id, l.rule_version, l.id, as_of, 'Unused coupon expired'
      FROM buyu_rewards.reward_point_ledger l WHERE l.id = voucher.redemption_ledger_id;
    END IF;
    UPDATE buyu_rewards.reward_user_vouchers SET status = 'expired', terminal_at = as_of,
      terminal_reason = 'Unused coupon expired' WHERE id = voucher.id;
    expired := expired + 1;
  END LOOP;
  RETURN expired;
END;
$$;

CREATE FUNCTION buyu_rewards.require_campaign_admin()
RETURNS uuid LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  -- Serialize administrative writes with revocation of the existing admin record.
  IF actor IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Active administrator required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.admin_users a WHERE a.user_id = actor AND a.active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active administrator required' USING ERRCODE = '42501'; END IF;
  RETURN actor;
END;
$$;

CREATE FUNCTION public.save_reward_coupon_campaign(
  p_id uuid, p_name text, p_description text, p_discount_sen integer, p_minimum_spend_sen integer,
  p_points_cost bigint, p_issuance_limit integer, p_per_account_limit integer, p_budget_sen bigint,
  p_starts_at timestamptz, p_ends_at timestamptz, p_validity_days smallint, p_listing_types text[],
  p_status text, p_reason text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := buyu_rewards.require_campaign_admin();
  campaign_id uuid := coalesce(p_id, gen_random_uuid());
  previous buyu_rewards.reward_voucher_campaigns;
  next_campaign buyu_rewards.reward_voucher_campaigns;
  usage record;
  audit_id bigint;
BEGIN
  IF length(btrim(p_reason)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL THEN
    RAISE EXCEPTION 'Campaign change reason is required' USING ERRCODE = '22023';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Campaign changes require READ COMMITTED' USING ERRCODE = '25001';
  END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO STRICT previous FROM buyu_rewards.reward_voucher_campaigns WHERE id = p_id FOR UPDATE;
    IF previous.status = 'ended' OR (previous.status <> 'draft' AND p_status = 'draft') THEN
      RAISE EXCEPTION 'Invalid campaign status change' USING ERRCODE = '55000';
    END IF;
    SELECT * INTO STRICT usage FROM buyu_rewards.campaign_usage(p_id);
    IF usage.issued > p_issuance_limit OR usage.outstanding_sen + usage.gross_consumed_sen > p_budget_sen
      OR EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers v WHERE v.campaign_id = p_id
        GROUP BY v.subject_id HAVING count(*) > p_per_account_limit) THEN
      RAISE EXCEPTION 'Campaign limits cannot fall below existing issuance or exposure' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO buyu_rewards.reward_voucher_campaigns
      (id, name, description, discount_sen, minimum_spend_sen, points_cost, issuance_limit,
        per_account_limit, budget_sen, starts_at, ends_at, validity_days, eligible_listing_types, status)
    VALUES (campaign_id, p_name, p_description, p_discount_sen, p_minimum_spend_sen, p_points_cost,
      p_issuance_limit, p_per_account_limit, p_budget_sen, p_starts_at, p_ends_at, p_validity_days, p_listing_types, p_status)
    RETURNING * INTO next_campaign;
  ELSE
    UPDATE buyu_rewards.reward_voucher_campaigns SET
      name = p_name, description = p_description, discount_sen = p_discount_sen, minimum_spend_sen = p_minimum_spend_sen,
      points_cost = p_points_cost, issuance_limit = p_issuance_limit, per_account_limit = p_per_account_limit,
      budget_sen = p_budget_sen, starts_at = p_starts_at, ends_at = p_ends_at, validity_days = p_validity_days,
      eligible_listing_types = p_listing_types, status = p_status, updated_at = clock_timestamp()
    WHERE id = p_id RETURNING * INTO next_campaign;
  END IF;
  audit_id := public.log_admin_audit_internal(actor, 'rewards_campaign_saved', 'reward_campaign', campaign_id,
    btrim(p_reason), jsonb_build_object('before', CASE WHEN p_id IS NOT NULL THEN to_jsonb(previous) END,
      'after', to_jsonb(next_campaign)));
  UPDATE buyu_rewards.reward_voucher_campaigns SET updated_audit_log_id = audit_id,
    created_audit_log_id = coalesce(created_audit_log_id, audit_id) WHERE id = campaign_id;
  RETURN campaign_id;
END;
$$;

CREATE FUNCTION public.admin_reward_coupon_campaigns()
RETURNS TABLE (campaign jsonb, issued bigint, available bigint, reserved bigint, used bigint,
  expired bigint, revoked bigint, outstanding_sen bigint, gross_consumed_sen bigint, uncommitted_sen bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM buyu_rewards.require_campaign_admin();
  RETURN QUERY
  SELECT to_jsonb(c), count(v.id), count(*) FILTER (WHERE v.status = 'available'),
    count(*) FILTER (WHERE v.status = 'reserved'), count(*) FILTER (WHERE v.status = 'used'),
    count(*) FILTER (WHERE v.status = 'expired'), count(*) FILTER (WHERE v.status = 'revoked'),
    totals.outstanding_sen, totals.gross_consumed_sen, c.budget_sen - totals.outstanding_sen - totals.gross_consumed_sen
  FROM buyu_rewards.reward_voucher_campaigns c
  CROSS JOIN LATERAL buyu_rewards.campaign_usage(c.id) totals
  LEFT JOIN buyu_rewards.reward_user_vouchers v ON v.campaign_id = c.id
  GROUP BY c.id, totals.outstanding_sen, totals.gross_consumed_sen ORDER BY c.created_at DESC, c.id;
END;
$$;

CREATE FUNCTION public.reward_coupon_presets()
RETURNS TABLE (name text, discount_sen integer, minimum_spend_sen integer, points_cost bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM buyu_rewards.require_campaign_admin();
  RETURN QUERY VALUES ('RM1 OFF', 100, 500, 200::bigint), ('RM3 OFF', 300, 1500, 600::bigint);
END;
$$;

CREATE FUNCTION public.adjust_reward_points(p_member uuid, p_delta integer, p_request_key uuid, p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  actor uuid := buyu_rewards.require_campaign_admin();
  subject uuid;
  config record;
  entry buyu_rewards.reward_point_ledger;
  audit_id bigint;
  audit_actor uuid;
  reason text := btrim(p_reason);
  request_key text := 'points:admin:' || actor || ':' || p_request_key;
BEGIN
  IF p_member IS NULL OR p_request_key IS NULL OR p_delta IS NULL OR p_delta IN (0, -2147483648)
    OR reason IS NULL OR length(reason) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Member, nonzero points, request key and reason are required' USING ERRCODE = '22023';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Points corrections require READ COMMITTED' USING ERRCODE = '25001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(request_key, 24403));
  SELECT p.reward_subject_id INTO STRICT subject FROM public.profiles p WHERE p.id = p_member;
  PERFORM pg_advisory_xact_lock(hashtextextended(subject::text, 24402));
  PERFORM 1 FROM public.profiles p WHERE p.id = p_member AND p.reward_subject_id = subject FOR SHARE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rewards member changed' USING ERRCODE = '55000'; END IF;
  SELECT * INTO entry FROM buyu_rewards.reward_point_ledger l WHERE l.idempotency_key = request_key;
  IF FOUND THEN
    SELECT a.admin_id INTO audit_actor FROM public.admin_audit_logs a WHERE a.id = entry.audit_log_id;
    IF (audit_actor, entry.subject_id, entry.points_delta, entry.reason) IS DISTINCT FROM (actor, subject, p_delta::bigint, reason) THEN
      RAISE EXCEPTION 'Points correction request key conflicts with a prior request' USING ERRCODE = '22023';
    END IF;
    RETURN entry.id;
  END IF;
  SELECT * INTO STRICT config FROM buyu_rewards.policy();
  IF config.points_cutoff IS NULL THEN
    RAISE EXCEPTION 'Rewards has never been activated' USING ERRCODE = '55000';
  END IF;
  audit_id := public.log_admin_audit_internal(actor, 'rewards_points_adjusted', 'profile', p_member,
    reason, jsonb_build_object('delta', p_delta, 'request_key', p_request_key));
  INSERT INTO buyu_rewards.reward_point_ledger
    (member_id, subject_id, event_type, points_delta, source_type, source_id, idempotency_key, rule_version,
      qualified_at, reason, audit_log_id)
  VALUES (p_member, subject, 'admin_adjustment', p_delta, 'admin', p_request_key, request_key, config.rule_version,
    clock_timestamp(), reason, audit_id) RETURNING * INTO entry;
  RETURN entry.id;
END;
$$;

CREATE INDEX reward_voucher_expiry_idx ON buyu_rewards.reward_user_vouchers (expires_at, id)
  WHERE status = 'available';

REVOKE ALL ON FUNCTION buyu_rewards.campaign_usage(uuid), buyu_rewards.expire_coupons(integer),
  buyu_rewards.require_campaign_admin() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.issue_reward_coupon(uuid, uuid), public.admin_reward_coupon_campaigns(),
  public.reward_coupon_presets(), public.adjust_reward_points(uuid,integer,uuid,text),
  public.save_reward_coupon_campaign(uuid,text,text,integer,integer,bigint,integer,integer,bigint,timestamptz,timestamptz,smallint,text[],text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.issue_reward_coupon(uuid, uuid), public.admin_reward_coupon_campaigns(),
  public.reward_coupon_presets(), public.adjust_reward_points(uuid,integer,uuid,text),
  public.save_reward_coupon_campaign(uuid,text,text,integer,integer,bigint,integer,integer,bigint,timestamptz,timestamptz,smallint,text[],text,text)
  TO authenticated;
-- END MIGRATION BODY

\ir rewards-r03-coupons.hosted.catalog.sql
ROLLBACK;
