-- Use only before activation or campaign activity.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE buyu_rewards.reward_voucher_campaigns, buyu_rewards.reward_user_vouchers IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM buyu_rewards.reward_voucher_campaigns)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger WHERE event_type IN ('voucher_redeemed','admin_adjustment'))
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.policy() WHERE NOT points_capture AND NOT coupon_issuance
      AND NOT discounted_checkout AND points_cutoff IS NULL) THEN
    RAISE EXCEPTION 'R03 rollback refused: Rewards activation or history exists';
  END IF;
END;
$$;
DROP FUNCTION public.issue_reward_coupon(uuid,uuid), public.admin_reward_coupon_campaigns(),
  public.reward_coupon_presets(), public.adjust_reward_points(uuid,integer,uuid,text),
  public.save_reward_coupon_campaign(uuid,text,text,integer,integer,bigint,integer,integer,bigint,timestamptz,timestamptz,smallint,text[],text,text);
DROP FUNCTION buyu_rewards.campaign_usage(uuid), buyu_rewards.expire_coupons(integer), buyu_rewards.require_campaign_admin();
DROP INDEX buyu_rewards.reward_voucher_expiry_idx;
COMMIT;
