-- Buy-U Rewards R06: Reviewed Sandbox Teardown.
-- Removes all sandbox allowlist rows and ends any active sandbox verification campaigns
-- while preserving 100% of financial, voucher, ledger, and audit history.
BEGIN;
SET LOCAL lock_timeout = '5s';

UPDATE buyu_rewards.reward_voucher_campaigns c
SET status = 'ended',
    updated_at = clock_timestamp()
WHERE c.id IN (SELECT campaign_id FROM buyu_rewards.sandbox_verification_campaigns)
  AND c.status <> 'ended';

DELETE FROM buyu_rewards.sandbox_verification_allowlist;

DO $verify_teardown$
BEGIN
  IF EXISTS (SELECT 1 FROM buyu_rewards.sandbox_verification_allowlist) THEN
    RAISE EXCEPTION 'Sandbox allowlist teardown incomplete';
  END IF;
END
$verify_teardown$;

COMMIT;
