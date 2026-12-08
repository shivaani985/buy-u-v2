-- Stop the private runner. Use only for a never-activated, empty foundation.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE buyu_rewards.reward_point_ledger IN ACCESS EXCLUSIVE MODE;

DO $rollback_guard$
BEGIN
  IF pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.policy() WHERE points_capture IS FALSE AND points_cutoff IS NULL)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger) THEN
    RAISE EXCEPTION 'R02B rollback refused: activation or points history exists'
      USING ERRCODE = '55000';
  END IF;
END
$rollback_guard$;

DROP FUNCTION buyu_rewards.reconcile_points_page(uuid, integer);
DROP FUNCTION buyu_rewards.reconcile_member_points(uuid);
DROP FUNCTION buyu_rewards.point_candidates(uuid, boolean, timestamptz, timestamptz, boolean);
DROP FUNCTION buyu_rewards.point_balance(uuid);
DROP FUNCTION buyu_rewards.point_rules();
COMMIT;
