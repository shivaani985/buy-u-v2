-- Run as database owner against the installed F08E schema.
BEGIN;

CREATE TEMP TABLE f08er_cases (
  scenario text, buyer uuid, seller uuid, admin_id uuid, listing_id uuid, order_id uuid, dispute_id uuid
) ON COMMIT DROP;

DO $fixtures$
DECLARE
  k text := substr(replace(gen_random_uuid()::text,'-',''),1,12);
  buyer uuid := gen_random_uuid();
  seller uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  area text;
  category text;
  scenario text;
  v_listing uuid;
  v_order uuid;
  v_dispute uuid;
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

  FOREACH scenario IN ARRAY ARRAY['release','full','partial','legacy_review','historical'] LOOP
    v_listing := gen_random_uuid(); v_order := gen_random_uuid();
    v_dispute := gen_random_uuid();
    INSERT INTO public.listings (id,seller_id,title,description,kind,category_id,collection_area_id,
      price_sen,quantity,image_paths,rules_acknowledged,status,published_at)
    VALUES (v_listing,seller,'F08 review fixture','Synthetic dispute stage verification listing.','business',category,area,1000,4,
      ARRAY[seller::text || '/f08.jpg'],true,'published',now());
    INSERT INTO public.orders (id,order_code,buyer_id,seller_id,source,subtotal_sen,fpx_fee_sen,total_paid_sen,
      commission_sen,seller_net_sen,status,payment_deadline,paid_at,completed_at,protection_expires_at,pickup_pin)
    VALUES (v_order,'F08-' || k || '-' || scenario,buyer,seller,'cart',1000,100,1100,20,980,'disputed',
      now()+interval '1 minute',now(),CASE WHEN scenario IN ('release','partial') THEN now() END,
      CASE WHEN scenario='release' THEN now()+interval '168 hours' END,'123456');
    INSERT INTO public.order_items (order_id,listing_id,title_snapshot,unit_sen,quantity,image_path)
    VALUES (v_order,v_listing,'Purchased F08 item',1000,1,seller::text || '/f08.jpg');
    INSERT INTO public.payments (order_id,transaction_ref,amount_sen,status,verified_at)
      VALUES (v_order,'F08-TX-' || v_order,1100,'paid',now());
    INSERT INTO public.order_disputes (id,order_id,opened_by,reason,dispute_code,status,previous_order_status)
    VALUES (v_dispute,v_order,buyer,'Synthetic refund inventory verification','F08-D-' || v_dispute,CASE WHEN scenario='legacy_review' THEN 'under_review' ELSE 'open' END,
      CASE WHEN scenario IN ('release','partial') THEN 'completed' ELSE 'paid' END);
    IF scenario='historical' THEN
      PERFORM set_config('request.jwt.claim.sub',admin_id::text,true);
      SET LOCAL ROLE authenticated;
      PERFORM public.admin_resolve_order_dispute_atomic(v_dispute,'release_to_seller',
        'Historical resolution saved before the mandatory review stage.');
      RESET ROLE;
    END IF;
    INSERT INTO pg_temp.f08er_cases VALUES (scenario,buyer,seller,admin_id,v_listing,v_order,v_dispute);
  END LOOP;
END;
$fixtures$;

-- BEGIN EMBEDDED MIGRATION BODY

CREATE OR REPLACE FUNCTION public.admin_mark_dispute_under_review_atomic(p_dispute_id uuid, p_admin_notes text DEFAULT NULL)
RETURNS TABLE(id uuid, dispute_code text, status text, under_review_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order_id uuid;
  v_order public.orders;
  v_dispute public.order_disputes;
  v_now timestamptz;
  v_body text;
  v_key text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;

  SELECT d.order_id INTO v_order_id FROM public.order_disputes d WHERE d.id = p_dispute_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'DISPUTE_NOT_FOUND'; END IF;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.id = v_order_id FOR UPDATE;
  SELECT d.* INTO v_dispute FROM public.order_disputes d WHERE d.id = p_dispute_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DISPUTE_NOT_FOUND'; END IF;
  IF v_dispute.status = 'resolved' THEN RAISE EXCEPTION 'DISPUTE_ALREADY_RESOLVED'; END IF;

  IF v_dispute.status = 'open' THEN
    v_now := clock_timestamp();
    UPDATE public.order_disputes d
    SET status = 'under_review', under_review_at = v_now, under_review_by = v_uid,
        admin_notes = COALESCE(trim(p_admin_notes),d.admin_notes), updated_at = v_now
    WHERE d.id = v_dispute.id RETURNING * INTO v_dispute;

    v_body := 'Buy-U is reviewing the dispute for order #' || v_order.order_code || '. We will notify you when a decision is recorded.';
    v_key := 'dispute-under-review-' || v_dispute.id;
    INSERT INTO public.notifications(user_id,kind,title,body,href,dedupe_key)
    VALUES (v_order.buyer_id,'dispute_under_review','Dispute Under Review',v_body,'/orders/' || v_order.id || '#dispute',v_key),
      (v_order.seller_id,'dispute_under_review','Dispute Under Review',v_body,'/seller/orders/' || v_order.id || '#dispute',v_key)
    ON CONFLICT (user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  END IF;

  RETURN QUERY SELECT v_dispute.id,v_dispute.dispute_code,v_dispute.status,v_dispute.under_review_at;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_mark_dispute_under_review_atomic(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_mark_dispute_under_review_atomic(uuid,text) TO authenticated;

-- Extend the installed F08E guard without changing its explanation validation.
DO $review_guard$
DECLARE
  body text := replace(pg_get_functiondef('public.guard_dispute_resolution_explanation()'::regprocedure),E'\r\n',E'\n');
  old text := E'  IF NEW.status = ''resolved'' THEN\n';
BEGIN
  IF position('DISPUTE_REVIEW_REQUIRED' IN body) = 0 THEN
    IF length(body)-length(replace(body,old,'')) <> length(old) THEN
      RAISE EXCEPTION 'F08E_R_UNEXPECTED_DISPUTE_GUARD';
    END IF;
    body := replace(body,old,replace($guard$  IF NEW.status = 'under_review' AND (TG_OP = 'INSERT' OR OLD.status <> 'under_review') THEN
    IF TG_OP <> 'UPDATE' OR OLD.status <> 'open' OR NOT public.is_active_admin()
      OR NEW.under_review_at IS NULL OR NEW.under_review_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'INVALID_DISPUTE_REVIEW_START' USING ERRCODE='42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'under_review' AND NEW.status = 'open' THEN
    RAISE EXCEPTION 'DISPUTE_REVIEW_CANNOT_REOPEN' USING ERRCODE='42501';
  END IF;
  IF NEW.status = 'resolved' THEN
    IF TG_OP <> 'UPDATE' OR OLD.status <> 'under_review' THEN
      RAISE EXCEPTION 'DISPUTE_REVIEW_REQUIRED';
    END IF;
$guard$,E'\r\n',E'\n'));
    EXECUTE body;
  END IF;
END;
$review_guard$;

-- END EMBEDDED MIGRATION BODY

DO $verify$
DECLARE
  c pg_temp.f08er_cases;
  v_decision text;
  v_amount integer;
  v_review record;
  v_resolution record;
  v_started timestamptz;
  v_protection timestamptz;
  v_notice uuid;
  v_seller_notice uuid;
  v_read_at timestamptz;
  v_key text;
  v_explanation text := 'This decision reflects the order terms and the evidence both parties provided.';
BEGIN
  FOR c IN SELECT * FROM pg_temp.f08er_cases ORDER BY scenario LOOP
    v_key := 'dispute-under-review-' || c.dispute_id;
    IF c.scenario='historical' THEN
      IF NOT EXISTS (SELECT 1 FROM public.order_disputes WHERE id=c.dispute_id AND status='resolved'
        AND under_review_at IS NULL AND under_review_by IS NULL)
        OR (SELECT count(*) FROM public.notifications WHERE dedupe_key='dispute-decision-' || c.dispute_id) <> 2
        OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_key) THEN
        RAISE EXCEPTION 'HISTORICAL_DISPUTE_CHANGED';
      END IF;
      CONTINUE;
    END IF;

    v_decision := CASE c.scenario WHEN 'full' THEN 'full_refund' WHEN 'partial' THEN 'partial_refund' ELSE 'release_to_seller' END;
    v_amount := CASE WHEN c.scenario='partial' THEN 400 END;
    SELECT protection_expires_at INTO v_protection FROM public.orders WHERE id=c.order_id;
    PERFORM set_config('request.jwt.claim.sub',c.buyer::text,true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.admin_mark_dispute_under_review_atomic(c.dispute_id);
      RAISE EXCEPTION 'BUYER_STARTED_REVIEW';
    EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM <> 'FORBIDDEN_ADMIN_ONLY' THEN RAISE; END IF; END;
    RESET ROLE;

    PERFORM set_config('request.jwt.claim.sub',c.admin_id::text,true);
    SET LOCAL ROLE authenticated;
    IF c.scenario <> 'legacy_review' THEN
      BEGIN
        PERFORM public.admin_resolve_order_dispute_atomic(c.dispute_id,v_decision,v_explanation,v_amount);
        RAISE EXCEPTION 'OPEN_DISPUTE_RESOLVED';
      EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'DISPUTE_REVIEW_REQUIRED' THEN RAISE; END IF; END;
    END IF;
    SELECT * INTO STRICT v_review FROM public.admin_mark_dispute_under_review_atomic(c.dispute_id);
    IF v_review.status <> 'under_review' OR NOT EXISTS (SELECT 1 FROM public.order_disputes WHERE id=c.dispute_id
      AND resolution_explanation IS NULL) THEN RAISE EXCEPTION 'REVIEW_START_FAILED'; END IF;
    SELECT under_review_at INTO v_started FROM public.admin_mark_dispute_under_review_atomic(c.dispute_id,'Retry note');
    IF v_started IS DISTINCT FROM v_review.under_review_at THEN RAISE EXCEPTION 'REVIEW_TIMESTAMP_CHANGED_ON_RETRY'; END IF;
    RESET ROLE;
    IF c.scenario='legacy_review' THEN
      IF NOT EXISTS (SELECT 1 FROM public.order_disputes WHERE id=c.dispute_id AND under_review_at IS NULL AND under_review_by IS NULL)
        OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_key) THEN RAISE EXCEPTION 'LEGACY_REVIEW_BACKFILLED'; END IF;
    ELSE
      IF v_started IS NULL OR NOT EXISTS (SELECT 1 FROM public.order_disputes WHERE id=c.dispute_id AND under_review_by=c.admin_id AND admin_notes IS NULL)
        OR (SELECT count(*) FROM public.notifications WHERE dedupe_key=v_key) <> 2
        OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key=v_key AND
          (title <> 'Dispute Under Review' OR kind <> 'dispute_under_review' OR body LIKE '%Retry note%')) THEN
        RAISE EXCEPTION 'REVIEW_ATTRIBUTION_OR_NOTIFICATION_WRONG';
      END IF;
      SELECT id INTO STRICT v_notice FROM public.notifications WHERE user_id=c.buyer AND dedupe_key=v_key
        AND href='/orders/' || c.order_id || '#dispute' AND read_at IS NULL;
      SELECT id INTO STRICT v_seller_notice FROM public.notifications WHERE user_id=c.seller AND dedupe_key=v_key
        AND href='/seller/orders/' || c.order_id || '#dispute' AND read_at IS NULL;
      PERFORM set_config('request.jwt.claim.sub',c.buyer::text,true);
      SET LOCAL ROLE authenticated;
      IF public.mark_notifications_read_atomic(v_seller_notice) <> 0
        OR public.mark_notifications_read_atomic(v_notice) <> 1 THEN RAISE EXCEPTION 'NOTIFICATION_READ_SCOPE_WRONG'; END IF;
      SELECT read_at INTO STRICT v_read_at FROM public.notifications WHERE id=v_notice;
      IF v_read_at IS NULL OR public.mark_notifications_read_atomic(v_notice) <> 0
        OR (SELECT read_at FROM public.notifications WHERE id=v_notice) IS DISTINCT FROM v_read_at THEN
        RAISE EXCEPTION 'READ_STATE_NOT_PERSISTED'; END IF;
      RESET ROLE;
      PERFORM set_config('request.jwt.claim.sub',c.seller::text,true);
      SET LOCAL ROLE authenticated;
      IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE id=v_seller_notice AND read_at IS NULL)
        THEN RAISE EXCEPTION 'BUYER_READ_CHANGED_SELLER_BADGE'; END IF;
      PERFORM public.mark_notifications_read_atomic(NULL);
      IF EXISTS (SELECT 1 FROM public.notifications WHERE read_at IS NULL) THEN RAISE EXCEPTION 'MARK_ALL_FAILED'; END IF;
      RESET ROLE;
    END IF;

    PERFORM set_config('request.jwt.claim.sub',c.admin_id::text,true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.admin_resolve_order_dispute_atomic(c.dispute_id,v_decision,'',v_amount);
      RAISE EXCEPTION 'EXPLANATION_NOT_REQUIRED';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'INVALID_RESOLUTION_EXPLANATION' THEN RAISE; END IF; END;
    SELECT * INTO STRICT v_resolution FROM public.admin_resolve_order_dispute_atomic(c.dispute_id,v_decision,v_explanation,v_amount);
    RESET ROLE;
    IF v_resolution.status <> 'resolved' OR v_resolution.resolution_explanation IS DISTINCT FROM v_explanation
      OR (SELECT count(*) FROM public.notifications WHERE dedupe_key='dispute-decision-' || c.dispute_id) <> 2
      OR (SELECT under_review_at FROM public.order_disputes WHERE id=c.dispute_id) IS DISTINCT FROM v_started
      OR (SELECT protection_expires_at FROM public.orders WHERE id=c.order_id) IS DISTINCT FROM v_protection
      OR (SELECT quantity FROM public.listings WHERE id=c.listing_id) <> 4 THEN RAISE EXCEPTION 'RESOLUTION_REGRESSION'; END IF;
    IF v_decision='release_to_seller' THEN
      IF EXISTS (SELECT 1 FROM public.order_refunds WHERE dispute_id=c.dispute_id)
        OR NOT EXISTS (SELECT 1 FROM public.orders o JOIN public.order_disputes d ON d.order_id=o.id
          WHERE d.id=c.dispute_id AND o.status=d.previous_order_status) THEN RAISE EXCEPTION 'RELEASE_CHANGED_FINANCIAL_PATH'; END IF;
    ELSIF NOT EXISTS (SELECT 1 FROM public.order_refunds WHERE dispute_id=c.dispute_id AND status='pending_execution'
      AND refund_amount_sen=COALESCE(v_amount,1000) AND restock_status='not_applicable') THEN
      RAISE EXCEPTION 'REFUND_APPROVAL_CHANGED';
    END IF;
  END LOOP;
END;
$verify$;

SET CONSTRAINTS ALL IMMEDIATE;
DO $$ BEGIN RAISE NOTICE 'F08E_R_REVIEW_NOTIFICATIONS_VERIFY_PASSED'; END $$;
ROLLBACK;
