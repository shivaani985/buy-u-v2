-- Buy-U Rewards R06 Stage 1 Activation: Points Capture & Verification-Award Backfill.
-- Creates the immutable initial_points_activation cutoff view once (never overwrites an existing cutoff).
-- Leaves coupon_issuance = false and discounted_checkout = false.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $create_cutoff$
DECLARE
  v_cutoff timestamptz := clock_timestamp();
BEGIN
  IF pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NULL THEN
    EXECUTE format(
      'CREATE VIEW buyu_rewards.initial_points_activation AS SELECT %L::timestamptz AS cutoff',
      v_cutoff
    );
    REVOKE ALL ON TABLE buyu_rewards.initial_points_activation
      FROM PUBLIC, anon, authenticated, service_role;
  END IF;
END
$create_cutoff$;

CREATE OR REPLACE FUNCTION buyu_rewards.policy()
RETURNS TABLE (
  rule_version integer,
  points_capture boolean,
  coupon_issuance boolean,
  discounted_checkout boolean,
  points_cutoff timestamptz
)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT 1, true, false, false, (SELECT cutoff FROM buyu_rewards.initial_points_activation);
$$;

REVOKE ALL ON FUNCTION buyu_rewards.policy() FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
