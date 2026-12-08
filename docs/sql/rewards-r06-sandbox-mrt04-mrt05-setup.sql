-- Atomic Hosted Sandbox Setup for MRT04 & MRT05 (DO NOT RUN until test accounts & payment testing are ready).
-- Guarantees Campaign A & B are created, registered in sandbox_verification_campaigns, and allowlisted in ONE
-- transaction so ordinary members can NEVER see or claim them. Global Rewards controls remain ALL FALSE.
--
-- Prerequisites:
--   1. Replace <ADMIN_EMAIL>, <TEST_BUYER_A_EMAIL>, <TEST_BUYER_B_EMAIL> with confirmed active UMS test accounts.
--      (Note: sandbox_verification_allowlist has member_id PRIMARY KEY, so Buyer A -> Campaign A and Buyer B -> Campaign B.
--       If using a single buyer account, remove Buyer B insert below and switch campaign_id after MRT04.)
--   2. Run as database owner (postgres) only when ready to start the max 4-hour sandbox window.
--   3. After MRT04/MRT05, run docs/sql/rewards-r06-sandbox-teardown.sql.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $setup$
DECLARE
  v_admin_email   text := 'buyu.platform@gmail.com';
  v_buyer_a_email text := 'examiner.staff@ums.edu.my';
  v_buyer_b_email text := 'examiner.buyer@iluv.ums.edu.my';
  v_admin_id      uuid;
  v_buyer_a_id    uuid;
  v_buyer_b_id    uuid;
  v_camp_a_id     uuid;
  v_camp_b_id     uuid;
  v_now           timestamptz := statement_timestamp();
  v_window_end    timestamptz := v_now + interval '4 hours';
BEGIN
  IF v_admin_email LIKE '<%>' OR v_buyer_a_email LIKE '<%>' OR v_buyer_b_email LIKE '<%>' THEN
    RAISE EXCEPTION 'Replace <ADMIN_EMAIL>, <TEST_BUYER_A_EMAIL>, and <TEST_BUYER_B_EMAIL> before executing.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM buyu_rewards.policy()
    WHERE points_capture IS FALSE
      AND coupon_issuance IS FALSE
      AND discounted_checkout IS FALSE
      AND points_cutoff IS NULL
  ) THEN
    RAISE EXCEPTION 'Abort: all three global Rewards controls must remain disabled before sandbox setup.';
  END IF;

  SELECT p.id INTO STRICT v_admin_id
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE lower(u.email) = lower(v_admin_email) AND p.status = 'active' AND u.email_confirmed_at IS NOT NULL;

  SELECT p.id INTO STRICT v_buyer_a_id
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE lower(u.email) = lower(v_buyer_a_email) AND p.status = 'active' AND u.email_confirmed_at IS NOT NULL;

  SELECT p.id INTO STRICT v_buyer_b_id
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE lower(u.email) = lower(v_buyer_b_email) AND p.status = 'active' AND u.email_confirmed_at IS NOT NULL;

  IF v_buyer_a_id = v_buyer_b_id THEN
    RAISE EXCEPTION 'Use two distinct buyer accounts (member_id is PK on sandbox_verification_allowlist).';
  END IF;

  -- Create Campaign A (RM3 off, RM15 min, 0 pts, RM15 budget, max 5, pre_loved) & Campaign B (RM5 off, RM5 min, 0 pts, RM15 budget, max 3, business)
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_admin_id)::text, true);
  SET LOCAL ROLE authenticated;

  v_camp_a_id := public.save_reward_coupon_campaign(
    NULL,
    'MRT04/05 Sandbox A — RM3 OFF Pre-loved',
    'Isolated sandbox verification campaign A (pre-loved items)',
    300, 1500, 0, 5, 5, 1500,
    v_now - interval '1 minute',
    v_window_end,
    1::smallint,
    ARRAY['pre_loved'],
    'active',
    'MRT04/MRT05 isolated sandbox Campaign A setup'
  );

  v_camp_b_id := public.save_reward_coupon_campaign(
    NULL,
    'MRT04/05 Sandbox B — RM5 OFF Business',
    'Isolated sandbox verification campaign B (student business & food)',
    500, 500, 0, 3, 3, 1500,
    v_now - interval '1 minute',
    v_window_end,
    1::smallint,
    ARRAY['business'],
    'active',
    'MRT04/MRT05 isolated sandbox Campaign B setup'
  );

  RESET ROLE;

  -- Atomically register both campaigns in sandbox_verification_campaigns via trigger & allowlist designated buyers (max 4h)
  INSERT INTO buyu_rewards.sandbox_verification_allowlist (member_id, campaign_id, expires_at, reason)
  VALUES
    (v_buyer_a_id, v_camp_a_id, v_window_end, 'MRT04/MRT05 sandbox allowlist — Campaign A'),
    (v_buyer_b_id, v_camp_b_id, v_window_end, 'MRT04/MRT05 sandbox allowlist — Campaign B');

  -- Confirm both campaigns are locked into sandbox_verification_campaigns before COMMIT
  IF (SELECT count(*) FROM buyu_rewards.sandbox_verification_campaigns WHERE campaign_id IN (v_camp_a_id, v_camp_b_id)) <> 2 THEN
    RAISE EXCEPTION 'Sandbox campaign registration verification failed.';
  END IF;

  RAISE NOTICE 'SANDBOX_READY | campaign_a=% | campaign_b=% | expires_at=%', v_camp_a_id, v_camp_b_id, v_window_end;
END
$setup$;

COMMIT;
