-- Buy-U Rewards R06 disposable PostgreSQL runtime verifier.
-- Run ONLY against a disposable scratch database with R02A-R06 installed. Ends in ROLLBACK.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $verify_r06$
DECLARE
  v_admin uuid := gen_random_uuid();
  v_sandbox_buyer uuid := gen_random_uuid();
  v_ordinary_buyer uuid := gen_random_uuid();
  v_seller uuid := gen_random_uuid();
  v_cat text := (SELECT id FROM public.categories LIMIT 1);
  v_area text := (SELECT id FROM public.collection_areas LIMIT 1);
  v_listing uuid := gen_random_uuid();
  v_sandbox_camp uuid;
  v_other_camp uuid;
  v_sandbox_voucher uuid;
  v_cs_id uuid;
  v_cs_total integer;
  v_coupons jsonb;
  v_worker jsonb;
  v_health jsonb;
  v_rejected boolean;
  v_err_state text;
  v_err_msg text;
  v_now timestamptz := clock_timestamp();
BEGIN
  -- 1. Seed synthetic users & listing (global Rewards switches stay FALSE!)
  INSERT INTO auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role) VALUES
    (v_admin, 'r06.admin@ums.edu.my', v_now - interval '5 days', '{"is_admin":true}'::jsonb, '{"full_name":"R06 Admin","faculty":"FKI"}'::jsonb, 'authenticated', 'authenticated'),
    (v_sandbox_buyer, 'r06.sandbox@iluv.ums.edu.my', v_now - interval '5 days', '{}'::jsonb, '{"full_name":"R06 Sandbox","faculty":"FKI","matric_number":"SB060001"}'::jsonb, 'authenticated', 'authenticated'),
    (v_ordinary_buyer, 'r06.ordinary@iluv.ums.edu.my', v_now - interval '5 days', '{}'::jsonb, '{"full_name":"R06 Ordinary","faculty":"FKI","matric_number":"OB060001"}'::jsonb, 'authenticated', 'authenticated'),
    (v_seller, 'r06.seller@iluv.ums.edu.my', v_now - interval '5 days', '{}'::jsonb, '{"full_name":"R06 Seller","faculty":"FKI","matric_number":"SL060001"}'::jsonb, 'authenticated', 'authenticated');

  INSERT INTO public.admin_users (user_id, active) VALUES (v_admin, true) ON CONFLICT (user_id) DO UPDATE SET active = true;

  INSERT INTO public.listings (id, seller_id, title, description, kind, price_sen, quantity, reserved_quantity, status, category_id, collection_area_id, is_food, availability_mode)
  VALUES (v_listing, v_seller, 'R06 Sandbox Book', 'Synthetic item for R06 isolated sandbox verification', 'pre_loved', 2000, 10, 0, 'published', v_cat, v_area, false, 'ready');

  -- Admin creates low-budget sandbox campaign (RM 20 budget, 0 points) and a separate non-sandbox campaign
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  v_sandbox_camp := public.save_reward_coupon_campaign(
    NULL, 'R06 Sandbox RM3', 'Isolated sandbox verification campaign', 300, 1500, 0, 5, 5, 2000,
    v_now - interval '1 hour', v_now + interval '2 days', 1::smallint,
    ARRAY['pre_loved']::text[], 'active', 'R06 sandbox test campaign'
  );
  v_other_camp := public.save_reward_coupon_campaign(
    NULL, 'R06 Non-Sandbox RM3', 'Must stay blocked while switches off', 300, 1500, 0, 5, 5, 2000,
    v_now - interval '1 hour', v_now + interval '2 days', 1::smallint,
    ARRAY['pre_loved']::text[], 'active', 'R06 non-sandbox campaign'
  );

  -- 2. Enforce max 4-hour allowlist window CHECK constraint
  v_rejected := false;
  BEGIN
    INSERT INTO buyu_rewards.sandbox_verification_allowlist (member_id, campaign_id, expires_at, reason)
    VALUES (v_sandbox_buyer, v_sandbox_camp, statement_timestamp() + interval '5 hours', 'Exceeds 4h max');
  EXCEPTION WHEN check_violation THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Allowlist window > 4 hours must be rejected by CHECK constraint';
  END IF;

  -- Allowlist ONLY v_sandbox_buyer for v_sandbox_camp (2-hour window)
  INSERT INTO buyu_rewards.sandbox_verification_allowlist (member_id, campaign_id, expires_at, reason)
  VALUES (v_sandbox_buyer, v_sandbox_camp, statement_timestamp() + interval '2 hours', 'R06 isolated sandbox verification');

  -- 3. Ordinary member is STILL completely blocked (global switches remain FALSE)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_ordinary_buyer::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_ordinary_buyer::text, true);

  v_rejected := false;
  BEGIN
    PERFORM public.issue_reward_coupon(v_sandbox_camp, gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
    IF v_err_state = '55000' AND v_err_msg = 'Rewards coupon issuance is disabled' THEN v_rejected := true;
    ELSE RAISE EXCEPTION 'Unexpected ordinary member issuance error: % / %', v_err_state, v_err_msg; END IF;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Ordinary member must NOT issue sandbox coupon'; END IF;

  INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_ordinary_buyer, v_listing, 1);
  v_coupons := public.get_checkout_reward_coupons(NULL, NULL);
  IF (v_coupons ->> 'discounted_checkout')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Ordinary member must see discounted_checkout=false';
  END IF;

  -- Verify Fix 1: sandbox campaign is completely hidden from ordinary member catalogue in get_my_rewards()
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(public.get_my_rewards(0, 0, 0) -> 'catalog') elem
    WHERE (elem ->> 'id')::uuid = v_sandbox_camp
  ) THEN
    RAISE EXCEPTION 'Sandbox campaign leaked into ordinary member get_my_rewards() catalogue';
  END IF;

  -- 4. Allowlisted sandbox member CANNOT claim non-sandbox campaign, CAN claim & checkout with sandbox campaign
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_sandbox_buyer::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_sandbox_buyer::text, true);

  v_rejected := false;
  BEGIN
    PERFORM public.issue_reward_coupon(v_other_camp, gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
    IF v_err_state = '55000' AND v_err_msg = 'Rewards coupon issuance is disabled' THEN v_rejected := true;
    ELSE RAISE EXCEPTION 'Unexpected non-sandbox camp error: % / %', v_err_state, v_err_msg; END IF;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Allowlisted member must NOT claim non-sandbox campaign'; END IF;

  v_sandbox_voucher := public.issue_reward_coupon(v_sandbox_camp, gen_random_uuid());
  INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_sandbox_buyer, v_listing, 1);
  v_coupons := public.get_checkout_reward_coupons(NULL, NULL);
  IF (v_coupons ->> 'discounted_checkout')::boolean IS NOT TRUE
     OR jsonb_array_length(v_coupons -> 'coupons') <> 1
     OR (v_coupons -> 'coupons' -> 0 ->> 'eligible')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Allowlisted member must see eligible sandbox coupon: %', v_coupons;
  END IF;

  SELECT id, total_paid_sen INTO STRICT v_cs_id, v_cs_total
  FROM public.create_cart_checkout_atomic('r06-sb-cart-01', NULL, NULL, v_sandbox_voucher);
  IF v_cs_total <> 1800 THEN
    RAISE EXCEPTION 'Expected sandbox discounted total 1800, got %', v_cs_total;
  END IF;

  UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-R06-SB1' WHERE id = v_cs_id;
  IF public.confirm_checkout_payment_atomic(v_cs_id, 'BILL-R06-SB1', 'TX-R06-SB1', 1800, '{}'::jsonb) <> 'confirmed_paid' THEN
    RAISE EXCEPTION 'Sandbox discounted checkout payment confirmation failed';
  END IF;

  -- 5. Automatic expiry of allowlist immediately blocks further sandbox issuance
  UPDATE buyu_rewards.sandbox_verification_allowlist
  SET created_at = v_now - interval '3 hours', expires_at = v_now - interval '1 minute'
  WHERE member_id = v_sandbox_buyer;

  v_rejected := false;
  BEGIN
    PERFORM public.issue_reward_coupon(v_sandbox_camp, gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
    IF v_err_state = '55000' AND v_err_msg = 'Rewards coupon issuance is disabled' THEN v_rejected := true;
    ELSE RAISE EXCEPTION 'Unexpected expired allowlist error: % / %', v_err_state, v_err_msg; END IF;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Expired allowlist must block further sandbox issuance'; END IF;

  -- 6. Automated Workers:
  --    (a) Points worker returns 'disabled' while points_capture = false
  v_worker := public.run_rewards_points_worker_batch(5);
  IF v_worker ->> 'status' <> 'disabled' THEN
    RAISE EXCEPTION 'Points worker must return disabled when points_capture=false, got %', v_worker;
  END IF;

  --    (b) Coupon expiry worker continues when coupon_issuance = false and never touches reserved vouchers
  v_worker := public.run_rewards_coupon_expiry_batch(50);
  IF v_worker ->> 'status' <> 'ok' THEN
    RAISE EXCEPTION 'Coupon expiry worker must run while issuance is paused, got %', v_worker;
  END IF;

  --    (c) Enable Stage 1 points_capture in transaction and verify cursor sweep + verification backfill
  CREATE OR REPLACE VIEW buyu_rewards.initial_points_activation AS
    SELECT (clock_timestamp() - interval '1 minute') AS cutoff;
  CREATE OR REPLACE FUNCTION buyu_rewards.policy()
  RETURNS TABLE (rule_version integer, points_capture boolean, coupon_issuance boolean, discounted_checkout boolean, points_cutoff timestamptz)
  LANGUAGE sql STABLE SET search_path = pg_catalog AS $pol$
    SELECT 1, true, false, false, (SELECT cutoff FROM buyu_rewards.initial_points_activation);
  $pol$;

  v_worker := public.run_rewards_points_worker_batch(2);
  IF v_worker ->> 'status' <> 'ok' OR (v_worker ->> 'processed')::integer <> 2 OR (v_worker ->> 'wrapped')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Expected first points batch of 2 non-wrapped, got %', v_worker;
  END IF;
  v_worker := public.run_rewards_points_worker_batch(10);
  IF v_worker ->> 'status' <> 'ok' OR (v_worker ->> 'wrapped')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected second points batch to finish sweep and wrap, got %', v_worker;
  END IF;
  -- Verify existing verified accounts received one-time 20-pt verification backfill!
  IF buyu_rewards.point_balance((SELECT reward_subject_id FROM public.profiles WHERE id = v_ordinary_buyer)) <> 20 THEN
    RAISE EXCEPTION 'Expected 20-pt verification backfill for ordinary verified member';
  END IF;

  --    (d) Ops health & admin_get_late_payment_reviews
  v_health := public.get_rewards_ops_health();
  IF (v_health -> 'checkpoints' -> 'points_reconciliation' ->> 'last_outcome') <> 'ok'
     OR (v_health -> 'checkpoints' -> 'coupon_expiry' ->> 'last_outcome') <> 'ok' THEN
    RAISE EXCEPTION 'Ops health checkpoints missing: %', v_health;
  END IF;

  -- Verify Fix 3: reservation worker cursor advances past a retained unresolved reservation
  DECLARE
    v_v_ret1 uuid;
    v_v_ret2 uuid;
    v_cs_ret1 uuid;
    v_cs_ret2 uuid;
    v_batch1 uuid[];
    v_batch2 uuid[];
  BEGIN
    UPDATE buyu_rewards.sandbox_verification_allowlist
    SET created_at = v_now, expires_at = v_now + interval '2 hours'
    WHERE member_id = v_sandbox_buyer;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_sandbox_buyer::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_sandbox_buyer::text, true);
    v_v_ret1 := public.issue_reward_coupon(v_sandbox_camp, gen_random_uuid());
    v_v_ret2 := public.issue_reward_coupon(v_sandbox_camp, gen_random_uuid());

    INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_sandbox_buyer, v_listing, 1);
    SELECT id INTO STRICT v_cs_ret1 FROM public.create_cart_checkout_atomic('r06-ret-01', NULL, NULL, v_v_ret1);
    UPDATE public.checkout_sessions SET status = 'expired', bill_creation_state = 'ready', bill_code = 'BILL-RET-1' WHERE id = v_cs_ret1;

    INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_sandbox_buyer, v_listing, 1);
    SELECT id INTO STRICT v_cs_ret2 FROM public.create_cart_checkout_atomic('r06-ret-02', NULL, NULL, v_v_ret2);
    UPDATE public.checkout_sessions SET status = 'expired', bill_creation_state = 'ready', bill_code = 'BILL-RET-2' WHERE id = v_cs_ret2;

    SELECT array_agg(voucher_id) INTO v_batch1 FROM public.get_rewards_unresolved_reservations_batch(0, 1);
    SELECT array_agg(voucher_id) INTO v_batch2 FROM public.get_rewards_unresolved_reservations_batch(0, 1);
    IF cardinality(v_batch1) <> 1 OR cardinality(v_batch2) <> 1 OR v_batch1[1] = v_batch2[1] THEN
      RAISE EXCEPTION 'Reservation cursor did not advance past retained voucher: b1=%, b2=%', v_batch1, v_batch2;
    END IF;
  END;

  -- Verify Fix 2: record_sandbox_verification rejects missing/incomplete evidence (55000)
  v_rejected := false;
  BEGIN
    PERFORM buyu_rewards.record_sandbox_verification(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'Incomplete test');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
    IF v_err_state = '55000' AND v_err_msg = 'Live sandbox checklist lacks durable financial evidence' THEN v_rejected := true;
    ELSE RAISE EXCEPTION 'Unexpected record_sandbox_verification error: % / %', v_err_state, v_err_msg; END IF;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'record_sandbox_verification must reject incomplete evidence';
  END IF;

  -- Positive Stage 3 evidence-recording & activation gate test (RM3 standard + RM5 minimum + nonpayment + late-payment)
  DECLARE
    v_sb_buyer2 uuid := gen_random_uuid();
    v_listing_rm5 uuid := gen_random_uuid();
    v_rm5_camp uuid;
    v_v_min uuid;
    v_v_np uuid;
    v_v_lp uuid;
    v_cs_min uuid;
    v_cs_np uuid;
    v_cs_lp uuid;
    v_np_ev_id uuid;
  BEGIN
    -- Temporarily restore pre-activation policy so second sandbox campaign can be allowlisted
    DROP VIEW buyu_rewards.initial_points_activation;
    CREATE OR REPLACE FUNCTION buyu_rewards.policy()
    RETURNS TABLE (rule_version integer, points_capture boolean, coupon_issuance boolean, discounted_checkout boolean, points_cutoff timestamptz)
    LANGUAGE sql STABLE SET search_path = pg_catalog AS $pol0$
      SELECT 1, false, false, false, NULL::timestamptz;
    $pol0$;

    INSERT INTO auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role)
    VALUES (v_sb_buyer2, 'r06.sandbox2@iluv.ums.edu.my', v_now - interval '5 days', '{}'::jsonb, '{"full_name":"R06 Sandbox 2","faculty":"FKI","matric_number":"SB060002"}'::jsonb, 'authenticated', 'authenticated');

    INSERT INTO public.listings (id, seller_id, title, description, kind, price_sen, quantity, reserved_quantity, status, category_id, collection_area_id, is_food, availability_mode)
    VALUES (v_listing_rm5, v_seller, 'R06 Sandbox RM5 Item', 'Synthetic RM5 item for 100pct discount sandbox test', 'business', 500, 10, 0, 'published', v_cat, v_area, false, 'ready');

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    v_rm5_camp := public.save_reward_coupon_campaign(
      NULL, 'R06 Sandbox RM5 Full', '100pct discount sandbox campaign', 500, 500, 0, 5, 5, 2500,
      v_now - interval '1 hour', v_now + interval '2 days', 1::smallint,
      ARRAY['business']::text[], 'active', 'R06 RM5 sandbox campaign'
    );

    INSERT INTO buyu_rewards.sandbox_verification_allowlist (member_id, campaign_id, expires_at, reason)
    VALUES (v_sb_buyer2, v_rm5_camp, v_now + interval '2 hours', 'R06 RM5 100pct sandbox scenario');

    -- Scenario 2: RM5 - RM5 + RM1 FPX = RM1 (100 sen) minimum checkout
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_sb_buyer2::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_sb_buyer2::text, true);
    v_v_min := public.issue_reward_coupon(v_rm5_camp, gen_random_uuid());
    INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_sb_buyer2, v_listing_rm5, 1);
    SELECT id INTO STRICT v_cs_min FROM public.create_cart_checkout_atomic('r06-sb-min-01', NULL, NULL, v_v_min);
    UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-R06-MIN1' WHERE id = v_cs_min;
    IF public.confirm_checkout_payment_atomic(v_cs_min, 'BILL-R06-MIN1', 'TX-R06-MIN1', 100, '{}'::jsonb) <> 'confirmed_paid' THEN
      RAISE EXCEPTION 'RM5 minimum sandbox checkout failed';
    END IF;

    -- Scenario 3: provider_bill_final_nonpayment
    v_v_np := public.issue_reward_coupon(v_rm5_camp, gen_random_uuid());
    INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_sb_buyer2, v_listing_rm5, 1);
    SELECT id INTO STRICT v_cs_np FROM public.create_cart_checkout_atomic('r06-sb-np-01', NULL, NULL, v_v_np);
    UPDATE public.checkout_sessions SET status = 'cancelled', bill_creation_state = 'ready', bill_code = 'BILL-R06-NP1' WHERE id = v_cs_np;
    IF public.release_reserved_coupon_after_nonpayment_atomic(
      v_cs_np, 'provider_bill_final_nonpayment', 'BILL-R06-NP1', clock_timestamp(),
      '{"bill_finality_confirmed":true,"unfiltered_transactions_checked":true,"has_paid_or_pending":false}'::jsonb
    ) <> 'released_available' THEN
      RAISE EXCEPTION 'Sandbox nonpayment release failed';
    END IF;
    SELECT id INTO STRICT v_np_ev_id FROM buyu_rewards.reward_coupon_nonpayment_evidence WHERE checkout_session_id = v_cs_np LIMIT 1;

    -- Scenario 4: resolved refunded_late_payment
    v_v_lp := public.issue_reward_coupon(v_rm5_camp, gen_random_uuid());
    INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_sb_buyer2, v_listing_rm5, 1);
    SELECT id INTO STRICT v_cs_lp FROM public.create_cart_checkout_atomic('r06-sb-lp-01', NULL, NULL, v_v_lp);
    UPDATE public.checkout_sessions SET status = 'expired', bill_creation_state = 'ready', bill_code = 'BILL-R06-LP1' WHERE id = v_cs_lp;
    IF public.confirm_checkout_payment_atomic(v_cs_lp, 'BILL-R06-LP1', 'TX-R06-LP1', 100, '{}'::jsonb) <> 'late_payment_reconciliation' THEN
      RAISE EXCEPTION 'Sandbox late payment did not enter review';
    END IF;
    PERFORM public.record_late_payment_resolution_evidence_atomic(
      v_cs_lp, 'refunded_late_payment', 'TX-R06-LP1', 100, 'SIM-LATE-RFD-SB01', clock_timestamp(), '{"channel":"simulated_refund"}'::jsonb
    );
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    IF public.admin_resolve_late_payment_coupon_atomic(v_cs_lp, 'refunded_late_payment', 'Sandbox late refund', '{}'::jsonb) <> 'released_available' THEN
      RAISE EXCEPTION 'Sandbox late payment resolution failed';
    END IF;

    -- Record durable sandbox verification evidence (must SUCCEED!)
    PERFORM buyu_rewards.record_sandbox_verification(v_cs_id, v_cs_min, v_np_ev_id, v_cs_lp, 'R06 local disposable positive check');
    IF NOT EXISTS (SELECT 1 FROM buyu_rewards.sandbox_verification_evidence WHERE singleton) THEN
      RAISE EXCEPTION 'Expected durable sandbox_verification_evidence row';
    END IF;
  END;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM * FROM public.admin_get_late_payment_reviews();

  RAISE NOTICE 'R06_DISPOSABLE_VERIFY_PASS';
END
$verify_r06$;

ROLLBACK;
