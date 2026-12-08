-- Buy-U Rewards R06 Stage 2 Activation: Coupon Issuance.
-- Requires immutable initial_points_activation from Stage 1.
-- Leaves discounted_checkout = false until live ToyyibPay Sandbox verification passes.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $require_stage1$
BEGIN
  IF pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NULL THEN
    RAISE EXCEPTION 'Stage 2 requires Stage 1 initial_points_activation cutoff view';
  END IF;
END
$require_stage1$;

CREATE OR REPLACE FUNCTION buyu_rewards.policy()
RETURNS TABLE (
  rule_version integer,
  points_capture boolean,
  coupon_issuance boolean,
  discounted_checkout boolean,
  points_cutoff timestamptz
)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT 1, true, true, false, (SELECT cutoff FROM buyu_rewards.initial_points_activation);
$$;

REVOKE ALL ON FUNCTION buyu_rewards.policy() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
