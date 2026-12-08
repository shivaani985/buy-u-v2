-- Disable Rewards callers and reconcile in-flight obligations before rollback.
BEGIN;
SET LOCAL lock_timeout = '5s';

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

COMMIT;
