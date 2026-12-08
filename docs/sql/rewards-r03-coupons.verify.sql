-- Disposable localhost only. Fixtures and policy changes roll back.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SET LOCAL transaction_timeout = '45s';

-- BEGIN FIXTURE HELPERS
CREATE FUNCTION pg_temp.check_coupon(ok boolean, reason text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION '%', reason; END IF;
END;
$$;

CREATE FUNCTION pg_temp.member(kind text DEFAULT 'student', confirmed boolean DEFAULT true)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  uid uuid := gen_random_uuid();
  suffix text := replace(uid::text, '-', '');
BEGIN
  INSERT INTO auth.users (id, email, aud, role, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  VALUES (uid, 'r03-' || suffix || CASE WHEN kind = 'student' THEN '@iluv.ums.edu.my' ELSE '@ums.edu.my' END,
    'authenticated', 'authenticated', CASE WHEN confirmed THEN now() - interval '2 days' END,
    jsonb_build_object('is_admin', kind = 'admin'),
    jsonb_build_object('full_name', 'R03 Fixture', 'faculty', 'FKI', 'matric_number', 'R' || left(suffix,15)));
  IF kind = 'admin' THEN
    INSERT INTO public.admin_users (user_id,active) VALUES (uid,true) ON CONFLICT (user_id) DO UPDATE SET active = true;
  END IF;
  RETURN uid;
END;
$$;

CREATE FUNCTION pg_temp.actor(uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role','authenticated','sub',uid)::text,true);
END;
$$;
-- END FIXTURE HELPERS

CREATE TEMP TABLE r03_state (member_id uuid, staff_id uuid, unverified_id uuid, admin_id uuid,
  paid_id uuid, free_id uuid, paid_voucher uuid, free_voucher uuid, reserved_voucher uuid);
INSERT INTO r03_state (member_id, staff_id, unverified_id, admin_id)
VALUES (pg_temp.member(), pg_temp.member('staff'), pg_temp.member('student',false), pg_temp.member('admin'));

DO $$
DECLARE
  s r03_state;
BEGIN
  SELECT * INTO STRICT s FROM r03_state;
  PERFORM pg_temp.actor(s.member_id);
  BEGIN
    PERFORM public.issue_reward_coupon(gen_random_uuid(), gen_random_uuid());
    RAISE EXCEPTION 'default-off issuance permitted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN
    PERFORM pg_temp.check_coupon(SQLERRM = 'Rewards coupon issuance is disabled','wrong default-off result');
  END;
  BEGIN
    PERFORM public.admin_reward_coupon_campaigns();
    RAISE EXCEPTION 'member gained campaign administration';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM pg_temp.actor(s.admin_id);
  BEGIN
    PERFORM public.adjust_reward_points(s.member_id,200,s.member_id,'Never activated');
    RAISE EXCEPTION 'correction before activation allowed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN
    PERFORM pg_temp.check_coupon(SQLERRM = 'Rewards has never been activated','wrong correction gate result');
  END;
END;
$$;

CREATE VIEW buyu_rewards.initial_points_activation AS SELECT now() - interval '1 day' AS cutoff;
CREATE OR REPLACE FUNCTION buyu_rewards.policy()
RETURNS TABLE (rule_version integer, points_capture boolean, coupon_issuance boolean, discounted_checkout boolean, points_cutoff timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT 1, true, true, true, cutoff FROM buyu_rewards.initial_points_activation;
$$;

DO $$
DECLARE
  s r03_state;
  paid uuid;
  free uuid;
  debit uuid;
  claim_paid uuid := gen_random_uuid();
  voucher uuid;
  reserved uuid;
  checkout uuid := gen_random_uuid();
  old_terms record;
  audit bigint;
  end_time timestamptz := clock_timestamp() + interval '3 seconds';
BEGIN
  SELECT * INTO STRICT s FROM r03_state;
  PERFORM pg_temp.actor(s.admin_id);
  PERFORM pg_temp.check_coupon((SELECT array_agg(discount_sen ORDER BY discount_sen)
    FROM public.reward_coupon_presets()) = ARRAY[100,300], 'pilot presets');
  paid := public.save_reward_coupon_campaign(NULL,'Pilot RM1','Fixture',100,500,200,2,1,100,
    now()-interval '1 day',end_time,30::smallint,ARRAY['pre_loved','business','service'],'active','Test setup');
  free := public.save_reward_coupon_campaign(NULL,'Free RM3','Fixture',300,1500,0,3,1,600,
    now()-interval '1 day',end_time,1::smallint,ARRAY['business'],'scheduled','Test setup');
  debit := public.adjust_reward_points(s.member_id,200,s.member_id,'Fixture points');
  PERFORM pg_temp.check_coupon(EXISTS (
    SELECT 1 FROM buyu_rewards.reward_point_ledger l JOIN public.admin_audit_logs a ON a.id = l.audit_log_id
    WHERE l.id = debit AND l.points_delta = 200 AND l.reason = 'Fixture points'
      AND a.admin_id = s.admin_id AND a.target_id = s.member_id AND a.action = 'rewards_points_adjusted'),
    'correction audit missing member, signed delta, reason or verified administrator');
  BEGIN
    PERFORM public.adjust_reward_points(s.member_id,1,gen_random_uuid(),' ');
    RAISE EXCEPTION 'correction accepted without a reason';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  PERFORM public.adjust_reward_points(s.staff_id,-20,s.staff_id,'Fixture debt');
  PERFORM pg_temp.check_coupon(debit = public.adjust_reward_points(s.member_id,200,s.member_id,'Fixture points'),
    'points correction replay');
  BEGIN
    PERFORM public.adjust_reward_points(s.staff_id,200,s.member_id,'Fixture points');
    RAISE EXCEPTION 'conflicting correction replay accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  SELECT created_audit_log_id INTO audit FROM buyu_rewards.reward_voucher_campaigns WHERE id = paid;
  PERFORM pg_temp.check_coupon(EXISTS (SELECT 1 FROM public.admin_audit_logs WHERE id = audit AND admin_id = s.admin_id),
    'campaign audit has wrong actor');
  PERFORM pg_temp.actor(s.unverified_id);
  BEGIN
    PERFORM public.issue_reward_coupon(free,gen_random_uuid());
    RAISE EXCEPTION 'unverified member claimed coupon';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM pg_temp.actor(s.staff_id);
  BEGIN
    PERFORM public.issue_reward_coupon(paid,gen_random_uuid());
    RAISE EXCEPTION 'insufficient points allowed';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN
    PERFORM pg_temp.check_coupon(SQLERRM = 'Insufficient BU Points','wrong insufficient balance result');
  END;
  UPDATE r03_state SET free_voucher = public.issue_reward_coupon(free,gen_random_uuid());
  PERFORM pg_temp.check_coupon((SELECT v.points_cost = 0 AND v.redemption_ledger_id IS NULL
    FROM buyu_rewards.reward_user_vouchers v JOIN r03_state fixture ON fixture.free_voucher = v.id),
    'zero-cost claim by member with debt wrote a redemption');
  BEGIN
    PERFORM public.issue_reward_coupon(free,gen_random_uuid());
    RAISE EXCEPTION 'per-account limit allowed another free claim';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN
    PERFORM pg_temp.check_coupon(SQLERRM = 'Coupon issuance limit reached','wrong per-account result');
  END;
  PERFORM pg_temp.actor(s.member_id);
  reserved := public.issue_reward_coupon(free,gen_random_uuid());
  INSERT INTO public.checkout_sessions
    (id, checkout_code, buyer_id, source, idempotency_key, combined_subtotal_sen, total_paid_sen, payment_deadline)
  VALUES (checkout, 'R03-' || checkout, s.member_id, 'cart', checkout::text, 1500, 1600, now() + interval '30 minutes');
  -- Model an already-held reservation without implementing R05 payment handling.
  UPDATE buyu_rewards.reward_user_vouchers SET status = 'reserved', reserved_at = clock_timestamp(),
    reserved_checkout_id = checkout WHERE id = reserved;
  voucher := public.issue_reward_coupon(paid,claim_paid);
  PERFORM pg_temp.check_coupon(voucher = public.issue_reward_coupon(paid,claim_paid),'duplicate issued again');
  BEGIN
    PERFORM public.issue_reward_coupon(free,claim_paid);
    RAISE EXCEPTION 'conflicting issuance replay accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  SELECT discount_sen,minimum_spend_sen,points_cost,expires_at INTO old_terms
  FROM buyu_rewards.reward_user_vouchers WHERE id = voucher;
  PERFORM pg_temp.check_coupon(old_terms.expires_at = end_time, 'campaign end did not bound expiry');
  PERFORM pg_temp.actor(s.admin_id);
  PERFORM public.save_reward_coupon_campaign(paid,'Paused','Fixture',50,450,250,2,1,100,
    now()-interval '1 day',end_time,29::smallint,ARRAY['service'],'paused','Test pause');
  PERFORM pg_temp.check_coupon((SELECT (discount_sen,minimum_spend_sen,points_cost,expires_at)
    = (old_terms.discount_sen,old_terms.minimum_spend_sen,old_terms.points_cost,old_terms.expires_at)
    FROM buyu_rewards.reward_user_vouchers WHERE id = voucher),'issued terms changed');
  PERFORM pg_temp.check_coupon((SELECT issued = 1 AND outstanding_sen = 100 AND uncommitted_sen = 0
    FROM public.admin_reward_coupon_campaigns() WHERE (campaign->>'id')::uuid = paid), 'campaign usage before expiry');
  PERFORM pg_temp.actor(s.member_id);
  PERFORM pg_temp.check_coupon(public.issue_reward_coupon(paid,claim_paid) = voucher, 'paused replay failed');
  BEGIN
    PERFORM public.issue_reward_coupon(paid,gen_random_uuid());
    RAISE EXCEPTION 'paused campaign issued coupon';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN
    PERFORM pg_temp.check_coupon(SQLERRM = 'Coupon campaign is unavailable','wrong paused result');
  END;
  UPDATE r03_state SET paid_id = paid, free_id = free, paid_voucher = voucher, reserved_voucher = reserved;
END;
$$;

CREATE OR REPLACE FUNCTION buyu_rewards.policy()
RETURNS TABLE (rule_version integer, points_capture boolean, coupon_issuance boolean, discounted_checkout boolean, points_cutoff timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT 1, true, false, false, cutoff FROM buyu_rewards.initial_points_activation;
$$;

SELECT pg_sleep(3.1);
SELECT pg_temp.check_coupon((SELECT NOT coupon_issuance FROM buyu_rewards.policy()), 'issuance must be paused');
SELECT pg_temp.check_coupon(buyu_rewards.expire_coupons(100) = 2, 'expected free and paid expiry');
SELECT pg_temp.check_coupon(buyu_rewards.expire_coupons(100) = 0, 'expiry not idempotent');
DO $$
DECLARE
  s r03_state;
BEGIN
  SELECT * INTO STRICT s FROM r03_state;
  PERFORM pg_temp.check_coupon((SELECT count(*) = 2 FROM buyu_rewards.reward_user_vouchers
    WHERE id IN (s.paid_voucher,s.free_voucher) AND status = 'expired'), 'terminal states');
  PERFORM pg_temp.check_coupon(EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers
    WHERE id = s.reserved_voucher AND status = 'reserved' AND expires_at < statement_timestamp()),
    'expiry touched a reservation with no final payment evidence');
  PERFORM pg_temp.check_coupon((SELECT buyu_rewards.point_balance(p.reward_subject_id) = 200
    FROM public.profiles p WHERE id = s.member_id), 'paid points restored');
  PERFORM pg_temp.check_coupon((SELECT buyu_rewards.point_balance(p.reward_subject_id) = -20
    FROM public.profiles p WHERE id = s.staff_id), 'free expiry changed a negative points balance');
  PERFORM pg_temp.actor(s.admin_id);
  PERFORM pg_temp.check_coupon((SELECT issued = 1 AND expired = 1 AND outstanding_sen = 0 AND uncommitted_sen = 100
    FROM public.admin_reward_coupon_campaigns() WHERE (campaign->>'id')::uuid = s.paid_id), 'expiry reset quota or retained budget');
  PERFORM pg_temp.check_coupon((SELECT issued = 2 AND expired = 1 AND reserved = 1 AND outstanding_sen = 300
    FROM public.admin_reward_coupon_campaigns() WHERE (campaign->>'id')::uuid = s.free_id), 'reserved commitment was lost');
END;
$$;
ROLLBACK;
SELECT 'R03_RUNTIME_PASS';
