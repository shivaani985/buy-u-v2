-- R04 local read RPCs. No activation, scheduler or checkout changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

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
COMMIT;
