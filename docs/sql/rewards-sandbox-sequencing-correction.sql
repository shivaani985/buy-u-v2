-- Forward-only Rewards verification correction. Requires separate hosted approval.
-- Changes only sandbox registration; payment and activation functions are untouched.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '15s';
SET LOCAL transaction_timeout = '30s';

DO $preflight$
BEGIN
  IF md5(replace(pg_get_functiondef('buyu_rewards.register_sandbox_campaign()'::regprocedure), E'\r', ''))
      <> 'd6f97fb7fe35d71c323812f776024db6' THEN
    RAISE EXCEPTION 'Unexpected sandbox registration definition; review schema drift';
  END IF;
END
$preflight$;

CREATE OR REPLACE FUNCTION buyu_rewards.register_sandbox_campaign()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  campaign buyu_rewards.reward_voucher_campaigns;
  config record;
  anchor timestamptz;
BEGIN
  SELECT * INTO STRICT config FROM buyu_rewards.policy();
  IF config.discounted_checkout IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Sandbox registration requires global discounted checkout disabled';
  END IF;
  IF config.points_capture IS FALSE AND config.coupon_issuance IS FALSE AND config.points_cutoff IS NULL THEN
    -- Preserve the original pre-activation verification window.
    NULL;
  ELSIF config.points_capture IS TRUE AND isfinite(config.points_cutoff)
      AND config.points_cutoff <= clock_timestamp()
      AND to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL THEN
    -- Dynamic lookup keeps the pre-activation path valid before the view exists.
    EXECUTE 'SELECT cutoff FROM buyu_rewards.initial_points_activation' INTO STRICT anchor;
    IF anchor IS DISTINCT FROM config.points_cutoff THEN
      RAISE EXCEPTION 'Sandbox registration requires the immutable activation cutoff';
    END IF;
  ELSE
    RAISE EXCEPTION 'Sandbox registration requires pre-activation or valid Stage 1 state';
  END IF;
  SELECT * INTO STRICT campaign FROM buyu_rewards.reward_voucher_campaigns WHERE id = NEW.campaign_id FOR UPDATE;
  IF campaign.points_cost <> 0 OR campaign.status = 'ended' OR (
    NOT EXISTS (SELECT 1 FROM buyu_rewards.sandbox_verification_campaigns WHERE campaign_id = campaign.id)
    AND EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers WHERE campaign_id = campaign.id)
  ) THEN RAISE EXCEPTION 'Sandbox campaign must be dedicated, unended and zero-points'; END IF;
  INSERT INTO buyu_rewards.sandbox_verification_campaigns VALUES (campaign.id,campaign.budget_sen)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
-- CREATE OR REPLACE preserves the owner, invoker security and existing zero API grants.
COMMIT;
