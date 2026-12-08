-- Buy-U Rewards R05 disposable PostgreSQL runtime verifier.
-- Run ONLY against a disposable scratch database created from rewards_baseline.
-- Ends in ROLLBACK so no synthetic fixture data persists.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $verify_r05$
DECLARE
  v_admin uuid := gen_random_uuid();
  v_buyer uuid := gen_random_uuid();
  v_other_buyer uuid := gen_random_uuid();
  v_seller1 uuid := gen_random_uuid();
  v_seller2 uuid := gen_random_uuid();
  v_boundary_buyer uuid := gen_random_uuid();
  v_boundary_seller uuid := gen_random_uuid();
  v_cat text;
  v_area text;
  v_listing_preloved1 uuid := gen_random_uuid();
  v_listing_business1 uuid := gen_random_uuid();
  v_listing_service2 uuid := gen_random_uuid();
  v_listing_preloved2 uuid := gen_random_uuid();
  v_listing_b499 uuid := gen_random_uuid();
  v_listing_b500 uuid := gen_random_uuid();
  v_campaign_id uuid;
  v_campaign_100pct uuid;
  v_voucher_id uuid;
  v_voucher_100 uuid;
  v_voucher_cancel uuid;
  v_voucher_exp uuid;
  v_voucher_late uuid;
  v_voucher_settle uuid;
  v_subject uuid;
  v_cs_id uuid;
  v_cs_code text;
  v_cs_total integer;
  v_o1_id uuid;
  v_o2_id uuid;
  v_o1_disc integer;
  v_dispute_id uuid;
  v_refund_id uuid;
  v_attempt_token uuid;
  v_split record;
  v_outcome text;
  v_rep_id uuid;
  v_bal numeric;
  v_rejected boolean;
  v_err_state text;
  v_err_msg text;
  v_now timestamptz := clock_timestamp();
BEGIN
  -- 1. Pure integer-sen refund split invariants
  SELECT * INTO STRICT v_split FROM buyu_rewards.calculate_coupon_refund_split(2000, 300, 1000);
  IF v_split.buyer_refund_sen <> 850 OR v_split.subsidy_recovery_sen <> 150 THEN
    RAISE EXCEPTION 'Expected 850/150 split, got %/%', v_split.buyer_refund_sen, v_split.subsidy_recovery_sen;
  END IF;

  SELECT * INTO STRICT v_split FROM buyu_rewards.calculate_coupon_refund_split(2000, 300, 2000);
  IF v_split.buyer_refund_sen <> 1700 OR v_split.subsidy_recovery_sen <> 300 THEN
    RAISE EXCEPTION 'Expected full 1700/300 split, got %/%', v_split.buyer_refund_sen, v_split.subsidy_recovery_sen;
  END IF;

  SELECT * INTO STRICT v_split FROM buyu_rewards.calculate_coupon_refund_split(500, 500, 500);
  IF v_split.buyer_refund_sen <> 0 OR v_split.subsidy_recovery_sen <> 500 THEN
    RAISE EXCEPTION 'Expected 100pct discount 0/500 split, got %/%', v_split.buyer_refund_sen, v_split.subsidy_recovery_sen;
  END IF;

  -- Seed synthetic members and listings
  SELECT id INTO v_cat FROM public.categories LIMIT 1;
  SELECT id INTO v_area FROM public.collection_areas LIMIT 1;

  INSERT INTO auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role)
  VALUES
    (v_admin, 'admin.r05@ums.edu.my', v_now - interval '10 days', '{"is_admin":true}'::jsonb, '{"full_name":"Admin R05","faculty":"FKI"}'::jsonb, 'authenticated', 'authenticated'),
    (v_buyer, 'buyer.r05@iluv.ums.edu.my', v_now - interval '10 days', '{}'::jsonb, '{"full_name":"Buyer R05","faculty":"FKI","matric_number":"BR050001"}'::jsonb, 'authenticated', 'authenticated'),
    (v_other_buyer, 'other.r05@iluv.ums.edu.my', v_now - interval '10 days', '{}'::jsonb, '{"full_name":"Other R05","faculty":"FKI","matric_number":"BR050002"}'::jsonb, 'authenticated', 'authenticated'),
    (v_seller1, 'seller1.r05@iluv.ums.edu.my', v_now - interval '10 days', '{}'::jsonb, '{"full_name":"Seller 1","faculty":"FKI","matric_number":"SR050001"}'::jsonb, 'authenticated', 'authenticated'),
    (v_seller2, 'seller2.r05@iluv.ums.edu.my', v_now - interval '10 days', '{}'::jsonb, '{"full_name":"Seller 2","faculty":"FKI","matric_number":"SR050002"}'::jsonb, 'authenticated', 'authenticated'),
    (v_boundary_buyer, 'bbound.r05@iluv.ums.edu.my', v_now - interval '10 days', '{}'::jsonb, '{"full_name":"Bound Buyer","faculty":"FKI","matric_number":"BB050001"}'::jsonb, 'authenticated', 'authenticated'),
    (v_boundary_seller, 'sbound.r05@iluv.ums.edu.my', v_now - interval '10 days', '{}'::jsonb, '{"full_name":"Bound Seller","faculty":"FKI","matric_number":"BS050001"}'::jsonb, 'authenticated', 'authenticated');

  INSERT INTO public.admin_users (user_id, active) VALUES (v_admin, true) ON CONFLICT (user_id) DO UPDATE SET active = true;
  SELECT reward_subject_id INTO STRICT v_subject FROM public.profiles WHERE id = v_buyer;

  INSERT INTO public.listings (id, seller_id, title, description, kind, price_sen, quantity, reserved_quantity, status, category_id, collection_area_id, is_food, packaged_food_acknowledged, availability_mode, accepting_requests)
  VALUES
    (v_listing_preloved1, v_seller1, 'Preloved Book', 'Synthetic preloved book listing for R05 verification', 'pre_loved', 1000, 15, 0, 'published', v_cat, v_area, false, false, 'ready', true),
    (v_listing_business1, v_seller1, 'Campus Snacks', 'Synthetic campus snacks listing for R05 verification', 'business', 500, 15, 0, 'published', v_cat, v_area, true, true, 'ready', true),
    (v_listing_service2, v_seller2, 'Design Service', 'Synthetic design service listing for R05 verification', 'service', 1000, 1, 0, 'published', v_cat, v_area, false, false, 'ready', true),
    (v_listing_preloved2, v_seller2, 'Preloved Lamp', 'Synthetic preloved lamp listing for R05 verification', 'pre_loved', 1000, 15, 0, 'published', v_cat, v_area, false, false, 'ready', true),
    (v_listing_b499, v_boundary_seller, 'Boundary 499', 'Synthetic RM4.99 boundary test item for R05', 'pre_loved', 499, 10, 0, 'published', v_cat, v_area, false, false, 'ready', true),
    (v_listing_b500, v_boundary_seller, 'Boundary 500', 'Synthetic RM5.00 boundary test item for R05', 'pre_loved', 500, 10, 0, 'published', v_cat, v_area, false, false, 'ready', true);

  -- 2. Full-price checkout / payment / refund WHILE R05 is installed and ALL 3 Rewards controls are OFF
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other_buyer::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_other_buyer::text, true);

  -- Verify discounted checkout is blocked with exact SQLSTATE 55000 while switches are OFF
  INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_other_buyer, v_listing_preloved1, 1);
  v_rejected := false;
  BEGIN
    PERFORM public.create_cart_checkout_atomic('r05-off-disc-01', NULL, NULL, gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
    IF v_err_state = '55000' AND v_err_msg = 'DISCOUNTED_CHECKOUT_DISABLED' THEN
      v_rejected := true;
    ELSE
      RAISE EXCEPTION 'Unexpected error when discounted_checkout=false: % / %', v_err_state, v_err_msg;
    END IF;
  END;
  IF NOT v_rejected OR EXISTS (SELECT 1 FROM public.checkout_sessions WHERE idempotency_key = 'r05-off-disc-01') THEN
    RAISE EXCEPTION 'Discounted checkout must be rejected with unchanged DB state when switch is OFF';
  END IF;

  -- Full-price checkout succeeds cleanly with switches OFF
  SELECT id, total_paid_sen INTO STRICT v_cs_id, v_cs_total
  FROM public.create_cart_checkout_atomic('r05-off-full-01', NULL, NULL, NULL);
  IF v_cs_total <> 1100 THEN
    RAISE EXCEPTION 'Expected full-price total 1100 with switches OFF, got %', v_cs_total;
  END IF;
  UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-OFF-01' WHERE id = v_cs_id;
  v_outcome := public.confirm_checkout_payment_atomic(v_cs_id, 'BILL-OFF-01', 'TX-OFF-01', 1100, '{}'::jsonb);
  IF v_outcome <> 'confirmed_paid' THEN
    RAISE EXCEPTION 'Full-price payment failed while Rewards switches OFF: %', v_outcome;
  END IF;

  -- Full-price partial refund succeeds cleanly with switches OFF (buyer_refund=500, subsidy_recovery=0)
  SELECT id INTO STRICT v_o1_id FROM public.orders WHERE checkout_session_id = v_cs_id;
  UPDATE public.orders SET status = 'disputed' WHERE id = v_o1_id;
  INSERT INTO public.order_disputes (dispute_code, order_id, opened_by, reporter_role, reason, reason_code, description, status, previous_order_status)
  VALUES ('DSP-OFF-01', v_o1_id, v_other_buyer, 'buyer', 'Minor defect', 'other', 'Full-price refund test with R05 off', 'open', 'paid')
  RETURNING id INTO v_dispute_id;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM public.admin_mark_dispute_under_review_atomic(v_dispute_id, 'Off-switch review');
  PERFORM public.admin_resolve_order_dispute_atomic(v_dispute_id, 'partial_refund', 'Full-price partial refund.', 500, 'Off test', true, true);
  SELECT id INTO STRICT v_refund_id FROM public.order_refunds WHERE dispute_id = v_dispute_id;
  IF (SELECT buyer_refund_sen FROM public.order_refunds WHERE id = v_refund_id) <> 500
     OR (SELECT subsidy_recovery_sen FROM public.order_refunds WHERE id = v_refund_id) <> 0 THEN
    RAISE EXCEPTION 'Full-price refund split must have 0 subsidy_recovery_sen';
  END IF;
  SELECT attempt_token INTO STRICT v_attempt_token FROM public.claim_order_refund_execution_atomic(v_refund_id, v_admin);
  PERFORM public.record_provider_attempt_outcome_atomic(v_attempt_token, 'succeeded', 'SIM-RFD-OFF01', NULL);
  v_outcome := public.finalize_order_refund_atomic(v_refund_id, v_attempt_token, 'succeeded', 'SIM-RFD-OFF01', NULL);
  IF v_outcome <> 'succeeded' THEN
    RAISE EXCEPTION 'Full-price refund finalize failed while switches OFF: %', v_outcome;
  END IF;

  -- Seller withdrawal protection: an order with a reserved/paid payout_allocation cannot be resolved/disputed
  DECLARE
    v_w_id uuid := gen_random_uuid();
    v_dispute_block uuid;
  BEGIN
    INSERT INTO public.payout_requests (id, seller_id, withdrawal_code, amount_sen, bank_snapshot, status)
    VALUES (v_w_id, v_seller1, 'WDR-R05-01', 490, '{"bank_name":"Maybank","account_number":"1234567890","account_holder":"Seller 1"}'::jsonb, 'pending');
    INSERT INTO public.payout_allocations (payout_request_id, order_id, seller_id, allocated_sen, status)
    VALUES (v_w_id, v_o1_id, v_seller1, 490, 'reserved');
    UPDATE public.orders SET status = 'disputed', dispute_settled_at = NULL WHERE id = v_o1_id;
    INSERT INTO public.order_disputes (dispute_code, order_id, opened_by, reporter_role, reason, reason_code, description, status, previous_order_status)
    VALUES ('DSP-WDR-01', v_o1_id, v_other_buyer, 'buyer', 'Blocked by payout', 'other', 'Payout protection test', 'open', 'completed')
    RETURNING id INTO v_dispute_block;
    PERFORM public.admin_mark_dispute_under_review_atomic(v_dispute_block, 'Payout review');

    v_rejected := false;
    BEGIN
      PERFORM public.admin_resolve_order_dispute_atomic(v_dispute_block, 'full_refund', 'Should fail due to payout', NULL, 'test', false, false);
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
      IF v_err_state = 'P0001' AND v_err_msg = 'ORDER_NOT_DISPUTABLE' THEN
        v_rejected := true;
      ELSE
        RAISE EXCEPTION 'Unexpected error on payout-protected order dispute: % / %', v_err_state, v_err_msg;
      END IF;
    END;
    IF NOT v_rejected THEN
      RAISE EXCEPTION 'Expected ORDER_NOT_DISPUTABLE when payout_allocation is reserved';
    END IF;
  END;

  -- Enable transaction-local test policy for Rewards tests (rolled back at end of transaction)
  CREATE OR REPLACE VIEW buyu_rewards.initial_points_activation AS
    SELECT (clock_timestamp() - interval '1 day') AS cutoff;

  CREATE OR REPLACE FUNCTION buyu_rewards.policy()
  RETURNS TABLE (rule_version integer, points_capture boolean, coupon_issuance boolean, discounted_checkout boolean, points_cutoff timestamptz)
  LANGUAGE sql STABLE SET search_path = pg_catalog AS $pol$
    SELECT 1, true, true, true, (SELECT cutoff FROM buyu_rewards.initial_points_activation);
  $pol$;

  -- Set admin session to create campaigns
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);

  v_campaign_id := public.save_reward_coupon_campaign(
    NULL, 'RM3 Pre-loved Promo', 'Test campaign', 300, 1500, 0, 10, 6, 3000,
    v_now - interval '1 hour', v_now + interval '10 days', 7::smallint,
    ARRAY['pre_loved']::text[], 'active', 'R05 verifier campaign'
  );

  v_campaign_100pct := public.save_reward_coupon_campaign(
    NULL, 'RM5 Full Cover', '100pct merchandise discount', 500, 500, 0, 10, 5, 5000,
    v_now - interval '1 hour', v_now + interval '10 days', 7::smallint,
    ARRAY['business']::text[], 'active', 'R05 verifier 100pct campaign'
  );

  -- Switch to buyer session & claim vouchers
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);

  v_voucher_id := public.issue_reward_coupon(v_campaign_id, gen_random_uuid());
  v_voucher_100 := public.issue_reward_coupon(v_campaign_100pct, gen_random_uuid());
  v_voucher_cancel := public.issue_reward_coupon(v_campaign_id, gen_random_uuid());
  v_voucher_exp := public.issue_reward_coupon(v_campaign_id, gen_random_uuid());
  v_voucher_late := public.issue_reward_coupon(v_campaign_id, gen_random_uuid());
  v_voucher_settle := public.issue_reward_coupon(v_campaign_id, gen_random_uuid());

  -- 3. Multi-seller mixed-cart checkout (2 equal RM10 pre_loved orders + 1 ineligible RM10 service order)
  INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES
    (v_buyer, v_listing_preloved1, 1),
    (v_buyer, v_listing_preloved2, 1),
    (v_buyer, v_listing_service2, 1);

  SELECT id, checkout_code, total_paid_sen INTO STRICT v_cs_id, v_cs_code, v_cs_total
  FROM public.create_cart_checkout_atomic('r05-mixed-cart-01', NULL, NULL, v_voucher_id);

  IF v_cs_total <> 2800 THEN
    RAISE EXCEPTION 'Expected mixed cart total_paid_sen=2800, got %', v_cs_total;
  END IF;

  IF (SELECT discount_sen FROM public.orders WHERE checkout_session_id = v_cs_id AND seller_id = v_seller2 AND id IN (SELECT order_id FROM public.order_items WHERE is_service)) <> 0 THEN
    RAISE EXCEPTION 'Ineligible service order must receive 0 discount';
  END IF;

  SELECT id, discount_sen INTO STRICT v_o1_id, v_o1_disc
  FROM public.orders WHERE checkout_session_id = v_cs_id AND seller_id = v_seller1;
  IF v_o1_disc <> 150 THEN
    RAISE EXCEPTION 'Expected seller1 pre_loved order discount=150, got %', v_o1_disc;
  END IF;

  -- Confirm payment with wrong amount MUST fail (strict flag + SQLSTATE + exact message + unchanged DB state)
  UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-R05-01' WHERE id = v_cs_id;
  v_rejected := false;
  BEGIN
    PERFORM public.confirm_checkout_payment_atomic(v_cs_id, 'BILL-R05-01', 'TX-BAD-01', 3100, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
    IF v_err_state = 'P0001' AND v_err_msg = 'AMOUNT_MISMATCH' THEN
      v_rejected := true;
    ELSE
      RAISE EXCEPTION 'Unexpected error on wrong payment amount: % / %', v_err_state, v_err_msg;
    END IF;
  END;
  IF NOT v_rejected
     OR (SELECT status FROM public.checkout_sessions WHERE id = v_cs_id) <> 'pending_payment'
     OR (SELECT status FROM buyu_rewards.reward_user_vouchers WHERE id = v_voucher_id) <> 'reserved' THEN
    RAISE EXCEPTION 'Wrong payment amount was not properly rejected with unchanged DB state';
  END IF;

  -- Confirm payment with exact discounted amount (2800 sen)
  v_outcome := public.confirm_checkout_payment_atomic(v_cs_id, 'BILL-R05-01', 'TX-R05-01', 2800, '{}'::jsonb);
  IF v_outcome <> 'confirmed_paid' THEN
    RAISE EXCEPTION 'Expected confirmed_paid, got %', v_outcome;
  END IF;
  IF (SELECT status FROM buyu_rewards.reward_user_vouchers WHERE id = v_voucher_id) <> 'used' THEN
    RAISE EXCEPTION 'Voucher must be consumed on confirmed payment';
  END IF;

  -- 4. Partial refund on discounted order (RM10 gross, RM1.50 discount -> RM5 gross refund -> RM4.25 buyer + RM0.75 subsidy)
  UPDATE public.orders SET status = 'disputed' WHERE id = v_o1_id;
  INSERT INTO public.order_disputes (dispute_code, order_id, opened_by, reporter_role, reason, reason_code, description, status, previous_order_status)
  VALUES ('DSP-R05-01', v_o1_id, v_buyer, 'buyer', 'Item damaged', 'other', 'Damaged corner test', 'open', 'paid')
  RETURNING id INTO v_dispute_id;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);

  PERFORM public.admin_mark_dispute_under_review_atomic(v_dispute_id, 'R05 review');
  PERFORM public.admin_resolve_order_dispute_atomic(
    v_dispute_id, 'partial_refund', 'Approved RM5 gross partial refund with proportional subsidy recovery.',
    500, 'R05 test', true, true
  );

  SELECT id INTO STRICT v_refund_id FROM public.order_refunds WHERE dispute_id = v_dispute_id;
  IF (SELECT buyer_refund_sen FROM public.order_refunds WHERE id = v_refund_id) <> 425
     OR (SELECT subsidy_recovery_sen FROM public.order_refunds WHERE id = v_refund_id) <> 75
     OR (SELECT commission_reversal_sen FROM public.order_refunds WHERE id = v_refund_id) <> 10
     OR (SELECT seller_deduction_sen FROM public.order_refunds WHERE id = v_refund_id) <> 490 THEN
    RAISE EXCEPTION 'Partial refund accounting mismatch on order_refunds';
  END IF;

  SELECT attempt_token INTO STRICT v_attempt_token
  FROM public.claim_order_refund_execution_atomic(v_refund_id, v_admin);
  PERFORM public.record_provider_attempt_outcome_atomic(v_attempt_token, 'succeeded', 'SIM-RFD-R0501', NULL);
  v_outcome := public.finalize_order_refund_atomic(v_refund_id, v_attempt_token, 'succeeded', 'SIM-RFD-R0501', NULL);
  IF v_outcome <> 'succeeded' THEN
    RAISE EXCEPTION 'Expected refund finalize succeeded, got %', v_outcome;
  END IF;

  IF (SELECT recovered_subsidy_sen FROM public.admin_reward_subsidy_report() WHERE campaign_id = v_campaign_id) <> 75
     OR (SELECT net_subsidy_cost_sen FROM public.admin_reward_subsidy_report() WHERE campaign_id = v_campaign_id) <> 225
     OR (SELECT gross_consumed_sen FROM public.admin_reward_subsidy_report() WHERE campaign_id = v_campaign_id) <> 300 THEN
    RAISE EXCEPTION 'Subsidy report totals mismatch after partial refund';
  END IF;

  -- 5. 100% merchandise discount (RM5 business food - RM5 coupon + RM1 FPX = RM1 total)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_buyer, v_listing_business1, 1);

  SELECT id, total_paid_sen INTO STRICT v_cs_id, v_cs_total
  FROM public.create_cart_checkout_atomic('r05-100pct-cart-01', NULL, NULL, v_voucher_100);
  IF v_cs_total <> 100 THEN
    RAISE EXCEPTION 'Expected 100pct discount total_paid_sen=100, got %', v_cs_total;
  END IF;

  UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-R05-100' WHERE id = v_cs_id;
  v_outcome := public.confirm_checkout_payment_atomic(v_cs_id, 'BILL-R05-100', 'TX-R05-100', 100, '{}'::jsonb);
  IF v_outcome <> 'confirmed_paid' THEN RAISE EXCEPTION '100pct checkout payment failed'; END IF;

  SELECT id INTO STRICT v_o2_id FROM public.orders WHERE checkout_session_id = v_cs_id;
  UPDATE public.orders SET status = 'disputed' WHERE id = v_o2_id;
  INSERT INTO public.order_disputes (dispute_code, order_id, opened_by, reporter_role, reason, reason_code, description, status, previous_order_status)
  VALUES ('DSP-R05-100', v_o2_id, v_buyer, 'buyer', 'Item not received', 'other', 'Never received food', 'open', 'paid')
  RETURNING id INTO v_dispute_id;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM public.admin_mark_dispute_under_review_atomic(v_dispute_id, 'R05 100pct review');
  PERFORM public.admin_resolve_order_dispute_atomic(
    v_dispute_id, 'full_refund', 'Full refund on 100% coupon-covered order (subsidy recovery only).',
    NULL, 'R05 100pct refund', false, false
  );

  SELECT id INTO STRICT v_refund_id FROM public.order_refunds WHERE dispute_id = v_dispute_id;
  IF (SELECT buyer_refund_sen FROM public.order_refunds WHERE id = v_refund_id) <> 0
     OR (SELECT subsidy_recovery_sen FROM public.order_refunds WHERE id = v_refund_id) <> 500
     OR (SELECT provider FROM public.order_refunds WHERE id = v_refund_id) <> 'internal_subsidy_recovery' THEN
    RAISE EXCEPTION 'Expected zero-buyer-cash internal_subsidy_recovery refund';
  END IF;

  SELECT attempt_token INTO STRICT v_attempt_token
  FROM public.claim_order_refund_execution_atomic(v_refund_id, v_admin);
  PERFORM public.record_provider_attempt_outcome_atomic(v_attempt_token, 'succeeded', 'INT-SUB-R05100', NULL);
  v_outcome := public.finalize_order_refund_atomic(v_refund_id, v_attempt_token, 'succeeded', 'INT-SUB-R05100', NULL);
  IF v_outcome <> 'succeeded' THEN RAISE EXCEPTION 'Internal subsidy recovery finalize failed'; END IF;

  -- 6. Exceptional replacement voucher (Option B) + strict duplicate rejection
  v_rep_id := public.admin_issue_replacement_reward_coupon(v_voucher_100, gen_random_uuid(), 'Platform error during fulfilment');
  IF v_rep_id IS NULL OR v_rep_id = v_voucher_100 THEN
    RAISE EXCEPTION 'Expected fresh replacement voucher ID';
  END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.admin_issue_replacement_reward_coupon(v_voucher_100, gen_random_uuid(), 'Duplicate attempt');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
    IF v_err_state = '55000' AND v_err_msg = 'A replacement coupon has already been issued for this voucher' THEN
      v_rejected := true;
    ELSE
      RAISE EXCEPTION 'Unexpected error on duplicate replacement: % / %', v_err_state, v_err_msg;
    END IF;
  END;
  IF NOT v_rejected OR (SELECT count(*) FROM buyu_rewards.reward_voucher_replacements WHERE original_voucher_id = v_voucher_100) <> 1 THEN
    RAISE EXCEPTION 'Duplicate replacement was not rejected cleanly';
  END IF;

  -- 7. Authoritative nonpayment release + stale/future timestamp validation
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_buyer, v_listing_preloved1, 2);
  SELECT id INTO STRICT v_cs_id FROM public.create_cart_checkout_atomic('r05-cancel-01', NULL, NULL, v_voucher_cancel);

  -- Cannot release while pending_payment
  v_rejected := false;
  BEGIN
    PERFORM public.release_reserved_coupon_after_nonpayment_atomic(v_cs_id, 'no_bill_created_cancelled', NULL, NULL, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
    IF v_err_state = 'P0001' AND v_err_msg = 'NONPAYMENT_NOT_CONCLUSIVE' THEN
      v_rejected := true;
    ELSE
      RAISE EXCEPTION 'Unexpected error on pending release: % / %', v_err_state, v_err_msg;
    END IF;
  END;
  IF NOT v_rejected OR (SELECT status FROM buyu_rewards.reward_user_vouchers WHERE id = v_voucher_cancel) <> 'reserved' THEN
    RAISE EXCEPTION 'Pending checkout nonpayment release must fail with voucher still reserved';
  END IF;

  -- Test stale and future provider_checked_at rejection on provider_bill_final_nonpayment
  UPDATE public.checkout_sessions SET status = 'cancelled', bill_creation_state = 'ready', bill_code = 'BILL-FRESH-01' WHERE id = v_cs_id;
  v_rejected := false;
  BEGIN
    PERFORM public.release_reserved_coupon_after_nonpayment_atomic(
      v_cs_id, 'provider_bill_final_nonpayment', 'BILL-FRESH-01', v_now + interval '5 minutes',
      '{"bill_finality_confirmed":true,"unfiltered_transactions_checked":true,"has_paid_or_pending":false}'::jsonb
    );
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
    IF v_err_state = '22023' AND v_err_msg = 'NONPAYMENT_EVIDENCE_FUTURE_TIMESTAMP' THEN v_rejected := true;
    ELSE RAISE EXCEPTION 'Unexpected future timestamp error: % / %', v_err_state, v_err_msg; END IF;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Future provider_checked_at must be rejected'; END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.release_reserved_coupon_after_nonpayment_atomic(
      v_cs_id, 'provider_bill_final_nonpayment', 'BILL-FRESH-01', v_now - interval '30 minutes',
      '{"bill_finality_confirmed":true,"unfiltered_transactions_checked":true,"has_paid_or_pending":false}'::jsonb
    );
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
    IF v_err_state = '22023' AND v_err_msg = 'NONPAYMENT_EVIDENCE_STALE_TIMESTAMP' THEN v_rejected := true;
    ELSE RAISE EXCEPTION 'Unexpected stale timestamp error: % / %', v_err_state, v_err_msg; END IF;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Stale provider_checked_at must be rejected'; END IF;

  -- Fresh timestamp succeeds
  v_outcome := public.release_reserved_coupon_after_nonpayment_atomic(
    v_cs_id, 'provider_bill_final_nonpayment', 'BILL-FRESH-01', clock_timestamp(),
    '{"bill_finality_confirmed":true,"unfiltered_transactions_checked":true,"has_paid_or_pending":false}'::jsonb
  );
  IF v_outcome <> 'released_available'
     OR (SELECT status FROM buyu_rewards.reward_user_vouchers WHERE id = v_voucher_cancel) <> 'available' THEN
    RAISE EXCEPTION 'Expected released_available after fresh provider nonpayment evidence';
  END IF;

  -- 8A. Authoritative late-payment REFUND resolution + admin-JSON-alone rejection + duplicate callback guard
  INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_buyer, v_listing_preloved1, 2);
  SELECT id INTO STRICT v_cs_id FROM public.create_cart_checkout_atomic('r05-late-01', NULL, NULL, v_voucher_late);
  UPDATE public.checkout_sessions SET status = 'expired', bill_creation_state = 'ready', bill_code = 'BILL-LATE-01' WHERE id = v_cs_id;
  v_outcome := public.confirm_checkout_payment_atomic(v_cs_id, 'BILL-LATE-01', 'TX-LATE-01', 1800, '{}'::jsonb);
  IF v_outcome <> 'late_payment_reconciliation'
     OR (SELECT status FROM buyu_rewards.reward_user_vouchers WHERE id = v_voucher_late) <> 'reserved' THEN
    RAISE EXCEPTION 'Late payment must preserve reserved voucher';
  END IF;

  -- Admin-supplied JSON flag alone MUST be rejected (55000 / LATE_PAYMENT_EVIDENCE_REQUIRED)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  v_rejected := false;
  BEGIN
    PERFORM public.admin_resolve_late_payment_coupon_atomic(
      v_cs_id, 'refunded_late_payment', 'Admin JSON flag only must fail',
      jsonb_build_object('refund_confirmed', true, 'late_payment_refund_ref', 'SIM-LATE-RFD-FAKE', 'provider_checked_at', clock_timestamp())
    );
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err_state = RETURNED_SQLSTATE, v_err_msg = MESSAGE_TEXT;
    IF v_err_state = '55000' AND v_err_msg = 'LATE_PAYMENT_EVIDENCE_REQUIRED' THEN v_rejected := true;
    ELSE RAISE EXCEPTION 'Unexpected error when durable late-payment evidence is missing: % / %', v_err_state, v_err_msg; END IF;
  END;
  IF NOT v_rejected
     OR (SELECT status FROM buyu_rewards.reward_user_vouchers WHERE id = v_voucher_late) <> 'reserved'
     OR (SELECT payment_status FROM public.checkout_sessions WHERE id = v_cs_id) <> 'late_payment_review' THEN
    RAISE EXCEPTION 'Admin JSON flag alone must NOT release coupon or alter late_payment_review';
  END IF;

  -- Record durable trusted simulated-refund execution evidence (service_role RPC), then admin resolves
  PERFORM public.record_late_payment_resolution_evidence_atomic(
    v_cs_id, 'refunded_late_payment', 'TX-LATE-01', 1800, 'SIM-LATE-RFD-01', clock_timestamp(),
    '{"channel":"simulated_refund"}'::jsonb
  );
  v_outcome := public.admin_resolve_late_payment_coupon_atomic(
    v_cs_id, 'refunded_late_payment', 'Late FPX payment refunded to buyer', '{}'::jsonb
  );
  IF v_outcome <> 'released_available'
     OR (SELECT status FROM buyu_rewards.reward_user_vouchers WHERE id = v_voucher_late) <> 'available'
     OR (SELECT payment_status FROM public.checkout_sessions WHERE id = v_cs_id) <> 'late_payment_refunded' THEN
    RAISE EXCEPTION 'Expected released_available & late_payment_refunded, got %', v_outcome;
  END IF;

  -- Duplicate callback after completed late-payment resolution MUST NOT reopen late_payment_review
  v_outcome := public.confirm_checkout_payment_atomic(v_cs_id, 'BILL-LATE-01', 'TX-LATE-01', 1800, '{}'::jsonb);
  IF v_outcome <> 'late_payment_resolved'
     OR (SELECT payment_status FROM public.checkout_sessions WHERE id = v_cs_id) <> 'late_payment_refunded'
     OR (SELECT status FROM buyu_rewards.reward_user_vouchers WHERE id = v_voucher_late) <> 'available' THEN
    RAISE EXCEPTION 'Duplicate callback reopened resolved late-payment checkout: %', v_outcome;
  END IF;

  -- 8B. Authoritative late-payment ACCEPTED SETTLEMENT path
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_buyer, v_listing_preloved1, 2);
  SELECT id INTO STRICT v_cs_id FROM public.create_cart_checkout_atomic('r05-late-settle-01', NULL, NULL, v_voucher_settle);
  -- Simulate late payment manually settled as paid while voucher remained reserved
  UPDATE public.checkout_sessions
  SET status = 'paid', payment_status = 'paid', paid_at = v_now, verified_at = v_now,
      bill_creation_state = 'ready', bill_code = 'BILL-SETTLE-01', transaction_ref = 'TX-SETTLE-01'
  WHERE id = v_cs_id;
  INSERT INTO public.payment_transaction_registry (transaction_ref, owner_kind, owner_id)
  VALUES ('TX-SETTLE-01', 'checkout_session', v_cs_id);

  PERFORM public.record_late_payment_resolution_evidence_atomic(
    v_cs_id, 'accepted_settlement', 'TX-SETTLE-01', 1800, 'TX-SETTLE-01', clock_timestamp(),
    '{"settlement":"authorized"}'::jsonb
  );
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  v_outcome := public.admin_resolve_late_payment_coupon_atomic(
    v_cs_id, 'accepted_settlement', 'Authorized late-payment settlement', '{}'::jsonb
  );
  IF v_outcome <> 'consumed_after_settlement'
     OR (SELECT status FROM buyu_rewards.reward_user_vouchers WHERE id = v_voucher_settle) <> 'used' THEN
    RAISE EXCEPTION 'Expected consumed_after_settlement, got %', v_outcome;
  END IF;
  IF public.confirm_checkout_payment_atomic(v_cs_id, 'BILL-SETTLE-01', 'TX-SETTLE-01', 1800, '{}'::jsonb) <> 'already_paid' THEN
    RAISE EXCEPTION 'Duplicate callback on settled late payment must return already_paid';
  END IF;

  -- 8c. Same-seller mixed eligible (pre_loved RM20) + ineligible (business RM5) items
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES
    (v_buyer, v_listing_preloved1, 2),
    (v_buyer, v_listing_business1, 1);
  SELECT id INTO STRICT v_cs_id FROM public.create_cart_checkout_atomic('r05-same-seller-mix-01', NULL, NULL, v_voucher_late);
  IF (SELECT oi.discount_sen FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id
      WHERE o.checkout_session_id = v_cs_id AND oi.listing_id = v_listing_business1) <> 0
     OR (SELECT oi.discount_sen FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id
      WHERE o.checkout_session_id = v_cs_id AND oi.listing_id = v_listing_preloved1) <> 300 THEN
    RAISE EXCEPTION 'Same-seller mixed item allocation failed';
  END IF;

  -- 8d. Negotiated-offer checkout with coupon
  DECLARE
    v_offer_id uuid := gen_random_uuid();
    v_conv_id uuid := gen_random_uuid();
    v_offer_cs uuid;
    v_offer_total integer;
  BEGIN
    UPDATE public.listings SET price_sen = 2000, reserved_quantity = reserved_quantity + 1 WHERE id = v_listing_preloved2;
    INSERT INTO public.conversations (id, member_a, member_b)
    VALUES (v_conv_id, LEAST(v_buyer, v_seller2), GREATEST(v_buyer, v_seller2));
    INSERT INTO public.offers (id, conversation_id, listing_id, buyer_id, seller_id, offer_price_sen, status, proposed_by, reservation_expires_at)
    VALUES (v_offer_id, v_conv_id, v_listing_preloved2, v_buyer, v_seller2, 1500, 'accepted', v_buyer, v_now + interval '25 minutes');
    SELECT id, total_paid_sen INTO STRICT v_offer_cs, v_offer_total
    FROM public.create_offer_checkout_atomic(v_offer_id, 'offer-r05-01', v_voucher_cancel);
    IF v_offer_total <> 1300 THEN
      RAISE EXCEPTION 'Expected offer discounted total=1300 (1500 - 300 + 100), got %', v_offer_total;
    END IF;
  END;

  -- 8e. Expired reserved points-funded coupon restores original points EXACTLY ONCE under repeated invocation
  DECLARE
    v_pts_camp uuid;
    v_pts_voucher uuid;
    v_pts_cs uuid;
    v_bal_before numeric;
    v_bal_after numeric;
    v_bal_repeat numeric;
  BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    PERFORM public.adjust_reward_points(v_buyer, 250, gen_random_uuid(), 'Seed points for expiry restoration test');
    v_pts_camp := public.save_reward_coupon_campaign(
      NULL, 'RM1 Points Promo', '200 pts', 100, 500, 200, 10, 5, 1000,
      v_now - interval '2 days', v_now + interval '5 days', 1::smallint,
      ARRAY['pre_loved']::text[], 'active', 'Points expiry test'
    );
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
    v_pts_voucher := public.issue_reward_coupon(v_pts_camp, gen_random_uuid());
    v_bal_before := buyu_rewards.point_balance(v_subject);
    INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_buyer, v_listing_preloved1, 1);
    SELECT id INTO STRICT v_pts_cs FROM public.create_cart_checkout_atomic('r05-exp-pts-01', NULL, NULL, v_pts_voucher);
    UPDATE public.checkout_sessions SET status = 'cancelled' WHERE id = v_pts_cs;
    ALTER TABLE buyu_rewards.reward_user_vouchers DISABLE TRIGGER rewards_guard_voucher;
    UPDATE buyu_rewards.reward_user_vouchers
    SET issued_at = v_now - interval '2 hours', reserved_at = v_now - interval '1 hour', expires_at = v_now - interval '1 minute'
    WHERE id = v_pts_voucher;
    ALTER TABLE buyu_rewards.reward_user_vouchers ENABLE TRIGGER rewards_guard_voucher;

    v_outcome := public.release_reserved_coupon_after_nonpayment_atomic(
      v_pts_cs, 'no_bill_created_cancelled', NULL, NULL, '{"reason":"expired_while_reserved"}'::jsonb
    );
    v_bal_after := buyu_rewards.point_balance(v_subject);
    IF v_outcome <> 'expired_after_nonpayment' OR v_bal_after <> v_bal_before + 200 THEN
      RAISE EXCEPTION 'Expected expired_after_nonpayment and +200 restored points, got % / % -> %', v_outcome, v_bal_before, v_bal_after;
    END IF;

    -- Second invocation MUST be a strict no-op (exactly-once restoration)
    v_outcome := public.release_reserved_coupon_after_nonpayment_atomic(
      v_pts_cs, 'no_bill_created_cancelled', NULL, NULL, '{"reason":"duplicate_expiry_call"}'::jsonb
    );
    v_bal_repeat := buyu_rewards.point_balance(v_subject);
    IF v_outcome <> 'no_reserved_voucher'
       OR v_bal_repeat <> v_bal_after
       OR (SELECT count(*) FROM buyu_rewards.reward_point_ledger WHERE idempotency_key = 'coupon:expiry:' || v_pts_voucher) <> 1 THEN
      RAISE EXCEPTION 'Expired points coupon restoration must be exactly-once: outcome=%, bal=%', v_outcome, v_bal_repeat;
    END IF;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
    PERFORM public.adjust_reward_points(v_buyer, -250, gen_random_uuid(), 'Clean seed points before step 9');
  END;

  -- 9. Points engine integration: BOTH buyer & seller RM5 qualification boundaries (499 sen vs 500 sen)
  DECLARE
    v_b_subj uuid;
    v_s_subj uuid;
    v_cs499 uuid;
    v_cs500 uuid;
  BEGIN
    SELECT reward_subject_id INTO STRICT v_b_subj FROM public.profiles WHERE id = v_boundary_buyer;
    SELECT reward_subject_id INTO STRICT v_s_subj FROM public.profiles WHERE id = v_boundary_seller;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_boundary_buyer::text, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_boundary_buyer::text, true);

    -- 499 sen (< RM5.00): NEITHER buyer NOR seller earns transaction points
    INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_boundary_buyer, v_listing_b499, 1);
    SELECT id INTO STRICT v_cs499 FROM public.create_cart_checkout_atomic('r05-bound-499', NULL, NULL, NULL);
    UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-B499' WHERE id = v_cs499;
    PERFORM public.confirm_checkout_payment_atomic(v_cs499, 'BILL-B499', 'TX-B499', 599, '{}'::jsonb);
    UPDATE public.checkout_sessions SET paid_at = v_now - interval '2 hours', verified_at = v_now - interval '2 hours' WHERE id = v_cs499;
    UPDATE public.orders SET status = 'completed', paid_at = v_now - interval '2 hours', completed_at = v_now - interval '1 hour',
      completed_method = 'buyer_confirm', protection_expires_at = v_now - interval '10 minutes'
    WHERE checkout_session_id = v_cs499;

    PERFORM buyu_rewards.reconcile_member_points(v_boundary_buyer);
    PERFORM buyu_rewards.reconcile_member_points(v_boundary_seller);
    IF buyu_rewards.point_balance(v_b_subj) <> 20 OR buyu_rewards.point_balance(v_s_subj) <> 20 THEN
      RAISE EXCEPTION '499 sen order must award 0 tx points (only 20 verification); got buyer=%, seller=%',
        buyu_rewards.point_balance(v_b_subj), buyu_rewards.point_balance(v_s_subj);
    END IF;

    -- 500 sen (= RM5.00): buyer earns +20 (total 40) AND seller earns +25 (total 45)
    INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_boundary_buyer, v_listing_b500, 1);
    SELECT id INTO STRICT v_cs500 FROM public.create_cart_checkout_atomic('r05-bound-500', NULL, NULL, NULL);
    UPDATE public.checkout_sessions SET bill_creation_state = 'ready', bill_code = 'BILL-B500' WHERE id = v_cs500;
    PERFORM public.confirm_checkout_payment_atomic(v_cs500, 'BILL-B500', 'TX-B500', 600, '{}'::jsonb);
    UPDATE public.checkout_sessions SET paid_at = v_now - interval '2 hours', verified_at = v_now - interval '2 hours' WHERE id = v_cs500;
    UPDATE public.orders SET status = 'completed', paid_at = v_now - interval '2 hours', completed_at = v_now - interval '1 hour',
      completed_method = 'buyer_confirm', protection_expires_at = v_now - interval '10 minutes'
    WHERE checkout_session_id = v_cs500;

    PERFORM buyu_rewards.reconcile_member_points(v_boundary_buyer);
    PERFORM buyu_rewards.reconcile_member_points(v_boundary_seller);
    IF buyu_rewards.point_balance(v_b_subj) <> 40 OR buyu_rewards.point_balance(v_s_subj) <> 45 THEN
      RAISE EXCEPTION '500 sen order must award buyer=+20 (40) and seller=+25 (45); got buyer=%, seller=%',
        buyu_rewards.point_balance(v_b_subj), buyu_rewards.point_balance(v_s_subj);
    END IF;
  END;

  -- Discounted checkout points reconciliation for v_buyer
  UPDATE public.checkout_sessions
  SET paid_at = v_now - interval '2 hours', verified_at = v_now - interval '2 hours'
  WHERE id = (SELECT used_checkout_id FROM buyu_rewards.reward_user_vouchers WHERE id = v_voucher_id);

  UPDATE public.orders
  SET status = 'completed', paid_at = v_now - interval '2 hours',
      completed_at = v_now - interval '1 hour', completed_method = 'buyer_confirm',
      protection_expires_at = v_now - interval '10 minutes',
      dispute_settled_at = CASE WHEN dispute_settled_at IS NOT NULL THEN v_now - interval '10 minutes' ELSE NULL END
  WHERE checkout_session_id = (SELECT used_checkout_id FROM buyu_rewards.reward_user_vouchers WHERE id = v_voucher_id);

  UPDATE public.order_refunds SET completed_at = v_now - interval '10 minutes' WHERE order_id = v_o1_id;
  UPDATE public.order_disputes SET resolved_at = v_now - interval '10 minutes' WHERE order_id = v_o1_id;

  v_outcome := buyu_rewards.reconcile_member_points(v_buyer);
  IF v_outcome <> 'reconciled' THEN
    RAISE EXCEPTION 'Expected buyer points reconciled, got %', v_outcome;
  END IF;

  v_bal := buyu_rewards.point_balance(v_subject);
  -- 20 verification + 20 buyer_earned (retained buyer-funded = 425 + 850 + 1000 = 2275 >= 500) = 40
  IF v_bal <> 40 THEN
    RAISE EXCEPTION 'Expected buyer balance=40 after discounted checkout reconciliation, got %', v_bal;
  END IF;

  RAISE NOTICE 'R05_DISPOSABLE_VERIFY_PASS';
END
$verify_r05$;

ROLLBACK;
