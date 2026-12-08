-- Owner-approved FYP sandbox activation only. Never use for production release.
-- Run only on Buy-U Website (duwwlcpdidrxkixvflag) with the sandbox-pinned app.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '15s';
SET LOCAL transaction_timeout = '30s';

-- Keep the activation checks stable until commit. Abort if checkout is busy.
LOCK TABLE public.checkout_sessions, buyu_rewards.reward_user_vouchers,
  buyu_rewards.reward_voucher_campaigns, buyu_rewards.sandbox_verification_campaigns,
  buyu_rewards.sandbox_verification_allowlist IN SHARE ROW EXCLUSIVE MODE;

DO $preflight$
DECLARE
  held_checkout constant uuid := 'ce24c333-3c9d-4c07-a227-4a0e25de55e1';
  held_voucher constant uuid := '8148ad28-47f1-45e7-81e8-42d36a962773';
BEGIN
  IF md5(replace(pg_get_functiondef('buyu_rewards.policy()'::regprocedure), E'\r', ''))
      IS DISTINCT FROM '052872f5089bd8961867c7dae7c998b6'
    OR NOT EXISTS (
      SELECT 1 FROM buyu_rewards.policy() p CROSS JOIN buyu_rewards.initial_points_activation a
      WHERE p.rule_version = 1 AND p.points_capture AND p.coupon_issuance
        AND NOT p.discounted_checkout AND p.points_cutoff = a.cutoff
        AND a.cutoff = '2026-12-05 09:37:47.177007+00'::timestamptz
    ) THEN
    RAISE EXCEPTION 'Unexpected Stage 2 policy or activation cutoff';
  END IF;
  IF EXISTS (SELECT 1 FROM buyu_rewards.sandbox_verification_allowlist)
    OR EXISTS (
      SELECT 1 FROM buyu_rewards.sandbox_verification_campaigns s
      JOIN buyu_rewards.reward_voucher_campaigns c ON c.id = s.campaign_id
      WHERE c.status <> 'ended'
    ) OR EXISTS (SELECT 1 FROM public.checkout_sessions WHERE payment_status = 'late_payment_review')
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers WHERE status = 'reserved' AND id <> held_voucher) THEN
    RAISE EXCEPTION 'Unexpected sandbox authorisation, campaign, reservation or late-payment review';
  END IF;
  -- The one exception is an intact historical hold, not nonpayment evidence.
  IF NOT EXISTS (
    SELECT 1 FROM buyu_rewards.reward_user_vouchers v
    JOIN buyu_rewards.sandbox_verification_campaigns s ON s.campaign_id = v.campaign_id
    JOIN public.checkout_sessions c ON c.id = v.reserved_checkout_id AND c.buyer_id = v.owner_id
    WHERE v.id = held_voucher AND v.status = 'reserved' AND v.points_cost = 0
      AND v.committed_subsidy_sen = 500 AND v.consumed_subsidy_sen = 0 AND v.used_checkout_id IS NULL
      AND c.id = held_checkout AND c.checkout_code = 'CHK-2612-C6AF69' AND c.bill_code = '8yhd8bkt'
      AND c.status = 'cancelled' AND c.payment_status = 'expired' AND c.verified_at IS NULL AND c.paid_at IS NULL
  ) OR EXISTS (
    SELECT 1 FROM public.payment_transaction_registry WHERE owner_kind = 'checkout_session' AND owner_id = held_checkout
  ) OR EXISTS (
    SELECT 1 FROM buyu_rewards.reward_coupon_nonpayment_evidence WHERE checkout_session_id = held_checkout
  ) THEN
    RAISE EXCEPTION 'Historical hold changed; inspect its existing payment workflow';
  END IF;
  IF (
    SELECT count(DISTINCT c.id)
    FROM public.checkout_sessions c
    JOIN buyu_rewards.reward_user_vouchers v ON v.used_checkout_id = c.id AND v.status = 'used'
    JOIN buyu_rewards.sandbox_verification_campaigns s ON s.campaign_id = v.campaign_id
    JOIN public.payment_transaction_registry t ON t.owner_kind = 'checkout_session'
      AND t.owner_id = c.id AND t.transaction_ref = c.transaction_ref
    WHERE c.status = 'paid' AND c.payment_status = 'paid' AND c.verified_at IS NOT NULL AND c.paid_at IS NOT NULL
      AND c.fpx_fee_sen = 100 AND (
        (c.checkout_code = 'CHK-2612-0F6195' AND c.combined_subtotal_sen = 2000 AND c.discount_sen = 300 AND c.total_paid_sen = 1800)
        OR (c.checkout_code = 'CHK-2612-F05E06' AND c.combined_subtotal_sen = 500 AND c.discount_sen = 500 AND c.total_paid_sen = 100)
      )
  ) <> 2 THEN
    RAISE EXCEPTION 'Expected verified standard and RM1-minimum sandbox payments';
  END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION buyu_rewards.policy()
RETURNS TABLE (rule_version integer, points_capture boolean, coupon_issuance boolean, discounted_checkout boolean, points_cutoff timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $policy$
  -- Academic ToyyibPay Sandbox activation. Production verification remains separate.
  SELECT 1, true, true, true, (SELECT cutoff FROM buyu_rewards.initial_points_activation);
$policy$;
DO $rehearsal$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM buyu_rewards.policy()
        WHERE points_capture = true
          AND coupon_issuance = true
          AND discounted_checkout = true
          AND points_cutoff =
              '2026-12-05 09:37:47.177007+00'::timestamptz
    ) THEN
        RAISE EXCEPTION 'FYP activation rehearsal failed';
    END IF;
END
$rehearsal$;

ROLLBACK;

SELECT
    p.*,
    md5(replace(
        pg_get_functiondef('buyu_rewards.policy()'::regprocedure),
        E'\r', ''
    )) AS policy_fingerprint
FROM buyu_rewards.policy() p;
