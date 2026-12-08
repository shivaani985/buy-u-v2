-- Buy-U Rewards R06: Instant Emergency Disablement.
-- Immediately disables points_capture, coupon_issuance, and discounted_checkout
-- while preserving initial_points_activation, ledger history, vouchers, and financial records.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $disable_rewards$
BEGIN
  IF pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION buyu_rewards.policy()
      RETURNS TABLE (
        rule_version integer,
        points_capture boolean,
        coupon_issuance boolean,
        discounted_checkout boolean,
        points_cutoff timestamptz
      )
      LANGUAGE sql STABLE SET search_path = pg_catalog AS $p$
        SELECT 1, false, false, false, (SELECT cutoff FROM buyu_rewards.initial_points_activation);
      $p$;
    $fn$;
  ELSE
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION buyu_rewards.policy()
      RETURNS TABLE (
        rule_version integer,
        points_capture boolean,
        coupon_issuance boolean,
        discounted_checkout boolean,
        points_cutoff timestamptz
      )
      LANGUAGE sql STABLE SET search_path = pg_catalog AS $p$
        SELECT 1, false, false, false, NULL::timestamptz;
      $p$;
    $fn$;
  END IF;
END
$disable_rewards$;

REVOKE ALL ON FUNCTION buyu_rewards.policy() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
