-- Run on an isolated FOD07 database. All fixtures and DDL roll back.
BEGIN;

CREATE TEMP TABLE fod07h_cases (
  scenario text, buyer uuid, seller uuid, admin_id uuid, order_id uuid,
  legacy_refund_id uuid, refund_before jsonb, order_before jsonb
) ON COMMIT DROP;

DO $fixtures$
DECLARE
  nonce text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
  buyer uuid := gen_random_uuid();
  seller uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  listing_id uuid := gen_random_uuid();
  v_order_id uuid;
  area text;
  category text;
  scenario text;
  v_dispute_id uuid;
  refund public.order_refunds;
  claim record;
  provider_ref text;
  explanation text := 'Synthetic FOD07-H refund decision and audit explanation.';
BEGIN
  SELECT id INTO STRICT area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;
  SELECT id INTO STRICT category FROM public.categories WHERE active AND kind = 'product' ORDER BY id LIMIT 1;
  INSERT INTO auth.users (id,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,aud,role,created_at,updated_at)
  SELECT uid, prefix || nonce || '@iluv.ums.edu.my', 'x', now(), '{}', '{}', 'authenticated', 'authenticated', now(), now()
  FROM (VALUES (buyer,'fod07hb'),(seller,'fod07hs'),(admin_id,'fod07ha')) fixture(uid,prefix);
  INSERT INTO public.profiles (id,email,full_name,display_name,university_role,status)
  SELECT uid, prefix || nonce || '@iluv.ums.edu.my', prefix, prefix, 'student', 'active'
  FROM (VALUES (buyer,'fod07hb'),(seller,'fod07hs'),(admin_id,'fod07ha')) fixture(uid,prefix)
  ON CONFLICT (id) DO UPDATE SET status = 'active', university_role = 'student';
  INSERT INTO public.admin_users (user_id, active) VALUES (admin_id, true);
  INSERT INTO public.seller_payout_accounts (seller_id, bank_name, account_number, account_holder_name,
    account_number_encrypted, validation_status, is_active)
  VALUES (seller, 'Maybank', '00000000', 'Synthetic seller', 'v1:fixture', 'validated', true);
  INSERT INTO public.listings (id, seller_id, title, description, kind, category_id, collection_area_id,
    price_sen, quantity, image_paths, rules_acknowledged, status, published_at)
  VALUES (listing_id, seller, 'FOD07-H fixture', 'Synthetic product with the purchase deduction already recorded.',
    'business', category, area, 1000, 8, ARRAY[seller::text || '/fod07h.jpg'], true, 'published', now());

  FOREACH scenario IN ARRAY ARRAY['legacy_pending','legacy_succeeded','partial','full','release','normal_pickup','normal_service','future_preorder','service_partial'] LOOP
    v_order_id := gen_random_uuid();
    INSERT INTO public.orders (id,order_code,buyer_id,seller_id,source,subtotal_sen,fpx_fee_sen,total_paid_sen,
      commission_sen,seller_net_sen,status,payment_deadline,paid_at,pickup_pin)
    VALUES (v_order_id,'FOD07H-' || nonce || '-' || scenario,buyer,seller,
      CASE WHEN scenario IN ('service_partial','normal_service') THEN 'service' ELSE 'cart' END,1000,100,1100,20,980,'paid',
      now()+interval '1 minute',now(),'123456');
    INSERT INTO public.order_items (order_id,listing_id,title_snapshot,unit_sen,quantity,image_path,
      is_service,is_food,availability_mode,pickup_window_start,pickup_window_end)
    VALUES (v_order_id,listing_id,'Purchased FOD07-H fixture',1000,1,seller::text || '/fod07h.jpg',
      scenario IN ('service_partial','normal_service'),scenario = 'future_preorder',
      CASE WHEN scenario = 'future_preorder' THEN 'pre_order' ELSE 'ready' END,
      CASE WHEN scenario = 'future_preorder' THEN now()+interval '1 day' END,
      CASE WHEN scenario = 'future_preorder' THEN now()+interval '2 days' END);
    INSERT INTO public.payments (order_id,transaction_ref,amount_sen,status,verified_at)
    VALUES (v_order_id,'FOD07H-TX-' || v_order_id,1100,'paid',now());

    IF scenario IN ('legacy_pending','legacy_succeeded') THEN
      PERFORM set_config('request.jwt.claim.role','authenticated',true);
      PERFORM set_config('request.jwt.claim.sub',buyer::text,true);
      SET LOCAL ROLE authenticated;
      SELECT id INTO STRICT v_dispute_id FROM public.open_order_dispute_atomic(v_order_id,'not_received',explanation,'{}',NULL);
      PERFORM set_config('request.jwt.claim.sub',admin_id::text,true);
      PERFORM public.admin_mark_dispute_under_review_atomic(v_dispute_id);
      PERFORM public.admin_resolve_order_dispute_atomic(v_dispute_id,'full_refund',explanation,NULL,NULL,
        true,'Original historic return instructions.',false,false);
      RESET ROLE;
      SELECT * INTO STRICT refund FROM public.order_refunds r WHERE r.dispute_id = v_dispute_id;
      UPDATE public.order_refunds r
      SET return_status = CASE WHEN scenario = 'legacy_pending' THEN 'buyer_reported_returned' ELSE 'return_confirmed' END,
          return_reported_at = now(), return_reported_by = buyer,
          return_confirmed_at = CASE WHEN scenario = 'legacy_succeeded' THEN now() END,
          return_confirmed_by = CASE WHEN scenario = 'legacy_succeeded' THEN seller END
      WHERE r.id = refund.id;
      IF scenario = 'legacy_succeeded' THEN
        UPDATE public.order_refunds r SET status = 'pending_execution' WHERE r.id = refund.id;
        SET LOCAL ROLE service_role;
        SELECT * INTO STRICT claim FROM public.claim_order_refund_execution_atomic(refund.id,admin_id);
        provider_ref := 'SIM-RFD-FOD07H-HIST-' || refund.id;
        PERFORM public.record_provider_attempt_outcome_atomic(claim.attempt_token,'succeeded',provider_ref,NULL);
        IF public.finalize_order_refund_atomic(refund.id,claim.attempt_token,'succeeded',provider_ref,NULL) <> 'succeeded' THEN
          RAISE EXCEPTION 'FOD07H_HISTORICAL_FIXTURE_NOT_FINALIZED';
        END IF;
        RESET ROLE;
      END IF;
      INSERT INTO pg_temp.fod07h_cases
      SELECT scenario,buyer,seller,admin_id,o.id,r.id,to_jsonb(r),to_jsonb(o)
      FROM public.orders o JOIN public.order_refunds r ON r.order_id = o.id WHERE o.id = v_order_id;
    ELSE
      INSERT INTO pg_temp.fod07h_cases VALUES (scenario,buyer,seller,admin_id,v_order_id,NULL,NULL,NULL);
    END IF;
  END LOOP;
END;
$fixtures$;

-- BEGIN EMBEDDED MIGRATION BODY

-- Keep the historical return fields and record which refunds this migration requeues.
ALTER TABLE public.order_refunds ADD COLUMN physical_return_retired_at timestamptz;

DO $check_legacy_refunds$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.order_refunds r
    WHERE r.status = 'awaiting_return'
      AND (r.attempt_token IS NOT NULL OR r.refund_ref IS NOT NULL OR r.completed_at IS NOT NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.order_disputes d JOIN public.orders o ON o.id = d.order_id
          WHERE d.id = r.dispute_id AND o.id = r.order_id AND o.status = 'disputed'
            AND d.status = 'resolved' AND d.refund_execution_status = 'pending_execution'
            AND d.resolution_type = r.refund_type AND d.refund_amount_sen = r.refund_amount_sen
        ) OR EXISTS (
          SELECT 1 FROM public.financial_execution_attempts a
          WHERE a.entity_type = 'refund' AND a.entity_id = r.id
            AND (a.status <> 'finalized' OR a.provider_outcome = 'succeeded')
        ))
  ) THEN
    RAISE EXCEPTION 'FOD07H_UNSAFE_LEGACY_REFUND';
  END IF;
END;
$check_legacy_refunds$;

UPDATE public.order_refunds
SET status = 'pending_execution', physical_return_retired_at = statement_timestamp()
WHERE status = 'awaiting_return';

ALTER TABLE public.order_refunds
  DROP CONSTRAINT order_refunds_status_check,
  ADD CONSTRAINT order_refunds_status_check CHECK ((status = ANY (ARRAY['pending_execution'::text, 'processing'::text, 'succeeded'::text, 'failed'::text, 'reconciliation_required'::text])));

REVOKE SELECT (return_required, return_status, return_instructions, return_reported_at,
  return_confirmed_at, item_condition, restock_status, restocked_at)
  ON public.order_refunds FROM authenticated;

CREATE OR REPLACE FUNCTION public.notify_dispute_decision(p_order orders, p_event_id uuid, p_resolution text, p_amount_sen integer, p_completed boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_label text := CASE WHEN p_resolution='full_refund' THEN 'Full' ELSE 'Partial' END;
  v_amount text := 'RM ' || to_char(p_amount_sen / 100.0,'FM999999990.00');
  v_order text := 'order #' || p_order.order_code;
  v_title text;
  v_kind text;
  v_buyer text;
  v_seller text;
  v_key text;
BEGIN
  IF p_resolution = 'release_to_seller' THEN
    v_kind := 'dispute_resolved';
    v_title := 'Refund Request Declined';
    v_buyer := 'Your refund request for ' || v_order || ' was declined after review. View the admin explanation in your order details.';
    v_seller := 'The refund request for ' || v_order || ' was declined. Your earnings follow the applicable settlement schedule. View the admin explanation.';
    IF EXISTS (SELECT 1 FROM public.order_disputes d WHERE d.id = p_event_id AND d.settlement_policy_applied) THEN
      v_title := 'Dispute Resolved';
      v_buyer := 'An administrator resolved the dispute for ' || v_order || ' and ended the protection hold. View the decision in your order details.';
      v_seller := 'The dispute for ' || v_order || ' is resolved. Eligible earnings are available for withdrawal.';
    ELSIF EXISTS (SELECT 1 FROM public.order_disputes d WHERE d.id = p_event_id AND d.reporter_role = 'seller') THEN
      v_title := 'Dispute Resolved';
      v_buyer := 'An administrator resolved the dispute for ' || v_order || ' in the seller''s favour. View the decision in your order details.';
      v_seller := 'An administrator resolved the dispute for ' || v_order || ' in your favour. Your earnings follow the applicable settlement schedule.';
    END IF;
  ELSIF p_completed THEN
    v_kind := 'refund_succeeded';
    v_title := v_label || ' Refund Completed';
    v_buyer := 'Your simulated ' || lower(v_label) || ' refund of ' || v_amount || ' for ' || v_order || ' is complete.';
    v_seller := 'The ' || lower(v_label) || ' simulated refund for ' || v_order || ' is complete. Your earnings have been adjusted.';
    IF EXISTS (SELECT 1 FROM public.orders o WHERE o.id = p_order.id AND o.dispute_settled_at IS NOT NULL) THEN
      v_buyer := v_buyer || ' Buyer protection has ended by admin resolution.';
      IF p_resolution = 'partial_refund' THEN
        v_seller := v_seller || ' Remaining eligible earnings are available for withdrawal.';
      END IF;
    END IF;
  ELSE
    v_kind := 'refund_approved';
    v_title := v_label || ' Refund Approved';
    v_buyer := 'A ' || lower(v_label) || ' refund of ' || v_amount || ' was approved for ' || v_order || '. View the admin explanation and refund status.';
    v_seller := v_buyer;
  END IF;
  v_key := CASE WHEN p_completed THEN 'refund-succeeded-' ELSE 'dispute-decision-' END || p_event_id;
  INSERT INTO public.notifications(user_id,kind,title,body,href,dedupe_key)
  VALUES (p_order.buyer_id,v_kind,v_title,v_buyer,'/orders/' || p_order.id || '#dispute',v_key),
    (p_order.seller_id,v_kind,CASE WHEN p_resolution='release_to_seller' THEN 'Dispute Resolved in Your Favour' ELSE v_title END,
      v_seller,'/seller/orders/' || p_order.id || '#dispute',v_key)
  ON CONFLICT (user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
END;
$function$;

REVOKE ALL ON FUNCTION public.notify_dispute_decision(orders,uuid,text,integer,boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_resolve_order_dispute_atomic(p_dispute_id uuid, p_resolution_type text, p_resolution_explanation text, p_refund_amount_sen integer, p_admin_notes text, p_authorize_completion boolean, p_fulfilment_verified boolean)
 RETURNS TABLE(id uuid, dispute_code text, status text, resolution_type text, refund_amount_sen integer, refund_execution_status text, order_status text, resolved_at timestamp with time zone, resolution_explanation text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_order_id uuid;
  v_seller_id uuid;
  v_order public.orders;
  v_dispute public.order_disputes;
  v_now timestamptz;
  v_res_type text := lower(trim(COALESCE(p_resolution_type, '')));
  v_prior_refunded_sen integer := 0;
  v_remaining_refundable integer := 0;
  v_refund_sen integer := 0;
  v_retained_sub integer := 0;
  v_adjusted_comm integer := 0;
  v_comm_rev integer := 0;
  v_seller_deduct integer := 0;
  v_exec_status text := 'not_applicable';
  v_next_order_status text;
  v_payment_ref text := NULL;
  v_refund_code text;
  v_admin_completion boolean := false;
  v_collection_start timestamptz;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;

  IF v_res_type NOT IN ('release_to_seller', 'full_refund', 'partial_refund') THEN
    RAISE EXCEPTION 'INVALID_RESOLUTION_TYPE';
  END IF;

  SELECT d.order_id INTO v_order_id FROM public.order_disputes d WHERE d.id = p_dispute_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DISPUTE_NOT_FOUND';
  END IF;

  SELECT o.seller_id INTO v_seller_id FROM public.orders o WHERE o.id = v_order_id;
  PERFORM 1 FROM public.profiles p WHERE p.id = v_seller_id FOR UPDATE;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.id = v_order_id FOR UPDATE;
  SELECT d.* INTO v_dispute FROM public.order_disputes d WHERE d.id = p_dispute_id FOR UPDATE;

  IF v_dispute.status = 'resolved' THEN
    RAISE EXCEPTION 'DISPUTE_ALREADY_RESOLVED';
  END IF;

  IF v_order.status <> 'disputed' THEN
    RAISE EXCEPTION 'ORDER_NOT_DISPUTED';
  END IF;

  SELECT COALESCE(SUM(d2.refund_amount_sen), 0)::integer
  INTO v_prior_refunded_sen
  FROM public.order_disputes d2
  WHERE d2.order_id = v_order.id
    AND d2.id <> v_dispute.id
    AND d2.refund_execution_status IN ('pending_execution', 'executed');

  v_remaining_refundable := GREATEST(0, v_order.subtotal_sen - v_prior_refunded_sen);
  IF v_order.dispute_settled_at IS NOT NULL THEN
    RAISE EXCEPTION 'ORDER_FINALLY_SETTLED';
  END IF;
  IF NOT public.is_order_payment_verified(v_order.id) OR EXISTS (
    SELECT 1 FROM public.payout_allocations pa
    WHERE pa.order_id = v_order.id AND pa.status IN ('reserved', 'paid')
  ) THEN
    RAISE EXCEPTION 'ORDER_NOT_DISPUTABLE';
  END IF;
  v_admin_completion := v_res_type <> 'full_refund' AND v_order.completed_at IS NULL;
  IF v_admin_completion THEN
    IF v_dispute.previous_order_status NOT IN ('paid', 'handed_over') OR v_dispute.previous_order_status IS NULL THEN
      RAISE EXCEPTION 'ORDER_NOT_DISPUTABLE';
    END IF;
    v_collection_start := public.get_preorder_food_collection_start(v_order.id);
    IF v_collection_start > clock_timestamp() OR EXISTS (
      SELECT 1 FROM public.order_items oi WHERE oi.order_id = v_order.id
        AND oi.is_food AND oi.availability_mode = 'pre_order' AND oi.pickup_window_start IS NULL
    ) THEN
      RAISE EXCEPTION 'COLLECTION_NOT_STARTED';
    END IF;
    IF p_authorize_completion IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'ADMIN_COMPLETION_AUTHORIZATION_REQUIRED';
    END IF;
  ELSIF p_fulfilment_verified IS TRUE THEN
    RAISE EXCEPTION 'INVALID_ADMIN_FULFILMENT_VERIFICATION';
  END IF;


  IF v_res_type = 'release_to_seller' THEN
    v_refund_sen := 0;
    v_exec_status := 'not_applicable';
    v_next_order_status := 'completed';
  ELSIF v_res_type = 'full_refund' THEN
    IF v_remaining_refundable <= 0 THEN
      RAISE EXCEPTION 'ORDER_ALREADY_REFUNDED';
    END IF;
    v_refund_sen := v_remaining_refundable;
    v_exec_status := 'pending_execution';
    v_next_order_status := 'disputed';
  ELSE
    IF v_remaining_refundable <= 1 THEN
      RAISE EXCEPTION 'ORDER_ALREADY_REFUNDED';
    END IF;
    IF p_refund_amount_sen IS NULL
       OR p_refund_amount_sen <= 0
       OR p_refund_amount_sen >= v_remaining_refundable THEN
      RAISE EXCEPTION 'INVALID_PARTIAL_REFUND_AMOUNT';
    END IF;
    v_refund_sen := p_refund_amount_sen;
    v_exec_status := 'pending_execution';
    v_next_order_status := 'disputed';
  END IF;

  v_now := clock_timestamp();

  UPDATE public.order_disputes d
  SET status = 'resolved',
      resolution_type = v_res_type,
      resolution_explanation = p_resolution_explanation,
      refund_amount_sen = v_refund_sen,
      refund_execution_status = v_exec_status,
      refund_ref = NULL,
      admin_notes = CASE WHEN p_admin_notes IS NOT NULL THEN trim(p_admin_notes) ELSE d.admin_notes END,
      resolved_by = v_uid,
      resolved_at = v_now,
      settlement_policy_applied = true,
      admin_completion_authorized = v_admin_completion,
      admin_fulfilment_verified = v_admin_completion AND p_fulfilment_verified IS TRUE,
      updated_at = v_now
  WHERE d.id = v_dispute.id
  RETURNING * INTO v_dispute;

  IF v_res_type = 'release_to_seller' THEN
    IF v_admin_completion THEN
      UPDATE public.orders o
      SET status = 'completed', completed_at = v_now, completed_method = 'admin_resolve',
          dispute_settled_at = v_now, pickup_pin = NULL, auto_complete_at = NULL,
          admin_fulfilment_verified_at = CASE WHEN p_fulfilment_verified THEN v_now END,
          updated_at = v_now
      WHERE o.id = v_order.id;
    ELSE
      UPDATE public.orders o SET status = 'completed', dispute_settled_at = v_now, updated_at = v_now
      WHERE o.id = v_order.id;
    END IF;
  ELSE
    UPDATE public.orders o SET status = v_next_order_status, updated_at = v_now
    WHERE o.id = v_order.id;
  END IF;

  IF v_res_type IN ('full_refund', 'partial_refund') THEN
    v_retained_sub := GREATEST(0, v_order.subtotal_sen - v_refund_sen);
    v_adjusted_comm := round(v_retained_sub * 0.02)::integer;
    v_comm_rev := GREATEST(0, v_order.commission_sen - v_adjusted_comm);
    v_seller_deduct := v_refund_sen - v_comm_rev;

    IF v_order.checkout_session_id IS NOT NULL THEN
      SELECT cs.transaction_ref INTO v_payment_ref
      FROM public.checkout_sessions cs WHERE cs.id = v_order.checkout_session_id;
    ELSE
      SELECT p.transaction_ref INTO v_payment_ref
      FROM public.payments p WHERE p.order_id = v_order.id AND p.status = 'paid' LIMIT 1;
    END IF;

    v_refund_code := 'RFD-'
      || to_char(v_now AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYMM')
      || '-'
      || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

    INSERT INTO public.order_refunds (
      refund_code, dispute_id, order_id, original_payment_ref,
      refund_type, refund_amount_sen, commission_reversal_sen, seller_deduction_sen,
      status, provider, simulation_mode, idempotency_key,
      initiated_by, created_at, updated_at
    ) VALUES (
      v_refund_code, v_dispute.id, v_order.id, v_payment_ref,
      v_res_type, v_refund_sen, v_comm_rev, v_seller_deduct,
      'pending_execution',
      'simulated_refund', true, 'rfd-' || v_dispute.id::text,
      v_uid, v_now, v_now
    )
    ON CONFLICT (dispute_id) DO NOTHING;

  END IF;

  PERFORM public.notify_dispute_decision(v_order,v_dispute.id,v_dispute.resolution_type,
    v_dispute.refund_amount_sen,false);
  RETURN QUERY SELECT
    v_dispute.id, v_dispute.dispute_code, v_dispute.status, v_dispute.resolution_type,
    v_dispute.refund_amount_sen, v_dispute.refund_execution_status,
    v_next_order_status, v_dispute.resolved_at, v_dispute.resolution_explanation;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_order_refund_execution_atomic(p_refund_id uuid, p_admin_id uuid)
 RETURNS TABLE(action text, attempt_token uuid, logical_tx_id text, refund_code text, refund_amount integer, refund_type text, order_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_refund public.order_refunds;
  v_dispute public.order_disputes;
  v_order public.orders;
  v_token uuid;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_admin_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.admin_users au WHERE au.user_id = p_admin_id AND au.active = true
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;

  SELECT o.* INTO v_order
  FROM public.order_refunds r
  JOIN public.orders o ON o.id = r.order_id
  WHERE r.id = p_refund_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'REFUND_NOT_FOUND'; END IF;

  PERFORM 1 FROM public.profiles p WHERE p.id = v_order.seller_id FOR UPDATE;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.id = v_order.id FOR UPDATE;
  SELECT d.* INTO v_dispute FROM public.order_disputes d
    WHERE d.id = (SELECT r0.dispute_id FROM public.order_refunds r0 WHERE r0.id = p_refund_id)
    FOR UPDATE;
  SELECT r.* INTO v_refund FROM public.order_refunds r WHERE r.id = p_refund_id FOR UPDATE;

  IF v_refund.status = 'succeeded' THEN
    RETURN QUERY SELECT 'already_succeeded'::text, NULL::uuid, v_refund.idempotency_key, v_refund.refund_code, v_refund.refund_amount_sen, v_refund.refund_type, v_refund.order_id;
    RETURN;
  END IF;

  IF v_refund.status = 'processing' THEN
    RETURN QUERY SELECT 'in_progress'::text, NULL::uuid, v_refund.idempotency_key, v_refund.refund_code, v_refund.refund_amount_sen, v_refund.refund_type, v_refund.order_id;
    RETURN;
  END IF;

  IF v_refund.status = 'reconciliation_required' THEN
    RETURN QUERY SELECT 'reconciliation_required'::text, NULL::uuid, v_refund.idempotency_key, v_refund.refund_code, v_refund.refund_amount_sen, v_refund.refund_type, v_refund.order_id;
    RETURN;
  END IF;

  IF NOT public.is_order_payment_verified(v_order.id) THEN
    RAISE EXCEPTION 'PAYMENT_UNVERIFIED';
  END IF;

  IF v_dispute.status <> 'resolved'
     OR v_dispute.resolution_type NOT IN ('full_refund', 'partial_refund')
     OR v_refund.refund_type <> v_dispute.resolution_type
     OR v_refund.refund_amount_sen <> v_dispute.refund_amount_sen THEN
    RAISE EXCEPTION 'INVALID_DISPUTE_STATE';
  END IF;

  IF v_order.status <> 'disputed' THEN
    RAISE EXCEPTION 'ORDER_NOT_DISPUTED';
  END IF;

  IF v_refund.refund_amount_sen <= 0 OR v_refund.refund_amount_sen > v_order.subtotal_sen THEN
    RAISE EXCEPTION 'INVALID_REFUND_AMOUNT';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.order_refunds r2
    WHERE r2.order_id = v_refund.order_id AND r2.status = 'succeeded'
  ) THEN
    RAISE EXCEPTION 'ORDER_ALREADY_REFUNDED';
  END IF;

  v_token := gen_random_uuid();

  UPDATE public.order_refunds r
  SET status = 'processing',
      attempt_token = v_token,
      attempt_count = r.attempt_count + 1,
      initiated_by = p_admin_id,
      processing_started_at = v_now,
      failure_reason = NULL,
      updated_at = v_now
  WHERE r.id = v_refund.id
  RETURNING * INTO v_refund;

  INSERT INTO public.financial_execution_attempts (
    entity_type, entity_id, logical_tx_id, attempt_token, attempt_number,
    provider, simulation_mode, status, started_at
  ) VALUES (
    'refund', v_refund.id, v_refund.idempotency_key, v_token, v_refund.attempt_count,
    v_refund.provider, v_refund.simulation_mode, 'started', v_now
  );

  RETURN QUERY SELECT 'claimed'::text, v_token, v_refund.idempotency_key, v_refund.refund_code, v_refund.refund_amount_sen, v_refund.refund_type, v_refund.order_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.finalize_order_refund_atomic(p_refund_id uuid, p_attempt_token uuid, p_outcome text, p_refund_ref text DEFAULT NULL::text, p_failure_reason text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_refund public.order_refunds;
  v_dispute public.order_disputes;
  v_order public.orders;
  v_attempt public.financial_execution_attempts;
  v_now timestamptz := clock_timestamp();
  v_next_order_status text;
  v_clean_ref text := trim(COALESCE(p_refund_ref, ''));
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('succeeded', 'failed', 'reconciliation_required') THEN
    RAISE EXCEPTION 'INVALID_REFUND_OUTCOME';
  END IF;

  IF p_attempt_token IS NULL THEN
    RAISE EXCEPTION 'MISSING_ATTEMPT_TOKEN';
  END IF;

  SELECT o.* INTO v_order
  FROM public.order_refunds r
  JOIN public.orders o ON o.id = r.order_id
  WHERE r.id = p_refund_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'REFUND_NOT_FOUND'; END IF;

  -- Strict lock order: profiles -> orders -> order_disputes -> order_refunds -> financial_execution_attempts
  PERFORM 1 FROM public.profiles p WHERE p.id = v_order.seller_id FOR UPDATE;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.id = v_order.id FOR UPDATE;
  SELECT d.* INTO v_dispute FROM public.order_disputes d
    WHERE d.id = (SELECT r0.dispute_id FROM public.order_refunds r0 WHERE r0.id = p_refund_id)
    FOR UPDATE;
  SELECT r.* INTO v_refund FROM public.order_refunds r WHERE r.id = p_refund_id FOR UPDATE;

  IF v_refund.status = 'succeeded' THEN
    RETURN 'already_succeeded';
  END IF;

  IF v_refund.status NOT IN ('processing', 'reconciliation_required')
     OR v_refund.attempt_token IS DISTINCT FROM p_attempt_token THEN
    RETURN 'stale_attempt';
  END IF;

  -- P0.12: Lock & validate corresponding execution attempt (entity_type, entity_id, token, logical_tx_id)
  SELECT a.* INTO v_attempt
  FROM public.financial_execution_attempts a
  WHERE a.attempt_token = p_attempt_token
  FOR UPDATE;

  IF NOT FOUND
     OR v_attempt.entity_type <> 'refund'
     OR v_attempt.entity_id <> v_refund.id
     OR v_attempt.logical_tx_id <> v_refund.idempotency_key THEN
    RAISE EXCEPTION 'ATTEMPT_EVIDENCE_MISMATCH';
  END IF;

  IF NOT public.is_order_payment_verified(v_order.id) THEN
    RAISE EXCEPTION 'PAYMENT_UNVERIFIED';
  END IF;

  IF v_dispute.status <> 'resolved'
     OR v_refund.refund_type <> v_dispute.resolution_type
     OR v_refund.refund_amount_sen <> v_dispute.refund_amount_sen
     OR v_order.status <> 'disputed' THEN
    RAISE EXCEPTION 'INVALID_DISPUTE_STATE';
  END IF;

  IF p_outcome = 'failed' THEN
    -- P0.12: Require definitive persisted provider failure; NEVER fabricate provider_recorded_at!
    IF v_attempt.provider_recorded_at IS NULL OR v_attempt.provider_outcome <> 'failed' THEN
      RAISE EXCEPTION 'UNVERIFIED_PROVIDER_FAILURE';
    END IF;

    UPDATE public.order_refunds r
    SET status = 'failed',
        attempt_token = NULL,
        failure_reason = COALESCE(NULLIF(trim(p_failure_reason), ''), v_attempt.failure_or_uncertainty_reason, 'Simulated refund provider failure'),
        updated_at = v_now
    WHERE r.id = v_refund.id;

    UPDATE public.order_disputes d
    SET refund_execution_status = 'failed', updated_at = v_now
    WHERE d.id = v_dispute.id;

    UPDATE public.financial_execution_attempts a
    SET status = 'finalized',
        finalized_at = v_now
    WHERE a.id = v_attempt.id;

    RETURN 'failed';
  END IF;

  IF p_outcome = 'reconciliation_required' THEN
    -- Never downgrade a definitive recorded success or failure to uncertain!
    IF v_attempt.provider_outcome IN ('succeeded', 'failed') THEN
      RAISE EXCEPTION 'CONFLICTING_PROVIDER_OUTCOME';
    END IF;

    UPDATE public.order_refunds r
    SET status = 'reconciliation_required',
        reconciliation_reason = COALESCE(NULLIF(trim(p_failure_reason), ''), v_attempt.failure_or_uncertainty_reason, 'Uncertain refund provider response'),
        updated_at = v_now
    WHERE r.id = v_refund.id;

    UPDATE public.financial_execution_attempts a
    SET status = 'provider_uncertain',
        provider_outcome = 'reconciliation_required',
        failure_or_uncertainty_reason = COALESCE(NULLIF(trim(p_failure_reason), ''), a.failure_or_uncertainty_reason)
    WHERE a.id = v_attempt.id;

    RETURN 'reconciliation_required';
  END IF;

  -- SUCCEEDED: require trusted persisted provider success & matching simulation_ref (NEVER fabricate provider_recorded_at!)
  IF length(v_clean_ref) = 0 OR (v_refund.simulation_mode AND v_clean_ref NOT LIKE 'SIM-RFD-%') THEN
    RAISE EXCEPTION 'INVALID_REFUND_REF';
  END IF;

  IF v_attempt.provider_recorded_at IS NULL
     OR v_attempt.provider_outcome <> 'succeeded'
     OR v_attempt.simulation_ref IS DISTINCT FROM v_clean_ref THEN
    RAISE EXCEPTION 'UNVERIFIED_PROVIDER_SUCCESS';
  END IF;

  UPDATE public.order_refunds r
  SET status = 'succeeded',
      refund_ref = v_clean_ref,
      attempt_token = NULL,
      completed_at = v_now,
      updated_at = v_now
  WHERE r.id = v_refund.id;

  UPDATE public.order_disputes d
  SET refund_execution_status = 'executed',
      refund_ref = v_clean_ref,
      updated_at = v_now
  WHERE d.id = v_dispute.id;

  UPDATE public.financial_execution_attempts a
  SET status = 'finalized',
      finalized_at = v_now
  WHERE a.id = v_attempt.id;

  INSERT INTO public.financial_adjustments (order_id, refund_id, dispute_id, seller_id, kind, amount_sen, note, created_by, created_at)
  VALUES
    (v_order.id, v_refund.id, v_dispute.id, v_order.seller_id, 'refund_product', v_refund.refund_amount_sen, 'Simulated refund ' || v_clean_ref, v_refund.initiated_by, v_now),
    (v_order.id, v_refund.id, v_dispute.id, v_order.seller_id, 'commission_reversal', v_refund.commission_reversal_sen, '2% commission reversal on refunded subtotal', v_refund.initiated_by, v_now),
    (v_order.id, v_refund.id, v_dispute.id, v_order.seller_id, 'seller_earnings_deduction', v_refund.seller_deduction_sen, 'Seller earnings reduction', v_refund.initiated_by, v_now)
  ON CONFLICT (refund_id, kind) DO NOTHING;

  IF v_refund.refund_type = 'full_refund' THEN
    UPDATE public.orders o
    SET status = 'refunded',
        pickup_pin = NULL,
        dispute_settled_at = CASE WHEN v_dispute.settlement_policy_applied THEN v_now ELSE o.dispute_settled_at END,
        updated_at = v_now
    WHERE o.id = v_order.id;
  ELSIF v_dispute.settlement_policy_applied THEN
    IF v_order.completed_at IS NULL THEN
      IF NOT v_dispute.admin_completion_authorized THEN
        RAISE EXCEPTION 'ADMIN_COMPLETION_AUTHORIZATION_REQUIRED';
      END IF;
      UPDATE public.orders o
      SET status = 'completed', completed_at = v_now, completed_method = 'admin_resolve',
          dispute_settled_at = v_now, pickup_pin = NULL, auto_complete_at = NULL,
          admin_fulfilment_verified_at = CASE WHEN v_dispute.admin_fulfilment_verified THEN v_dispute.resolved_at END,
          updated_at = v_now
      WHERE o.id = v_order.id;
    ELSE
      UPDATE public.orders o SET status = 'completed', dispute_settled_at = v_now, updated_at = v_now
      WHERE o.id = v_order.id;
    END IF;
  ELSE
    IF v_dispute.previous_order_status IN ('paid', 'handed_over', 'completed') THEN
      v_next_order_status := v_dispute.previous_order_status;
    ELSIF v_order.completed_at IS NOT NULL THEN
      v_next_order_status := 'completed';
    ELSIF v_order.handed_over_at IS NOT NULL THEN
      v_next_order_status := 'handed_over';
    ELSE
      v_next_order_status := 'paid';
    END IF;

    UPDATE public.orders o
    SET status = v_next_order_status,
        updated_at = v_now
    WHERE o.id = v_order.id;
  END IF;


  PERFORM public.notify_dispute_decision(v_order,v_refund.id,v_refund.refund_type,
    v_refund.refund_amount_sen,true);

  RETURN 'succeeded';
END;
$function$;

CREATE OR REPLACE FUNCTION public.open_order_dispute_atomic(p_order_id uuid, p_reason_code text, p_description text, p_evidence_paths text[], p_custom_reason text)
 RETURNS TABLE(id uuid, dispute_code text, order_id uuid, status text, previous_order_status text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_seller_id uuid;
  v_order public.orders;
  v_now timestamptz;
  v_deadline timestamptz;
  v_clean_code text := lower(trim(COALESCE(p_reason_code, '')));
  v_clean_desc text := regexp_replace(COALESCE(p_description, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  v_paths text[] := COALESCE(p_evidence_paths, '{}'::text[]);
  v_path text;
  v_reason_label text;
  v_reporter_role text;
  v_custom_reason text := NULLIF(regexp_replace(COALESCE(p_custom_reason, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_is_service boolean;
  v_is_food boolean;
  v_preorder_count integer;
  v_collection_start timestamptz;
  v_collection_end timestamptz;
  v_has_missing_schedule boolean;
  v_allocated_sen integer := 0;
  v_dispute_code text;
  v_dispute public.order_disputes;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF length(v_clean_desc) < 20 OR length(v_clean_desc) > 2000 THEN
    RAISE EXCEPTION 'INVALID_DISPUTE_DESCRIPTION';
  END IF;

  IF COALESCE(cardinality(v_paths), 0) > 5 THEN
    RAISE EXCEPTION 'TOO_MANY_EVIDENCE_FILES';
  END IF;

  FOREACH v_path IN ARRAY v_paths LOOP
    IF v_path IS NULL
       OR v_path LIKE '%..%'
       OR v_path !~ ('^' || v_uid::text || '/' || p_order_id::text || '/[A-Za-z0-9._-]+$') THEN
      RAISE EXCEPTION 'INVALID_EVIDENCE_PATH';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM storage.objects so
      WHERE so.bucket_id = 'dispute-evidence' AND so.name = v_path
    ) THEN
      RAISE EXCEPTION 'EVIDENCE_OBJECT_NOT_FOUND';
    END IF;
  END LOOP;

  SELECT o.seller_id INTO v_seller_id FROM public.orders o WHERE o.id = p_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  PERFORM 1 FROM public.profiles p WHERE p.id = v_seller_id FOR UPDATE;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.id = p_order_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;
  IF v_uid IS DISTINCT FROM v_order.buyer_id AND v_uid IS DISTINCT FROM v_order.seller_id THEN
    RAISE EXCEPTION 'FORBIDDEN_ORDER_PARTICIPANT' USING ERRCODE = '42501';
  END IF;
  v_reporter_role := CASE WHEN v_uid = v_order.buyer_id THEN 'buyer' ELSE 'seller' END;

  v_now := clock_timestamp();

  IF v_order.dispute_settled_at IS NOT NULL THEN
    RAISE EXCEPTION 'ORDER_FINALLY_SETTLED';
  END IF;

  IF v_order.status = 'disputed' THEN
    RAISE EXCEPTION 'DISPUTE_ALREADY_ACTIVE';
  END IF;

  IF v_order.status NOT IN ('paid', 'handed_over', 'completed') THEN
    RAISE EXCEPTION 'ORDER_NOT_DISPUTABLE';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.order_disputes d
    WHERE d.order_id = v_order.id
      AND (
        lower(COALESCE(d.status, '')) IN ('open', 'under_review')
        OR d.refund_execution_status IN ('pending_execution', 'executed')
      )
  ) OR EXISTS (
    SELECT 1 FROM public.order_refunds r
    WHERE r.order_id = v_order.id
      AND r.status IN ('pending_execution', 'processing', 'succeeded', 'failed', 'reconciliation_required')
  ) THEN
    RAISE EXCEPTION 'DISPUTE_ALREADY_ACTIVE';
  END IF;

  IF NOT public.is_order_payment_verified(v_order.id) THEN
    RAISE EXCEPTION 'PAYMENT_UNVERIFIED';
  END IF;

  IF v_order.status = 'completed' THEN
    v_deadline := COALESCE(v_order.protection_expires_at, v_order.completed_at + interval '72 hours');
    IF v_order.completed_at IS NULL OR v_deadline IS NULL OR v_now >= v_deadline THEN
      RAISE EXCEPTION 'DISPUTE_WINDOW_EXPIRED';
    END IF;

    SELECT COALESCE(SUM(pa.allocated_sen), 0)::integer
    INTO v_allocated_sen
    FROM public.payout_allocations pa
    WHERE pa.order_id = v_order.id
      AND pa.status IN ('reserved', 'paid');

    IF v_allocated_sen > 0 THEN
      RAISE EXCEPTION 'FUNDS_ALREADY_DISBURSED';
    END IF;
  END IF;

  SELECT COALESCE(bool_or(oi.is_service), false),
         COALESCE(bool_or(oi.is_food), false),
         count(*) FILTER (WHERE oi.is_food AND oi.availability_mode = 'pre_order'),
         max(oi.pickup_window_start) FILTER (WHERE oi.is_food AND oi.availability_mode = 'pre_order'),
         max(oi.pickup_window_end) FILTER (WHERE oi.is_food AND oi.availability_mode = 'pre_order'),
         COALESCE(bool_or(oi.pickup_window_start IS NULL OR oi.pickup_window_end IS NULL)
           FILTER (WHERE oi.is_food AND oi.availability_mode = 'pre_order'), false)
  INTO v_is_service, v_is_food, v_preorder_count, v_collection_start, v_collection_end, v_has_missing_schedule
  FROM public.order_items oi WHERE oi.order_id = v_order.id;

  IF v_reporter_role = 'buyer' AND v_clean_code = 'not_received' AND v_preorder_count > 0
    AND (v_has_missing_schedule OR v_now < v_collection_end) THEN
    RAISE EXCEPTION 'DISPUTE_COLLECTION_WINDOW';
  END IF;

  IF v_reporter_role = 'buyer' THEN
    v_reason_label := CASE v_clean_code
      WHEN 'not_received' THEN CASE WHEN v_is_service THEN 'Service not delivered or incomplete' ELSE 'Item not received' END
      WHEN 'not_as_described' THEN CASE WHEN v_is_service THEN 'Service not as agreed' ELSE 'Item not as described' END
      WHEN 'damaged' THEN CASE WHEN v_is_service THEN 'Poor quality or defective deliverable' ELSE 'Damaged or defective item' END
      WHEN 'wrong_item' THEN CASE WHEN v_is_service THEN 'Wrong service delivered' ELSE 'Incorrect or incomplete order' END
      WHEN 'missing_item' THEN CASE WHEN v_is_service THEN 'Service not delivered or incomplete' ELSE 'Incorrect or incomplete order' END
      WHEN 'food_quality' THEN CASE WHEN v_is_food THEN 'Food quality or safety issue' END
      WHEN 'seller_unresponsive' THEN 'Seller unresponsive'
      ELSE NULL END;
  ELSE
    v_reason_label := CASE v_clean_code
      WHEN 'buyer_no_show' THEN CASE WHEN NOT v_is_service AND v_order.status = 'paid' THEN 'Buyer did not collect the order' END
      WHEN 'buyer_pin_refusal' THEN CASE WHEN v_order.status = 'paid' THEN 'Buyer refuses to provide completion PIN' END
      WHEN 'buyer_unresponsive' THEN 'Buyer unresponsive'
      WHEN 'buyer_service_refusal' THEN CASE WHEN v_is_service AND v_order.status IN ('paid', 'handed_over') THEN 'Buyer refuses to confirm service delivery' END
      ELSE NULL END;
    IF v_reason_label IS NOT NULL AND v_preorder_count > 0 AND v_clean_code IN ('buyer_no_show', 'buyer_pin_refusal')
      AND (v_has_missing_schedule OR v_now < CASE WHEN v_clean_code = 'buyer_no_show' THEN v_collection_end ELSE v_collection_start END) THEN
      RAISE EXCEPTION 'DISPUTE_COLLECTION_WINDOW';
    END IF;
  END IF;

  v_reason_label := COALESCE(v_reason_label, CASE v_clean_code
    WHEN 'abuse' THEN 'Abusive or inappropriate behaviour'
    WHEN 'fraud' THEN 'Suspected fraudulent behaviour'
    WHEN 'other' THEN 'Other order issue'
    ELSE NULL END);
  IF v_reason_label IS NULL THEN
    RAISE EXCEPTION 'INVALID_DISPUTE_REASON';
  END IF;
  IF v_clean_code = 'other' AND (v_custom_reason IS NULL OR char_length(v_custom_reason) > 200) THEN
    RAISE EXCEPTION 'INVALID_CUSTOM_DISPUTE_REASON';
  END IF;

  v_dispute_code := 'DSP-'
    || to_char(v_now AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYMM')
    || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO public.order_disputes (
    dispute_code, order_id, opened_by, reason, reason_code, description,
    evidence_paths, previous_order_status, status, refund_execution_status, reporter_role, custom_reason,
    created_at, updated_at
  ) VALUES (
    v_dispute_code, v_order.id, v_uid, v_reason_label, v_clean_code, v_clean_desc,
    v_paths, v_order.status, 'open', 'not_applicable', v_reporter_role,
    CASE WHEN v_clean_code = 'other' THEN v_custom_reason END, v_now, v_now
  )
  RETURNING * INTO v_dispute;

  UPDATE public.orders o
  SET status = 'disputed', updated_at = v_now
  WHERE o.id = v_order.id;

  PERFORM public.safe_insert_notification(
    CASE WHEN v_reporter_role = 'buyer' THEN v_order.seller_id ELSE v_order.buyer_id END,
    'dispute_opened',
    'Dispute opened on #' || v_order.order_code,
    v_dispute_code || ': ' || v_reason_label,
    CASE WHEN v_reporter_role = 'buyer' THEN '/seller/orders/' ELSE '/orders/' END || v_order.id || '#dispute',
    'dispute-opened-' || v_dispute.id::text
  );

  RETURN QUERY SELECT
    v_dispute.id, v_dispute.dispute_code, v_dispute.order_id,
    v_dispute.status, v_dispute.previous_order_status, v_dispute.created_at;
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_order_completion_blocked(p_order_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.order_disputes d
    WHERE d.order_id = p_order_id
      AND (lower(COALESCE(d.status, '')) IN ('open', 'under_review')
           OR d.refund_execution_status IN ('pending_execution', 'failed'))
  ) OR EXISTS (
    SELECT 1 FROM public.order_refunds r
    WHERE r.order_id = p_order_id
      AND r.status IN ('pending_execution', 'processing', 'failed', 'reconciliation_required')
  );
$function$;

CREATE OR REPLACE FUNCTION public.create_seller_withdrawal_atomic(p_seller_id uuid, p_amount_sen integer, p_idempotency_key text)
 RETURNS TABLE(action text, withdrawal_id uuid, withdrawal_code text, logical_tx_id text, amount_sen integer, attempt_token uuid, masked_bank_summary text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_key text := trim(COALESCE(p_idempotency_key, ''));
  v_existing public.payout_requests;
  v_bank public.seller_payout_accounts;
  v_now timestamptz;
  v_ord RECORD;
  v_eligible_total integer := 0;
  v_remaining_to_alloc integer;
  v_take integer;
  v_wdr_code text;
  v_token uuid;
  v_wdr public.payout_requests;
  v_masked text;
  v_snapshot jsonb;
BEGIN
  IF length(v_key) < 8 THEN
    RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY';
  END IF;

  IF p_amount_sen IS NULL OR p_amount_sen < 200 THEN
    RAISE EXCEPTION 'BELOW_MINIMUM_WITHDRAWAL';
  END IF;

  -- Acquire shared seller-level lock FIRST
  PERFORM 1 FROM public.profiles p WHERE p.id = p_seller_id FOR UPDATE;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = p_seller_id
      AND lower(COALESCE(p.university_role, '')) = 'student'
      AND lower(COALESCE(p.status, '')) = 'active'
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN_ACTIVE_STUDENT_ONLY' USING ERRCODE = '42501';
  END IF;

  SELECT pr.* INTO v_existing
  FROM public.payout_requests pr
  WHERE pr.idempotency_key = v_key AND pr.seller_id = p_seller_id;

  IF FOUND THEN
    RETURN QUERY SELECT
      'existing'::text, v_existing.id, v_existing.withdrawal_code, v_existing.idempotency_key,
      v_existing.amount_sen, v_existing.attempt_token, v_existing.masked_bank_summary;
    RETURN;
  END IF;

  -- P0.2: Require active, validated AND encrypted bank account!
  SELECT b.* INTO v_bank
  FROM public.seller_payout_accounts b
  WHERE b.seller_id = p_seller_id
    AND b.is_active = true
    AND b.validation_status = 'validated'
    AND b.account_number_encrypted IS NOT NULL
    AND b.account_number_encrypted LIKE 'v1:%';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NO_ACTIVE_BANK_ACCOUNT';
  END IF;

  v_now := clock_timestamp();

  -- P0.6 & P0.7: Lock eligible completed orders with authoritative payment proof,
  --              authoritative protection_expires_at, and NO blocking disputes or outstanding refunds!
  FOR v_ord IN
    SELECT
      o.id,
      GREATEST(0, o.seller_net_sen - COALESCE((
        SELECT SUM(fa.amount_sen) FROM public.financial_adjustments fa
        WHERE fa.order_id = o.id AND fa.kind = 'seller_earnings_deduction'
      ), 0))::integer AS adjusted_net_sen,
      COALESCE((
        SELECT SUM(pa.allocated_sen) FROM public.payout_allocations pa
        WHERE pa.order_id = o.id AND pa.status IN ('reserved', 'paid')
      ), 0)::integer AS already_allocated_sen
    FROM public.orders o
    WHERE o.seller_id = p_seller_id
      AND o.status = 'completed'
      AND o.completed_at IS NOT NULL
      AND v_now >= COALESCE(o.dispute_settled_at, o.protection_expires_at, o.completed_at + interval '72 hours')
      AND public.is_order_payment_verified(o.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.order_disputes d
        WHERE d.order_id = o.id
          AND (
            lower(COALESCE(d.status, '')) IN ('open', 'under_review')
            OR d.refund_execution_status IN ('pending_execution', 'failed')
          )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.order_refunds r
        WHERE r.order_id = o.id
          AND r.status IN ('pending_execution', 'processing', 'failed', 'reconciliation_required')
      )
    ORDER BY o.completed_at ASC, o.id ASC
    FOR UPDATE OF o
  LOOP
    v_eligible_total := v_eligible_total + GREATEST(0, v_ord.adjusted_net_sen - v_ord.already_allocated_sen);
  END LOOP;

  IF p_amount_sen > v_eligible_total THEN
    RAISE EXCEPTION 'INSUFFICIENT_AVAILABLE_BALANCE';
  END IF;

  v_masked := v_bank.bank_name || ' · ' || COALESCE(v_bank.account_number_masked, '****') || ' (' || v_bank.account_holder_name || ')';
  v_snapshot := jsonb_build_object(
    'bank_name', v_bank.bank_name,
    'account_holder_name', v_bank.account_holder_name,
    'account_number_last4', v_bank.account_number_last4,
    'account_number_masked', v_bank.account_number_masked,
    'account_number_encrypted', v_bank.account_number_encrypted,
    'captured_at', v_now
  );

  v_wdr_code := 'WDR-'
    || to_char(v_now AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYMM')
    || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_token := gen_random_uuid();

  INSERT INTO public.payout_requests (
    withdrawal_code, seller_id, amount_sen, bank_snapshot, masked_bank_summary,
    status, provider, simulation_mode, idempotency_key, attempt_token,
    attempt_count, processing_started_at, created_at, updated_at
  ) VALUES (
    v_wdr_code, p_seller_id, p_amount_sen, v_snapshot, v_masked,
    'processing', 'simulated_bank', true, v_key, v_token,
    1, v_now, v_now, v_now
  )
  RETURNING * INTO v_wdr;

  INSERT INTO public.financial_execution_attempts (
    entity_type, entity_id, logical_tx_id, attempt_token, attempt_number,
    provider, simulation_mode, status, started_at
  ) VALUES (
    'withdrawal', v_wdr.id, v_wdr.idempotency_key, v_token, 1,
    'simulated_bank', true, 'started', v_now
  );

  v_remaining_to_alloc := p_amount_sen;
  FOR v_ord IN
    SELECT
      o.id,
      GREATEST(0, o.seller_net_sen - COALESCE((
        SELECT SUM(fa.amount_sen) FROM public.financial_adjustments fa
        WHERE fa.order_id = o.id AND fa.kind = 'seller_earnings_deduction'
      ), 0))::integer AS adjusted_net_sen,
      COALESCE((
        SELECT SUM(pa.allocated_sen) FROM public.payout_allocations pa
        WHERE pa.order_id = o.id AND pa.status IN ('reserved', 'paid')
      ), 0)::integer AS already_allocated_sen
    FROM public.orders o
    WHERE o.seller_id = p_seller_id
      AND o.status = 'completed'
      AND o.completed_at IS NOT NULL
      AND v_now >= COALESCE(o.dispute_settled_at, o.protection_expires_at, o.completed_at + interval '72 hours')
      AND public.is_order_payment_verified(o.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.order_disputes d
        WHERE d.order_id = o.id
          AND (
            lower(COALESCE(d.status, '')) IN ('open', 'under_review')
            OR d.refund_execution_status IN ('pending_execution', 'failed')
          )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.order_refunds r
        WHERE r.order_id = o.id
          AND r.status IN ('pending_execution', 'processing', 'failed', 'reconciliation_required')
      )
    ORDER BY o.completed_at ASC, o.id ASC
  LOOP
    EXIT WHEN v_remaining_to_alloc <= 0;
    v_take := LEAST(v_remaining_to_alloc, GREATEST(0, v_ord.adjusted_net_sen - v_ord.already_allocated_sen));
    IF v_take > 0 THEN
      INSERT INTO public.payout_allocations (
        payout_request_id, order_id, seller_id, allocated_sen, status, created_at, updated_at
      ) VALUES (
        v_wdr.id, v_ord.id, p_seller_id, v_take, 'reserved', v_now, v_now
      );
      v_remaining_to_alloc := v_remaining_to_alloc - v_take;
    END IF;
  END LOOP;

  IF v_remaining_to_alloc <> 0 THEN
    RAISE EXCEPTION 'ALLOCATION_INVARIANT_FAILED';
  END IF;

  RETURN QUERY SELECT
    'created'::text, v_wdr.id, v_wdr.withdrawal_code, v_wdr.idempotency_key,
    v_wdr.amount_sen, v_token, v_masked;
END;
$function$;

DROP FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,text);

DROP FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,text,boolean,boolean);

DROP FUNCTION public.notify_dispute_decision(orders,uuid,text,integer,boolean,boolean);

DROP FUNCTION public.buyer_report_return_atomic(uuid);

DROP FUNCTION public.confirm_return_receipt_atomic(uuid,text,boolean,text);

DROP FUNCTION public.admin_configure_refund_return_atomic(uuid,boolean,text);

-- END EMBEDDED MIGRATION BODY

DO $checks$
DECLARE
  c record;
  d uuid;
  refund public.order_refunds;
  result_order public.orders;
  claim record;
  payout record;
  provider_ref text;
  explanation text := 'Synthetic explanation authorizing final financial settlement.';
  partial boolean;
  retired_signature text;
BEGIN
  FOREACH retired_signature IN ARRAY ARRAY[
    'buyer_report_return_atomic(uuid)','confirm_return_receipt_atomic(uuid,text,boolean,text)',
    'admin_configure_refund_return_atomic(uuid,boolean,text)',
    'admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,text)',
    'admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,text,boolean,boolean)',
    'execute_approved_refund_restock_internal(uuid,uuid)'
  ] LOOP
    IF to_regprocedure('public.' || retired_signature) IS NOT NULL THEN
      RAISE EXCEPTION 'FOD07H_RETIRED_RPC_EXISTS: %', retired_signature;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated','public.claim_order_refund_execution_atomic(uuid,uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.finalize_order_refund_atomic(uuid,uuid,text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'FOD07H_REFUND_EXECUTION_EXPOSED';
  END IF;
  IF has_column_privilege('authenticated','public.order_refunds','return_instructions','SELECT')
    OR has_column_privilege('authenticated','public.order_refunds','restock_status','SELECT')
    OR NOT has_column_privilege('authenticated','public.order_refunds','refund_amount_sen','SELECT') THEN
    RAISE EXCEPTION 'FOD07H_REFUND_COLUMN_PERMISSIONS_INCORRECT';
  END IF;

  FOR c IN SELECT * FROM pg_temp.fod07h_cases ORDER BY CASE scenario WHEN 'partial' THEN 0 WHEN 'service_partial' THEN 1 ELSE 2 END LOOP
    partial := c.scenario IN ('partial','service_partial');
    IF c.scenario = 'legacy_succeeded' THEN
      IF NOT EXISTS (SELECT 1 FROM public.order_refunds r WHERE r.id = c.legacy_refund_id
        AND to_jsonb(r) - 'physical_return_retired_at' = c.refund_before AND r.physical_return_retired_at IS NULL)
        OR NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = c.order_id AND to_jsonb(o) = c.order_before)
        OR (SELECT count(*) FROM public.financial_adjustments WHERE refund_id = c.legacy_refund_id) <> 3 THEN
        RAISE EXCEPTION 'FOD07H_HISTORY_CHANGED';
      END IF;
      CONTINUE;
    END IF;

    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    IF c.scenario IN ('normal_pickup','normal_service','future_preorder') THEN
      PERFORM set_config('request.jwt.claim.sub',c.seller::text,true);
      SET LOCAL ROLE authenticated;
      IF (SELECT outcome FROM public.verify_order_pickup_pin_atomic(c.order_id,'123456'))
        IS DISTINCT FROM (CASE WHEN c.scenario = 'future_preorder' THEN 'collection_not_started' ELSE 'completed' END) THEN
        RAISE EXCEPTION 'FOD07H_PICKUP_REGRESSION_%', c.scenario;
      END IF;
      RESET ROLE;
      CONTINUE;
    END IF;

    IF c.scenario = 'legacy_pending' THEN
      SELECT * INTO STRICT refund FROM public.order_refunds r WHERE r.id = c.legacy_refund_id;
      IF refund.status <> 'pending_execution' OR refund.physical_return_retired_at IS NULL
        OR to_jsonb(refund) - 'status' - 'physical_return_retired_at' <> c.refund_before - 'status'
        OR NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = c.order_id AND to_jsonb(o) = c.order_before)
        OR EXISTS (SELECT 1 FROM public.financial_adjustments WHERE refund_id = refund.id) THEN
        RAISE EXCEPTION 'FOD07H_LEGACY_REFUND_DATA_CHANGED';
      END IF;
    ELSE
      PERFORM set_config('request.jwt.claim.sub',
        (CASE WHEN c.scenario = 'service_partial' THEN c.seller ELSE c.buyer END)::text,true);
      SET LOCAL ROLE authenticated;
      SELECT id INTO STRICT d FROM public.open_order_dispute_atomic(c.order_id,
        CASE WHEN c.scenario = 'service_partial' THEN 'buyer_service_refusal' ELSE 'not_received' END,explanation,'{}',NULL);
      BEGIN
        PERFORM public.admin_resolve_order_dispute_atomic(d,'full_refund',explanation,NULL,NULL,false,false);
        RAISE EXCEPTION 'FOD07H_NONADMIN_RESOLVED';
      EXCEPTION WHEN insufficient_privilege THEN
        IF SQLERRM <> 'FORBIDDEN_ADMIN_ONLY' THEN RAISE; END IF;
      END;
      PERFORM set_config('request.jwt.claim.sub',c.admin_id::text,true);
      PERFORM public.admin_mark_dispute_under_review_atomic(d);
      IF c.scenario = 'release' THEN
        PERFORM public.admin_resolve_order_dispute_atomic(d,'release_to_seller',explanation,NULL,NULL,true,false);
        RESET ROLE;
        IF EXISTS (SELECT 1 FROM public.order_refunds WHERE dispute_id = d)
          OR NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = c.order_id AND o.dispute_settled_at IS NOT NULL) THEN
          RAISE EXCEPTION 'FOD07H_RELEASE_WAS_GATED';
        END IF;
        SET LOCAL ROLE service_role;
        SELECT * INTO STRICT payout FROM public.create_seller_withdrawal_atomic(c.seller,980,'fod07h-' || c.order_id);
        RESET ROLE;
        IF NOT EXISTS (SELECT 1 FROM public.payout_allocations WHERE order_id = c.order_id
          AND payout_request_id = payout.withdrawal_id AND allocated_sen = 980) THEN
          RAISE EXCEPTION 'FOD07H_RELEASE_NOT_WITHDRAWABLE';
        END IF;
        CONTINUE;
      END IF;
      PERFORM public.admin_resolve_order_dispute_atomic(d,
        CASE WHEN partial THEN 'partial_refund' ELSE 'full_refund' END, explanation,
        CASE WHEN partial THEN 400 END,NULL,partial,false);
      RESET ROLE;
      SELECT * INTO STRICT refund FROM public.order_refunds r WHERE r.dispute_id = d;
      IF refund.status <> 'pending_execution' OR refund.return_required OR refund.return_status <> 'not_required'
        OR refund.restock_status <> 'not_applicable' OR refund.physical_return_retired_at IS NOT NULL THEN
        RAISE EXCEPTION 'FOD07H_NEW_REFUND_NOT_READY';
      END IF;
    END IF;

    IF NOT public.is_order_completion_blocked(c.order_id)
      OR EXISTS (SELECT 1 FROM public.orders o WHERE o.id = c.order_id AND o.dispute_settled_at IS NOT NULL) THEN
      RAISE EXCEPTION 'FOD07H_EARNINGS_NOT_FROZEN';
    END IF;
    SET LOCAL ROLE service_role;
    SELECT * INTO STRICT claim FROM public.claim_order_refund_execution_atomic(refund.id,c.admin_id);
    IF claim.action <> 'claimed' THEN RAISE EXCEPTION 'FOD07H_REFUND_NOT_CLAIMED'; END IF;
    provider_ref := 'SIM-RFD-FOD07H-' || refund.id;
    BEGIN
      PERFORM public.finalize_order_refund_atomic(refund.id,claim.attempt_token,'succeeded',provider_ref,NULL);
      RAISE EXCEPTION 'FOD07H_UNVERIFIED_SUCCESS_ACCEPTED';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'UNVERIFIED_PROVIDER_SUCCESS' THEN RAISE; END IF;
    END;
    IF c.scenario = 'partial' THEN
      PERFORM public.record_provider_attempt_outcome_atomic(claim.attempt_token,'failed',NULL,'Synthetic provider failure');
      IF public.finalize_order_refund_atomic(refund.id,claim.attempt_token,'failed',NULL,NULL) <> 'failed' THEN
        RAISE EXCEPTION 'FOD07H_FAILED_REFUND_NOT_RECORDED';
      END IF;
      RESET ROLE;
      IF NOT public.is_order_completion_blocked(c.order_id)
        OR EXISTS (SELECT 1 FROM public.financial_adjustments WHERE refund_id = refund.id) THEN
        RAISE EXCEPTION 'FOD07H_FAILED_REFUND_RELEASED_EARNINGS';
      END IF;
      SET LOCAL ROLE service_role;
      SELECT * INTO STRICT claim FROM public.claim_order_refund_execution_atomic(refund.id,c.admin_id);
      IF claim.action <> 'claimed' THEN RAISE EXCEPTION 'FOD07H_RETRY_NOT_CLAIMED'; END IF;
    END IF;
    PERFORM public.record_provider_attempt_outcome_atomic(claim.attempt_token,'succeeded',provider_ref,NULL);
    IF public.finalize_order_refund_atomic(refund.id,claim.attempt_token,'succeeded',provider_ref,NULL) <> 'succeeded'
      OR public.finalize_order_refund_atomic(refund.id,claim.attempt_token,'succeeded',provider_ref,NULL) <> 'already_succeeded'
      OR (SELECT action FROM public.claim_order_refund_execution_atomic(refund.id,c.admin_id)) <> 'already_succeeded' THEN
      RAISE EXCEPTION 'FOD07H_REFUND_OR_REPLAY_FAILED';
    END IF;
    RESET ROLE;
    SELECT * INTO STRICT result_order FROM public.orders o WHERE o.id = c.order_id;
    IF (SELECT count(*) FROM public.financial_adjustments WHERE refund_id = refund.id) <> 3
      OR NOT EXISTS (SELECT 1 FROM public.financial_adjustments WHERE refund_id = refund.id
        AND kind = 'commission_reversal' AND amount_sen = (CASE WHEN partial THEN 8 ELSE 20 END))
      OR NOT EXISTS (SELECT 1 FROM public.financial_adjustments WHERE refund_id = refund.id
        AND kind = 'seller_earnings_deduction' AND amount_sen = (CASE WHEN partial THEN 392 ELSE 980 END))
      OR (SELECT count(*) FROM public.notifications WHERE dedupe_key = 'refund-succeeded-' || refund.id) <> 2 THEN
      RAISE EXCEPTION 'FOD07H_REFUND_ACCOUNTING_CHANGED';
    END IF;
    IF partial THEN
      IF result_order.status <> 'completed' OR result_order.dispute_settled_at IS NULL
        OR result_order.completed_method IS DISTINCT FROM 'admin_resolve' OR result_order.pickup_pin IS NOT NULL THEN
        RAISE EXCEPTION 'FOD07H_PARTIAL_ORDER_NOT_SETTLED';
      END IF;
      SET LOCAL ROLE service_role;
      SELECT * INTO STRICT payout FROM public.create_seller_withdrawal_atomic(c.seller,588,'fod07h-' || c.order_id);
      RESET ROLE;
      IF (SELECT count(*) FROM public.payout_allocations WHERE order_id = c.order_id
        AND payout_request_id = payout.withdrawal_id AND allocated_sen = 588) <> 1 THEN
        RAISE EXCEPTION 'FOD07H_ADJUSTED_EARNINGS_NOT_WITHDRAWABLE';
      END IF;
    ELSIF result_order.status <> 'refunded' OR result_order.pickup_pin IS NOT NULL THEN
      RAISE EXCEPTION 'FOD07H_FULL_REFUND_NOT_SETTLED';
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM public.listings l JOIN public.order_items i ON l.id = i.listing_id
    JOIN pg_temp.fod07h_cases fixture ON i.order_id = fixture.order_id WHERE l.quantity <> 8 OR l.reserved_quantity <> 0) THEN
    RAISE EXCEPTION 'FOD07H_REFUND_MUTATED_STOCK';
  END IF;
END;
$checks$;

SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
