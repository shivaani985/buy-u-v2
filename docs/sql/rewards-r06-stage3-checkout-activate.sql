-- Buy-U Rewards R06 Stage 3 Activation: Global Discounted Checkout.
-- Run ONLY after live ToyyibPay Sandbox verification passes and sandbox allowlist teardown is complete.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $require_stage3_gates$
BEGIN
  IF pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NULL THEN
    RAISE EXCEPTION 'Stage 3 requires Stage 1 initial_points_activation cutoff view';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM buyu_rewards.policy() WHERE points_capture AND coupon_issuance)
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.sandbox_verification_evidence WHERE singleton) THEN
    RAISE EXCEPTION 'Stage 3 requires Stage 2 and recorded live sandbox verification evidence';
  END IF;
  IF EXISTS (SELECT 1 FROM buyu_rewards.sandbox_verification_allowlist) THEN
    RAISE EXCEPTION 'Run rewards-r06-sandbox-teardown.sql before enabling global discounted_checkout';
  END IF;
  IF EXISTS (SELECT 1 FROM buyu_rewards.sandbox_verification_campaigns sc
    JOIN buyu_rewards.reward_voucher_campaigns c ON c.id = sc.campaign_id WHERE c.status <> 'ended')
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers v
      JOIN buyu_rewards.sandbox_verification_campaigns sc ON sc.campaign_id = v.campaign_id
      WHERE v.status = 'reserved') THEN
    RAISE EXCEPTION 'Stage 3 requires ended sandbox campaigns and resolved sandbox reservations';
  END IF;
END
$require_stage3_gates$;

CREATE OR REPLACE FUNCTION buyu_rewards.policy()
RETURNS TABLE (
  rule_version integer,
  points_capture boolean,
  coupon_issuance boolean,
  discounted_checkout boolean,
  points_cutoff timestamptz
)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT 1, true, true, true, (SELECT cutoff FROM buyu_rewards.initial_points_activation);
$$;

REVOKE ALL ON FUNCTION buyu_rewards.policy() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
