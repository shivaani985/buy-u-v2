-- Run as database owner against the installed Phase 10F hardening schema.
BEGIN;

CREATE TEMP TABLE f08e_cases (
  scenario text, buyer uuid, seller uuid, admin_id uuid, listing_id uuid, order_id uuid,
  item_id uuid, dispute_id uuid, outsider uuid,
  stock integer, area text, category text, cutoff timestamptz, pickup timestamptz
) ON COMMIT DROP;

DO $fixtures$
DECLARE
  k text := substr(replace(gen_random_uuid()::text,'-',''),1,12);
  buyer uuid := gen_random_uuid();
  seller uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  area text;
  category text;
  cutoff timestamptz := clock_timestamp()+interval '1 hour';
  pickup timestamptz := (date_trunc('day',clock_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur')
    AT TIME ZONE 'Asia/Kuala_Lumpur')+interval '1 day 12 hours';
  scenario text;
  v_listing uuid;
  v_order uuid;
  v_item uuid;
  v_dispute uuid;
  outsider uuid := gen_random_uuid();
  v_is_food boolean;
  v_preorder boolean;
  v_stock integer;
BEGIN
  SELECT id INTO STRICT area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;
  SELECT id INTO STRICT category FROM public.categories WHERE active AND kind='product' ORDER BY id LIMIT 1;
  INSERT INTO auth.users (id,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,aud,role,created_at,updated_at)
  SELECT uid,n || k || '@iluv.ums.edu.my','x',now(),'{}','{}','authenticated','authenticated',now(),now()
  FROM (VALUES (buyer,'f08b'),(seller,'f08s'),(admin_id,'f08a'),(outsider,'f08u')) AS fixture(uid,n);
  INSERT INTO public.profiles (id,email,full_name,display_name,university_role,status)
  SELECT uid,n || k || '@iluv.ums.edu.my',n,n,'student','active'
  FROM (VALUES (buyer,'f08b'),(seller,'f08s'),(admin_id,'f08a'),(outsider,'f08u')) AS fixture(uid,n)
  ON CONFLICT (id) DO UPDATE SET status='active',university_role='student';
  INSERT INTO public.admin_users (user_id,active) VALUES (admin_id,true);
  INSERT INTO public.seller_payout_accounts (seller_id,bank_name,account_number,account_holder_name)
    VALUES (seller,'Maybank','00000000','Synthetic seller');

  FOREACH scenario IN ARRAY ARRAY['release','full','partial','returned','failed','historical'] LOOP
    v_listing := gen_random_uuid(); v_order := gen_random_uuid(); v_item := gen_random_uuid();
    v_dispute := gen_random_uuid();
    v_is_food := scenario IN ('returned','preorder');
    v_preorder := scenario = 'preorder';
    v_stock := CASE WHEN v_preorder THEN 0 ELSE 4 END;
    INSERT INTO public.listings (id,seller_id,title,description,kind,is_food,category_id,collection_area_id,
      price_sen,quantity,availability_mode,preorder_close_at,pickup_window_start,pickup_window_end,
      packaged_food_acknowledged,image_paths,rules_acknowledged,status,published_at)
    VALUES (v_listing,seller,'F08 synthetic item','Synthetic refund inventory verification listing.','business',v_is_food,category,area,
      1000,greatest(v_stock,1),CASE WHEN v_preorder THEN 'pre_order' ELSE 'ready' END,
      CASE WHEN v_preorder THEN cutoff END,CASE WHEN v_preorder THEN pickup END,
      CASE WHEN v_preorder THEN pickup+interval '1 hour' END,scenario='returned',
      ARRAY[seller::text || '/f08.jpg'],true,'published',now());
    IF v_preorder THEN
      UPDATE public.listings SET quantity=0,food_event_closed_at=now() WHERE id=v_listing;
    END IF;
    INSERT INTO public.orders (id,order_code,buyer_id,seller_id,source,subtotal_sen,fpx_fee_sen,total_paid_sen,
      commission_sen,seller_net_sen,status,payment_deadline,paid_at,completed_at,protection_expires_at,is_food_order,pickup_pin)
    VALUES (v_order,'F08-' || k || '-' || scenario,buyer,seller,'cart',1000,100,1100,20,980,'disputed',
      now()+interval '1 minute',now(),CASE WHEN scenario IN ('release','partial') THEN now() END,
      CASE WHEN scenario='release' THEN now()+interval '168 hours' END,v_is_food,'123456');
    INSERT INTO public.order_items (id,order_id,listing_id,title_snapshot,unit_sen,quantity,image_path,is_food,availability_mode,
      preorder_close_at,pickup_window_start,pickup_window_end,packaged_food_acknowledged)
    VALUES (v_item,v_order,v_listing,'Purchased F08 item',1000,1,seller::text || '/f08.jpg',v_is_food,
      CASE WHEN v_preorder THEN 'pre_order' ELSE 'ready' END,CASE WHEN v_preorder THEN cutoff END,
      CASE WHEN v_preorder THEN pickup END,CASE WHEN v_preorder THEN pickup+interval '1 hour' END,scenario='returned');
    INSERT INTO public.payments (order_id,transaction_ref,amount_sen,status,verified_at)
      VALUES (v_order,'F08-TX-' || v_order,1100,'paid',now());
    INSERT INTO public.order_disputes (id,order_id,opened_by,reason,dispute_code,status,previous_order_status)
    VALUES (v_dispute,v_order,buyer,'Synthetic refund inventory verification','F08-D-' || v_dispute,CASE WHEN scenario='release' THEN 'open' ELSE 'under_review' END,
      CASE WHEN scenario IN ('release','partial') THEN 'completed' ELSE 'paid' END);
    IF scenario='historical' THEN
      UPDATE public.order_disputes SET status='resolved', resolution_type='release_to_seller', resolved_at=now()
        WHERE id=v_dispute;
      INSERT INTO public.notifications (user_id,kind,title,body,href,dedupe_key)
        VALUES (buyer,'dispute_resolved','Historical notice','Historical decision','/orders/' || v_order,'history-' || v_dispute);
    END IF;
    INSERT INTO pg_temp.f08e_cases VALUES (scenario,buyer,seller,admin_id,v_listing,v_order,v_item,v_dispute,outsider,
      v_stock,area,category,cutoff,pickup);
  END LOOP;
END;
$fixtures$;

-- BEGIN EMBEDDED MIGRATION BODY

ALTER TABLE public.order_disputes ADD COLUMN IF NOT EXISTS resolution_explanation text;
GRANT SELECT (resolution_explanation) ON public.order_disputes TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_dispute_resolution_explanation()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'resolved' THEN
    IF NEW.status <> 'resolved' OR NEW.resolution_explanation IS DISTINCT FROM OLD.resolution_explanation THEN
      RAISE EXCEPTION 'DISPUTE_EXPLANATION_IMMUTABLE' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'resolved' THEN
    IF NOT public.is_active_admin() THEN
      RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE='42501';
    END IF;
    NEW.resolution_explanation := btrim(NEW.resolution_explanation,
      U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
    IF NOT COALESCE(char_length(NEW.resolution_explanation) BETWEEN 20 AND 2000,false) THEN
      RAISE EXCEPTION 'INVALID_RESOLUTION_EXPLANATION';
    END IF;
  ELSIF NEW.resolution_explanation IS NOT NULL THEN
    RAISE EXCEPTION 'INVALID_RESOLUTION_EXPLANATION';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_dispute_resolution_explanation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_dispute_resolution_explanation ON public.order_disputes;
CREATE TRIGGER trg_guard_dispute_resolution_explanation
BEFORE INSERT OR UPDATE OF status,resolution_explanation ON public.order_disputes
FOR EACH ROW EXECUTE FUNCTION public.guard_dispute_resolution_explanation();

-- Use the existing notification table, unique key and participant Realtime policy.
CREATE OR REPLACE FUNCTION public.notify_dispute_decision(
  p_order public.orders,p_event_id uuid,p_resolution text,p_amount_sen integer,p_completed boolean,p_return_required boolean
) RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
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
  ELSIF p_completed THEN
    v_kind := 'refund_succeeded';
    v_title := v_label || ' Refund Completed';
    v_buyer := 'Your simulated ' || lower(v_label) || ' refund of ' || v_amount || ' for ' || v_order || ' is complete.';
    v_seller := 'The ' || lower(v_label) || ' simulated refund for ' || v_order || ' is complete. Your earnings have been adjusted.';
  ELSE
    v_kind := 'refund_approved';
    v_title := v_label || ' Refund Approved';
    v_buyer := 'A ' || lower(v_label) || ' refund of ' || v_amount || ' was approved for ' || v_order || '.' ||
      CASE WHEN p_return_required THEN ' A physical return is required.' ELSE '' END || ' View the admin explanation and refund status.';
    v_seller := v_buyer;
  END IF;
  v_key := CASE WHEN p_completed THEN 'refund-succeeded-' ELSE 'dispute-decision-' END || p_event_id;
  INSERT INTO public.notifications(user_id,kind,title,body,href,dedupe_key)
  VALUES (p_order.buyer_id,v_kind,v_title,v_buyer,'/orders/' || p_order.id || '#dispute',v_key),
    (p_order.seller_id,v_kind,CASE WHEN p_resolution='release_to_seller' THEN 'Dispute Resolved in Your Favour' ELSE v_title END,
      v_seller,'/seller/orders/' || p_order.id || '#dispute',v_key)
  ON CONFLICT (user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_dispute_decision(public.orders,uuid,text,integer,boolean,boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION pg_temp.f08e_replace(body text, old text, new text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  body := replace(body,E'\r\n',E'\n'); old := replace(old,E'\r\n',E'\n'); new := replace(new,E'\r\n',E'\n');
  IF length(body)-length(replace(body,old,'')) <> length(old) THEN
    RAISE EXCEPTION 'F08E_UNEXPECTED_DEFINITION: %',old;
  END IF;
  RETURN replace(body,old,new);
END;
$$;

DO $resolution$
DECLARE body text;
BEGIN
  IF to_regprocedure('public.admin_resolve_order_dispute_atomic(uuid,text,integer,text,boolean,text)') IS NOT NULL THEN
    body := pg_get_functiondef('public.admin_resolve_order_dispute_atomic(uuid,text,integer,text,boolean,text)'::regprocedure);
    body := pg_temp.f08e_replace(body,'p_resolution_type text, p_refund_amount_sen',
      'p_resolution_type text, p_resolution_explanation text, p_refund_amount_sen');
    body := pg_temp.f08e_replace(body,'resolved_at timestamp with time zone)',
      'resolved_at timestamp with time zone, resolution_explanation text)');
    body := pg_temp.f08e_replace(body,'      resolution_type = v_res_type,',
      E'      resolution_type = v_res_type,\n      resolution_explanation = p_resolution_explanation,');
    body := pg_temp.f08e_replace(body,$old$    PERFORM public.safe_insert_notification(
      v_order.buyer_id,
      CASE WHEN v_return_req THEN 'return_required' ELSE 'refund_approved' END,
      CASE WHEN v_return_req
        THEN 'Return required for #' || v_order.order_code
        ELSE 'Refund approved for #' || v_order.order_code END,
      'Approved simulated refund: RM ' || to_char(v_refund_sen / 100.0, 'FM999990.00'),
      '/orders',
      'refund-approved-' || v_dispute.id::text
    );
  END IF;

  RETURN QUERY SELECT$old$,$new$  END IF;

  PERFORM public.notify_dispute_decision(v_order,v_dispute.id,v_dispute.resolution_type,
    v_dispute.refund_amount_sen,false,v_return_req);
  RETURN QUERY SELECT$new$);
    body := pg_temp.f08e_replace(body,'    v_next_order_status, v_dispute.resolved_at;',
      '    v_next_order_status, v_dispute.resolved_at, v_dispute.resolution_explanation;');
    EXECUTE body;
    DROP FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,integer,text,boolean,text);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname='admin_resolve_order_dispute_atomic'
      AND p.oid <> 'public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,text)'::regprocedure) THEN
    RAISE EXCEPTION 'F08E_UNEXPECTED_RESOLUTION_OVERLOAD';
  END IF;
END;
$resolution$;
REVOKE ALL ON FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,text) TO authenticated;

DO $completion$
DECLARE body text := pg_get_functiondef('public.finalize_order_refund_atomic(uuid,uuid,text,text,text)'::regprocedure);
BEGIN
  IF position('notify_dispute_decision' IN body) = 0 THEN
    body := pg_temp.f08e_replace(body,$old$  PERFORM public.safe_insert_notification(
    v_order.buyer_id,
    'refund_succeeded',
    'Simulated refund completed for #' || v_order.order_code,
    'Ref ' || v_clean_ref || ' · RM ' || to_char(v_refund.refund_amount_sen / 100.0, 'FM999990.00'),
    '/orders',
    'refund-succeeded-' || v_refund.id::text
  );$old$,$new$  PERFORM public.notify_dispute_decision(v_order,v_refund.id,v_refund.refund_type,
    v_refund.refund_amount_sen,true,false);$new$);
    EXECUTE body;
  END IF;
END;
$completion$;

-- END EMBEDDED MIGRATION BODY

DO $verify$
DECLARE
  c pg_temp.f08e_cases;
  v_decision text;
  v_amount integer;
  v_invalid text;
  v_explanation text := 'The decision reflects the purchased terms and the evidence both parties submitted.';
  v_notes text := 'F08E private-only admin note';
  v_result record;
  v_refund public.order_refunds;
  v_order public.orders;
  v_claim record;
  v_ref text;
  v_before_deadline timestamptz;
  v_recipient uuid;
  v_buyer_notice uuid;
  v_approval_key text;
  v_completion_key text;
  v_approval_title text;
  v_completion_title text;
BEGIN
  IF to_regprocedure('public.admin_resolve_order_dispute_atomic(uuid,text,integer,text,boolean,text)') IS NOT NULL
    OR to_regprocedure('public.admin_resolve_order_dispute_atomic(uuid,text,integer,text)') IS NOT NULL
    OR has_column_privilege('authenticated','public.order_disputes','admin_notes','SELECT')
    OR has_column_privilege('authenticated','public.order_disputes','resolution_explanation','UPDATE')
    OR has_function_privilege('authenticated','public.notify_dispute_decision(public.orders,uuid,text,integer,boolean,boolean)','EXECUTE')
    THEN RAISE EXCEPTION 'DISPUTE_PRIVACY_OR_LEGACY_BYPASS'; END IF;

  FOR c IN SELECT * FROM pg_temp.f08e_cases ORDER BY scenario LOOP
    IF c.scenario='historical' THEN
      PERFORM set_config('request.jwt.claim.sub',c.buyer::text,true);
      SET LOCAL ROLE authenticated;
      IF NOT EXISTS (SELECT 1 FROM public.order_disputes WHERE id=c.dispute_id AND status='resolved' AND resolution_explanation IS NULL)
        OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key='history-' || c.dispute_id)
        OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key='dispute-decision-' || c.dispute_id) THEN
        RAISE EXCEPTION 'HISTORICAL_DISPUTE_CHANGED';
      END IF;
      RESET ROLE;
      CONTINUE;
    END IF;

    v_decision := CASE c.scenario WHEN 'release' THEN 'release_to_seller' WHEN 'partial' THEN 'partial_refund' ELSE 'full_refund' END;
    v_amount := CASE c.scenario WHEN 'partial' THEN 400 END;
    v_approval_key := 'dispute-decision-' || c.dispute_id;
    v_approval_title := CASE c.scenario WHEN 'release' THEN 'Refund Request Declined'
      WHEN 'partial' THEN 'Partial Refund Approved' ELSE 'Full Refund Approved' END;
    SELECT protection_expires_at INTO v_before_deadline FROM public.orders WHERE id=c.order_id;
    PERFORM set_config('request.jwt.claim.sub',c.admin_id::text,true);
    SET LOCAL ROLE authenticated;
    IF c.scenario='release' THEN
      PERFORM public.admin_mark_dispute_under_review_atomic(c.dispute_id,v_notes);
      IF NOT EXISTS (SELECT 1 FROM public.order_disputes WHERE id=c.dispute_id AND status='under_review' AND resolution_explanation IS NULL)
        THEN RAISE EXCEPTION 'UNDER_REVIEW_REQUIRES_EXPLANATION'; END IF;
      BEGIN
        PERFORM public.admin_resolve_order_dispute_atomic(c.dispute_id,v_decision);
        RAISE EXCEPTION 'LEGACY_RESOLUTION_CALL_ACCEPTED';
      EXCEPTION WHEN undefined_function THEN NULL; END;
      FOREACH v_invalid IN ARRAY ARRAY[NULL,'',E' \n\t ',repeat(U&'\00A0',20),repeat('x',19),repeat('x',2001)] LOOP
        BEGIN
          PERFORM public.admin_resolve_order_dispute_atomic(c.dispute_id,v_decision,v_invalid);
          RAISE EXCEPTION 'INVALID_EXPLANATION_ACCEPTED';
        EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'INVALID_RESOLUTION_EXPLANATION' THEN RAISE; END IF; END;
      END LOOP;
    END IF;
    SELECT * INTO STRICT v_result FROM public.admin_resolve_order_dispute_atomic(c.dispute_id,v_decision,
      E' \t' || v_explanation || E'\n ',v_amount,v_notes,c.scenario='returned','Return at the campus pickup area');
    IF v_result.status <> 'resolved' OR v_result.resolution_explanation IS DISTINCT FROM v_explanation THEN
      RAISE EXCEPTION 'INVALID_SAVED_RESOLUTION';
    END IF;
    BEGIN
      PERFORM public.admin_resolve_order_dispute_atomic(c.dispute_id,v_decision,v_explanation);
      RAISE EXCEPTION 'DUPLICATE_RESOLUTION_ACCEPTED';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'DISPUTE_ALREADY_RESOLVED' THEN RAISE; END IF; END;
    RESET ROLE;
    IF NOT EXISTS (SELECT 1 FROM public.order_disputes WHERE id=c.dispute_id AND admin_notes=v_notes AND resolution_explanation=v_explanation) THEN
      RAISE EXCEPTION 'ADMIN_NOTES_OR_EXPLANATION_MISSING';
    END IF;
    BEGIN
      UPDATE public.order_disputes SET resolution_explanation=repeat('x',30) WHERE id=c.dispute_id;
      RAISE EXCEPTION 'RESOLVED_EXPLANATION_OVERWRITTEN';
    EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM <> 'DISPUTE_EXPLANATION_IMMUTABLE' THEN RAISE; END IF; END;

    FOREACH v_recipient IN ARRAY ARRAY[c.buyer,c.seller] LOOP
      PERFORM set_config('request.jwt.claim.sub',v_recipient::text,true);
      SET LOCAL ROLE authenticated;
      IF NOT EXISTS (SELECT 1 FROM public.order_disputes WHERE id=c.dispute_id AND resolution_explanation=v_explanation)
        THEN RAISE EXCEPTION 'PARTICIPANT_EXPLANATION_MISSING'; END IF;
      IF (SELECT count(*) FROM public.notifications WHERE dedupe_key=v_approval_key) <> 1 THEN
        RAISE EXCEPTION 'PARTICIPANT_NOTIFICATION_VISIBILITY_WRONG';
      END IF;
      BEGIN
        PERFORM admin_notes FROM public.order_disputes WHERE id=c.dispute_id;
        RAISE EXCEPTION 'PRIVATE_NOTES_VISIBLE';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN
        UPDATE public.order_disputes SET resolution_explanation=repeat('x',30) WHERE id=c.dispute_id;
        RAISE EXCEPTION 'PARTICIPANT_EDITED_EXPLANATION';
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN
        PERFORM public.admin_resolve_order_dispute_atomic(c.dispute_id,v_decision,v_explanation);
        RAISE EXCEPTION 'PARTICIPANT_RESOLVED_DISPUTE';
      EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM <> 'FORBIDDEN_ADMIN_ONLY' THEN RAISE; END IF; END;
      RESET ROLE;
    END LOOP;
    PERFORM set_config('request.jwt.claim.sub',c.outsider::text,true);
    SET LOCAL ROLE authenticated;
    IF EXISTS (SELECT 1 FROM public.order_disputes WHERE id=c.dispute_id)
      OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_approval_key) THEN
      RAISE EXCEPTION 'UNRELATED_USER_CAN_SEE_DISPUTE';
    END IF;
    RESET ROLE;

    SELECT * INTO STRICT v_order FROM public.orders WHERE id=c.order_id;
    PERFORM public.notify_dispute_decision(v_order,c.dispute_id,v_decision,v_result.refund_amount_sen,false,c.scenario='returned');
    IF (SELECT count(*) FROM public.notifications WHERE dedupe_key=v_approval_key) <> 2
      OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_approval_key AND user_id=c.buyer
        AND title=v_approval_title AND href='/orders/' || c.order_id || '#dispute')
      OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_approval_key AND user_id=c.seller
        AND title=(CASE WHEN c.scenario='release' THEN 'Dispute Resolved in Your Favour' ELSE v_approval_title END)
        AND href='/seller/orders/' || c.order_id || '#dispute')
      OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_approval_key
        AND (body LIKE '%' || v_notes || '%' OR body LIKE '%' || v_explanation || '%' OR replace(body,v_order.order_code,'') LIKE '%123456%'))
      OR (c.scenario<>'release' AND (SELECT count(*) FROM public.notifications WHERE dedupe_key=v_approval_key
        AND body LIKE '%RM ' || (CASE WHEN c.scenario='partial' THEN '4.00' ELSE '10.00' END) || '%') <> 2)
      OR (c.scenario='returned' AND NOT EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_approval_key AND body LIKE '%physical return is required%'))
      THEN RAISE EXCEPTION 'APPROVAL_NOTIFICATION_WRONG'; END IF;
    IF c.scenario='release' THEN
      IF v_order.status <> 'completed' OR v_order.protection_expires_at IS DISTINCT FROM v_before_deadline
        OR EXISTS (SELECT 1 FROM public.order_refunds WHERE dispute_id=c.dispute_id)
        OR EXISTS (SELECT 1 FROM public.financial_adjustments WHERE order_id=c.order_id)
        THEN RAISE EXCEPTION 'RELEASE_FINANCIAL_REGRESSION'; END IF;
      SELECT id INTO STRICT v_buyer_notice FROM public.notifications WHERE dedupe_key=v_approval_key AND user_id=c.buyer;
      PERFORM set_config('request.jwt.claim.sub',c.buyer::text,true);
      SET LOCAL ROLE authenticated;
      PERFORM public.mark_notifications_read_atomic(v_buyer_notice);
      IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE id=v_buyer_notice AND read_at IS NOT NULL) THEN
        RAISE EXCEPTION 'MARK_READ_FAILED';
      END IF;
      RESET ROLE;
      IF EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_approval_key AND user_id=c.seller AND read_at IS NOT NULL) THEN
        RAISE EXCEPTION 'SELLER_UNREAD_STATE_CHANGED';
      END IF;
      CONTINUE;
    END IF;

    SELECT * INTO STRICT v_refund FROM public.order_refunds WHERE dispute_id=c.dispute_id;
    v_completion_key := 'refund-succeeded-' || v_refund.id;
    v_completion_title := CASE c.scenario WHEN 'partial' THEN 'Partial Refund Completed' ELSE 'Full Refund Completed' END;
    IF v_order.status <> 'disputed' OR v_refund.restock_status <> 'not_applicable'
      OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_completion_key)
      THEN RAISE EXCEPTION 'REFUND_PREMATURE_COMPLETION'; END IF;
    IF c.scenario='returned' THEN
      SET LOCAL ROLE service_role;
      BEGIN
        PERFORM public.claim_order_refund_execution_atomic(v_refund.id,c.admin_id);
        RAISE EXCEPTION 'PHYSICAL_RETURN_GATE_BYPASSED';
      EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'RETURN_CONFIRMATION_REQUIRED' THEN RAISE; END IF; END;
      RESET ROLE;
      PERFORM set_config('request.jwt.claim.sub',c.buyer::text,true);
      SET LOCAL ROLE authenticated;
      PERFORM public.buyer_report_return_atomic(v_refund.id);
      PERFORM set_config('request.jwt.claim.sub',c.seller::text,true);
      PERFORM public.confirm_return_receipt_atomic(v_refund.id,'resellable',false,NULL);
      RESET ROLE;
    END IF;
    SET LOCAL ROLE service_role;
    SELECT * INTO STRICT v_claim FROM public.claim_order_refund_execution_atomic(v_refund.id,c.admin_id);
    IF v_claim.action <> 'claimed' THEN RAISE EXCEPTION 'REFUND_NOT_CLAIMED'; END IF;
    IF c.scenario='failed' THEN
      PERFORM public.record_provider_attempt_outcome_atomic(v_claim.attempt_token,'failed',NULL,'Synthetic provider failure');
      IF public.finalize_order_refund_atomic(v_refund.id,v_claim.attempt_token,'failed',NULL,'Synthetic provider failure') <> 'failed'
        THEN RAISE EXCEPTION 'FAILED_REFUND_NOT_RECORDED'; END IF;
      RESET ROLE;
      IF EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_completion_key) THEN RAISE EXCEPTION 'FAILED_REFUND_NOTIFIED_SUCCESS'; END IF;
      CONTINUE;
    END IF;
    v_ref := 'SIM-RFD-F08E-' || v_refund.id;
    PERFORM public.record_provider_attempt_outcome_atomic(v_claim.attempt_token,'succeeded',v_ref,NULL);
    IF public.finalize_order_refund_atomic(v_refund.id,v_claim.attempt_token,'succeeded',v_ref,NULL) <> 'succeeded'
      OR public.finalize_order_refund_atomic(v_refund.id,v_claim.attempt_token,'succeeded',v_ref,NULL) <> 'already_succeeded'
      THEN RAISE EXCEPTION 'REFUND_EXECUTION_OR_REPLAY_FAILED'; END IF;
    RESET ROLE;
    IF (SELECT count(*) FROM public.notifications WHERE dedupe_key=v_completion_key AND title=v_completion_title AND kind='refund_succeeded') <> 2
      OR (SELECT count(*) FROM public.notifications WHERE dedupe_key=v_approval_key) <> 2
      OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_completion_key AND
        ((user_id=c.buyer AND href <> '/orders/' || c.order_id || '#dispute') OR
         (user_id=c.seller AND href <> '/seller/orders/' || c.order_id || '#dispute') OR user_id NOT IN (c.buyer,c.seller)
         OR body LIKE '%' || v_notes || '%' OR body LIKE '%' || v_explanation || '%' OR replace(body,v_order.order_code,'') LIKE '%123456%'))
      OR NOT EXISTS (SELECT 1 FROM public.order_disputes WHERE id=c.dispute_id AND resolution_explanation=v_explanation AND refund_execution_status='executed')
      OR v_refund.refund_amount_sen <> (CASE WHEN c.scenario='partial' THEN 400 ELSE 1000 END)
      OR v_refund.commission_reversal_sen <> (CASE WHEN c.scenario='partial' THEN 8 ELSE 20 END)
      OR v_refund.seller_deduction_sen <> (CASE WHEN c.scenario='partial' THEN 392 ELSE 980 END)
      OR (SELECT count(*) FROM public.financial_adjustments WHERE refund_id=v_refund.id) <> 3
      OR (SELECT quantity FROM public.listings WHERE id=c.listing_id) <> c.stock
      OR EXISTS (SELECT 1 FROM public.order_restock_logs WHERE refund_id=v_refund.id)
      OR NOT EXISTS (SELECT 1 FROM public.orders WHERE id=c.order_id
        AND status=(CASE WHEN c.scenario='partial' THEN 'completed' ELSE 'refunded' END)
        AND (CASE WHEN c.scenario='partial' THEN protection_expires_at IS NOT DISTINCT FROM v_before_deadline ELSE pickup_pin IS NULL END))
      THEN RAISE EXCEPTION 'REFUND_FINANCIAL_OR_NOTIFICATION_REGRESSION: %',c.scenario; END IF;
  END LOOP;
END;
$verify$;

SET CONSTRAINTS ALL IMMEDIATE;
DO $$ BEGIN RAISE NOTICE 'F08E_RESOLUTION_VERIFY_PASSED'; END $$;
ROLLBACK;
