-- Run as database owner against the installed Phase 10F hardening schema.
BEGIN;

CREATE TEMP TABLE f08_cases (
  scenario text, buyer uuid, seller uuid, admin_id uuid, listing_id uuid, order_id uuid,
  item_id uuid, dispute_id uuid, legacy_refund uuid, original_refund jsonb,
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
  v_refund uuid;
  v_is_food boolean;
  v_preorder boolean;
  v_stock integer;
BEGIN
  SELECT id INTO STRICT area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;
  SELECT id INTO STRICT category FROM public.categories WHERE active AND kind='product' ORDER BY id LIMIT 1;
  INSERT INTO auth.users (id,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,aud,role,created_at,updated_at)
  SELECT uid,n || k || '@iluv.ums.edu.my','x',now(),'{}','{}','authenticated','authenticated',now(),now()
  FROM (VALUES (buyer,'f08b'),(seller,'f08s'),(admin_id,'f08a')) AS fixture(uid,n);
  INSERT INTO public.profiles (id,email,full_name,display_name,university_role,status)
  SELECT uid,n || k || '@iluv.ums.edu.my',n,n,'student','active'
  FROM (VALUES (buyer,'f08b'),(seller,'f08s'),(admin_id,'f08a')) AS fixture(uid,n)
  ON CONFLICT (id) DO UPDATE SET status='active',university_role='student';
  INSERT INTO public.admin_users (user_id,active) VALUES (admin_id,true);
  INSERT INTO public.seller_payout_accounts (seller_id,bank_name,account_number,account_holder_name)
    VALUES (seller,'Maybank','00000000','Synthetic seller');

  FOREACH scenario IN ARRAY ARRAY['full','partial','returned','preorder','legacy_pending','legacy_plan','legacy_done'] LOOP
    v_listing := gen_random_uuid(); v_order := gen_random_uuid(); v_item := gen_random_uuid();
    v_dispute := gen_random_uuid(); v_refund := NULL;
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
      commission_sen,seller_net_sen,status,payment_deadline,paid_at,completed_at,is_food_order,pickup_pin)
    VALUES (v_order,'F08-' || k || '-' || scenario,buyer,seller,'cart',1000,100,1100,20,980,'disputed',
      now()+interval '1 minute',now(),CASE WHEN scenario='partial' THEN now() END,v_is_food,'123456');
    INSERT INTO public.order_items (id,order_id,listing_id,title_snapshot,unit_sen,quantity,image_path,is_food,availability_mode,
      preorder_close_at,pickup_window_start,pickup_window_end,packaged_food_acknowledged)
    VALUES (v_item,v_order,v_listing,'Purchased F08 item',1000,1,seller::text || '/f08.jpg',v_is_food,
      CASE WHEN v_preorder THEN 'pre_order' ELSE 'ready' END,CASE WHEN v_preorder THEN cutoff END,
      CASE WHEN v_preorder THEN pickup END,CASE WHEN v_preorder THEN pickup+interval '1 hour' END,scenario='returned');
    INSERT INTO public.payments (order_id,transaction_ref,amount_sen,status,verified_at)
      VALUES (v_order,'F08-TX-' || v_order,1100,'paid',now());
    INSERT INTO public.order_disputes (id,order_id,opened_by,reason,dispute_code,status,previous_order_status)
    VALUES (v_dispute,v_order,buyer,'Synthetic refund inventory verification','F08-D-' || v_dispute,'under_review',
      CASE WHEN scenario='partial' THEN 'completed' ELSE 'paid' END);
    IF scenario LIKE 'legacy_%' THEN
      INSERT INTO public.order_refunds (dispute_id,order_id,refund_code,refund_type,refund_amount_sen,
        commission_reversal_sen,seller_deduction_sen,idempotency_key,status,restock_status,restock_plan,
        restock_approved_by,refund_ref,completed_at,attempt_count)
      VALUES (v_dispute,v_order,'F08-R-' || v_dispute,'full_refund',1000,20,980,'F08-R-' || v_dispute,
        CASE WHEN scenario='legacy_plan' THEN 'pending_execution' ELSE 'succeeded' END,
        CASE scenario WHEN 'legacy_pending' THEN 'pending_decision' WHEN 'legacy_plan' THEN 'approved_pending_refund'
          ELSE 'approved_restocked' END,
        CASE WHEN scenario <> 'legacy_pending' THEN jsonb_build_array(jsonb_build_object('order_item_id',v_item,'quantity',1)) END,
        CASE WHEN scenario <> 'legacy_pending' THEN admin_id END,
        CASE WHEN scenario <> 'legacy_plan' THEN 'F08-LEGACY-' || v_dispute END,
        CASE WHEN scenario <> 'legacy_plan' THEN now() END,CASE WHEN scenario='legacy_plan' THEN 0 ELSE 1 END)
      RETURNING id INTO v_refund;
      IF scenario='legacy_done' THEN
        INSERT INTO public.order_restock_logs (refund_id,order_id,order_item_id,listing_id,quantity_restored,outcome,approved_by)
          VALUES (v_refund,v_order,v_item,v_listing,1,'restocked',admin_id);
      END IF;
    END IF;
    INSERT INTO pg_temp.f08_cases VALUES (scenario,buyer,seller,admin_id,v_listing,v_order,v_item,v_dispute,v_refund,
      (SELECT to_jsonb(r) FROM public.order_refunds r WHERE r.id=v_refund),v_stock,area,category,cutoff,pickup);
  END LOOP;
END;
$fixtures$;

-- BEGIN EMBEDDED MIGRATION BODY

-- Keep existing financial and return checks. Match each installed fragment exactly.
CREATE OR REPLACE FUNCTION pg_temp.f08_replace(body text, old text, new text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  body := replace(body, E'\r\n', E'\n');
  old := replace(old, E'\r\n', E'\n');
  new := replace(new, E'\r\n', E'\n');
  IF length(body) - length(replace(body, old, '')) <> length(old) THEN
    RAISE EXCEPTION 'F08_UNEXPECTED_FUNCTION_DEFINITION: %', old;
  END IF;
  RETURN replace(body, old, new);
END;
$$;

DO $refund$
DECLARE body text;
BEGIN
  body := pg_get_functiondef('public.admin_resolve_order_dispute_atomic(uuid,text,integer,text,boolean,text)'::regprocedure);
  IF position('pending_decision' IN body) > 0 THEN
    body := pg_temp.f08_replace(body,$old$      CASE
        WHEN v_is_service_order THEN 'not_applicable'
        WHEN v_res_type = 'full_refund' THEN 'pending_decision'
        ELSE 'not_applicable'
      END,$old$,$new$      'not_applicable',$new$);
    body := pg_temp.f08_replace(body,'service orders never support physical returns or restocking',
      'service orders never support physical returns');
    EXECUTE body;
  END IF;

  body := pg_get_functiondef('public.admin_configure_refund_return_atomic(uuid,boolean,text)'::regprocedure);
  IF position('restock_plan' IN body) > 0 THEN
    body := pg_temp.f08_replace(body,$old$      restock_status = CASE WHEN r.restock_status = 'approved_pending_refund' THEN 'pending_decision' ELSE r.restock_status END,
      restock_plan = CASE WHEN r.restock_status = 'approved_pending_refund' THEN NULL ELSE r.restock_plan END,
$old$,'');
    EXECUTE body;
  END IF;

  body := pg_get_functiondef('public.finalize_order_refund_atomic(uuid,uuid,text,text,text)'::regprocedure);
  IF position('execute_approved_refund_restock_internal' IN body) > 0 THEN
    body := pg_temp.f08_replace(body,$old$  -- Execute pre-approved restock atomically on refund success (exceptions logged, never block refund!)
  IF v_refund.restock_status = 'approved_pending_refund' THEN
    PERFORM public.execute_approved_refund_restock_internal(
      v_refund.id,
      COALESCE(v_refund.restock_approved_by, v_refund.initiated_by)
    );
  END IF;
$old$,'');
    EXECUTE body;
  END IF;
END;
$refund$;

-- Drop both entry points without CASCADE. Historical logs and plans remain readable as before.
DROP FUNCTION IF EXISTS public.admin_approve_refund_restock_atomic(uuid,boolean,jsonb);
DROP FUNCTION IF EXISTS public.execute_approved_refund_restock_internal(uuid,uuid);

ALTER TABLE public.order_refunds DROP CONSTRAINT order_refunds_restock_status_check;
UPDATE public.order_refunds
SET restock_status = CASE restock_status
  WHEN 'pending_decision' THEN 'retired_pending_decision'
  WHEN 'approved_pending_refund' THEN 'retired_approved_plan'
END
WHERE restock_status IN ('pending_decision', 'approved_pending_refund');
ALTER TABLE public.order_refunds ADD CONSTRAINT order_refunds_restock_status_check
CHECK (restock_status IN ('not_applicable', 'retired_pending_decision', 'retired_approved_plan',
  'approved_restocked', 'declined', 'inventory_exception'));

-- END EMBEDDED MIGRATION BODY

DO $verify$
DECLARE
  c pg_temp.f08_cases;
  v_resolution record;
  v_refund public.order_refunds;
  v_claim record;
  v_ref text;
  v_protection timestamptz;
  v_listing public.listings;
  v_payload jsonb;
  v_item_before jsonb;
BEGIN
  IF to_regprocedure('public.admin_approve_refund_restock_atomic(uuid,boolean,jsonb)') IS NOT NULL
    OR to_regprocedure('public.execute_approved_refund_restock_internal(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'OBSOLETE_RESTOCK_RPC_EXISTS';
  END IF;
  IF has_table_privilege('authenticated','public.order_refunds','UPDATE')
    OR has_table_privilege('authenticated','public.order_restock_logs','INSERT') THEN
    RAISE EXCEPTION 'DIRECT_RESTOCK_MUTATION_ALLOWED';
  END IF;
  FOR c IN SELECT * FROM pg_temp.f08_cases ORDER BY scenario LOOP
    IF c.legacy_refund IS NOT NULL THEN
      SELECT * INTO STRICT v_refund FROM public.order_refunds WHERE id=c.legacy_refund;
      IF (to_jsonb(v_refund)-'restock_status') IS DISTINCT FROM (c.original_refund-'restock_status')
        OR v_refund.restock_status IS DISTINCT FROM (CASE c.scenario WHEN 'legacy_pending' THEN 'retired_pending_decision'
          WHEN 'legacy_plan' THEN 'retired_approved_plan' ELSE 'approved_restocked' END)
        OR (SELECT count(*) FROM public.order_restock_logs WHERE refund_id=v_refund.id)
          <> (CASE WHEN c.scenario='legacy_done' THEN 1 ELSE 0 END)
        OR (SELECT quantity FROM public.listings WHERE id=c.listing_id) <> c.stock THEN
        RAISE EXCEPTION 'LEGACY_REFUND_HISTORY_CHANGED: %', c.scenario;
      END IF;
      IF c.scenario <> 'legacy_plan' THEN CONTINUE; END IF;
      -- Complete the synthetic refund with a retired plan, exercising the former auto-restock path.
      UPDATE public.order_disputes SET status='resolved',resolution_type='full_refund',refund_amount_sen=1000,
        refund_execution_status='pending_execution' WHERE id=c.dispute_id;
    ELSE
      SELECT protection_expires_at INTO v_protection FROM public.orders WHERE id=c.order_id;
      PERFORM set_config('request.jwt.claim.sub',c.admin_id::text,true);
      SET LOCAL ROLE authenticated;
      SELECT * INTO STRICT v_resolution FROM public.admin_resolve_order_dispute_atomic(c.dispute_id,
        CASE WHEN c.scenario='partial' THEN 'partial_refund' ELSE 'full_refund' END,
        CASE WHEN c.scenario='partial' THEN 400 END,NULL,c.scenario='returned','Synthetic campus return');
      RESET ROLE;
      SELECT * INTO STRICT v_refund FROM public.order_refunds WHERE dispute_id=c.dispute_id;
      IF v_resolution.status <> 'resolved' OR v_refund.restock_status <> 'not_applicable' OR v_refund.restock_plan IS NOT NULL THEN
        RAISE EXCEPTION 'NEW_REFUND_REQUIRES_RESTOCK_DECISION';
      END IF;
    END IF;

    IF c.scenario='returned' THEN
      SET LOCAL ROLE service_role;
      BEGIN
        PERFORM public.claim_order_refund_execution_atomic(v_refund.id,c.admin_id);
        RAISE EXCEPTION 'RETURN_GATE_BYPASSED';
      EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'RETURN_CONFIRMATION_REQUIRED' THEN RAISE; END IF; END;
      RESET ROLE;
      PERFORM set_config('request.jwt.claim.sub',c.buyer::text,true);
      SET LOCAL ROLE authenticated;
      PERFORM public.buyer_report_return_atomic(v_refund.id);
      PERFORM set_config('request.jwt.claim.sub',c.seller::text,true);
      PERFORM public.confirm_return_receipt_atomic(v_refund.id,'resellable',false,NULL);
      RESET ROLE;
    END IF;

    v_ref := 'SIM-RFD-F08-' || v_refund.id;
    SET LOCAL ROLE service_role;
    SELECT * INTO STRICT v_claim FROM public.claim_order_refund_execution_atomic(v_refund.id,c.admin_id);
    IF v_claim.action <> 'claimed' OR v_claim.attempt_token IS NULL THEN RAISE EXCEPTION 'REFUND_CLAIM_FAILED'; END IF;
    PERFORM public.record_provider_attempt_outcome_atomic(v_claim.attempt_token,'succeeded',v_ref,NULL);
    IF public.finalize_order_refund_atomic(v_refund.id,v_claim.attempt_token,'succeeded',v_ref,NULL)
        IS DISTINCT FROM 'succeeded' THEN RAISE EXCEPTION 'REFUND_FINALIZATION_FAILED'; END IF;
    IF (SELECT action FROM public.claim_order_refund_execution_atomic(v_refund.id,c.admin_id)) <> 'already_succeeded'
      OR public.finalize_order_refund_atomic(v_refund.id,v_claim.attempt_token,'succeeded',v_ref,NULL) <> 'already_succeeded'
      THEN RAISE EXCEPTION 'DUPLICATE_REFUND_ACCEPTED'; END IF;
    RESET ROLE;

    SELECT * INTO STRICT v_refund FROM public.order_refunds WHERE id=v_refund.id;
    IF v_refund.status <> 'succeeded' OR v_refund.refund_ref IS DISTINCT FROM v_ref OR v_refund.attempt_count <> 1
      OR v_refund.refund_amount_sen <> (CASE WHEN c.scenario='partial' THEN 400 ELSE 1000 END)
      OR v_refund.commission_reversal_sen <> (CASE WHEN c.scenario='partial' THEN 8 ELSE 20 END)
      OR v_refund.seller_deduction_sen <> (CASE WHEN c.scenario='partial' THEN 392 ELSE 980 END)
      OR (SELECT count(*) FROM public.financial_adjustments WHERE refund_id=v_refund.id) <> 3
      OR (SELECT jsonb_object_agg(kind,amount_sen) FROM public.financial_adjustments WHERE refund_id=v_refund.id)
        IS DISTINCT FROM jsonb_build_object('refund_product',v_refund.refund_amount_sen,
          'commission_reversal',v_refund.commission_reversal_sen,'seller_earnings_deduction',v_refund.seller_deduction_sen)
      OR EXISTS (SELECT 1 FROM public.order_restock_logs WHERE refund_id=v_refund.id)
      OR (SELECT quantity FROM public.listings WHERE id=c.listing_id) <> c.stock
      OR NOT EXISTS (SELECT 1 FROM public.orders WHERE id=c.order_id
        AND status=(CASE WHEN c.scenario='partial' THEN 'completed' ELSE 'refunded' END)
        AND (CASE WHEN c.scenario='partial' THEN protection_expires_at IS NOT DISTINCT FROM v_protection
                  ELSE pickup_pin IS NULL END)) THEN
      RAISE EXCEPTION 'REFUND_FINANCIAL_OR_INVENTORY_REGRESSION: %',c.scenario;
    END IF;
    IF c.scenario NOT IN ('full','returned','preorder') THEN CONTINUE; END IF;
    SELECT l.* INTO STRICT v_listing FROM public.listings l WHERE l.id=c.listing_id;
    SELECT to_jsonb(oi) INTO STRICT v_item_before FROM public.order_items oi WHERE oi.id=c.item_id;
    v_payload := jsonb_build_object('title',v_listing.title,'description',v_listing.description,'status','published',
      'category_id',c.category,'collection_area_id',c.area,'price_sen',1000,'quantity',c.stock+1,'is_food',v_listing.is_food,
      'availability_mode',v_listing.availability_mode,'image_paths',v_listing.image_paths,
      'preorder_close_at',v_listing.preorder_close_at,'pickup_window_start',v_listing.pickup_window_start,'pickup_window_end',v_listing.pickup_window_end);
    PERFORM set_config('request.jwt.claim.sub',c.seller::text,true);
    SET LOCAL ROLE authenticated;
    IF c.scenario='preorder' THEN
      BEGIN
        PERFORM public.update_listing_atomic(c.listing_id,v_listing.updated_at,v_payload,'[]');
        RAISE EXCEPTION 'CLOSED_PREORDER_REOPENED';
      EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FOOD_EVENT_PERMANENTLY_CLOSED' THEN RAISE; END IF; END;
    ELSE
      PERFORM public.update_listing_atomic(c.listing_id,v_listing.updated_at,v_payload,'[]');
      IF (SELECT quantity FROM public.listings WHERE id=c.listing_id) <> c.stock+1 THEN
        RAISE EXCEPTION 'SELLER_STOCK_EDIT_FAILED: %',c.scenario;
      END IF;
    END IF;
    RESET ROLE;
    IF (SELECT to_jsonb(oi) FROM public.order_items oi WHERE oi.id=c.item_id) IS DISTINCT FROM v_item_before THEN
      RAISE EXCEPTION 'PURCHASED_SNAPSHOT_CHANGED';
    END IF;
  END LOOP;
END;
$verify$;

SET CONSTRAINTS ALL IMMEDIATE;
DO $$ BEGIN RAISE NOTICE 'F08_REFUND_INVENTORY_VERIFY_PASSED'; END $$;
ROLLBACK;
