-- Phase 10F hardening rollback verification. Run as database owner.
BEGIN;

-- BEGIN EMBEDDED MIGRATION BODY

-- Match installed definitions exactly and preserve their permissions and checks.
CREATE OR REPLACE FUNCTION pg_temp.replace_food_fragment(body text, old text, new text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  body := replace(body, E'\r\n', E'\n');
  old := replace(old, E'\r\n', E'\n');
  new := replace(new, E'\r\n', E'\n');
  IF length(body) - length(replace(body, old, '')) <> length(old) THEN
    RAISE EXCEPTION 'PHASE_10F_HARDENING_UNEXPECTED_DEFINITION: %', old;
  END IF;
  RETURN replace(body, old, new);
END;
$$;

DO $payment$
DECLARE body text := pg_get_functiondef('public.confirm_checkout_payment_atomic(uuid,text,text,integer,jsonb)'::regprocedure);
BEGIN
  -- Sandbox supplies a date without a timezone or a documented completion guarantee.
  IF position('v_food_on_time' IN body) > 0 THEN
    body := pg_temp.replace_food_fragment(body,E'  v_food_on_time boolean := false;\n  v_verified_paid_at timestamptz;\n','');
    body := pg_temp.replace_food_fragment(body,$old$  -- Only the service-side verified provider lookup supplies this timestamp.
  IF v_session.source = 'cart' AND v_session.status = 'pending_payment'
    AND EXISTS (SELECT 1 FROM public.orders o JOIN public.order_items oi ON oi.order_id=o.id
       WHERE o.checkout_session_id=v_session.id AND oi.is_food AND oi.availability_mode='pre_order') THEN
    BEGIN
      v_verified_paid_at := (p_raw_callback->'verified_tx'->>'paidAt')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      v_verified_paid_at := NULL;
    END;
    v_food_on_time := COALESCE(v_verified_paid_at >= v_session.created_at
      AND v_verified_paid_at < v_session.payment_deadline AND v_verified_paid_at <= v_now,false);
  END IF;
$old$,'');
    body := pg_temp.replace_food_fragment(body,'     OR (v_now >= v_session.payment_deadline AND NOT v_food_on_time) THEN',
      '     OR v_now >= v_session.payment_deadline THEN');
    body := pg_temp.replace_food_fragment(body,'  IF (v_now >= v_session.payment_deadline AND NOT v_food_on_time)',
      '  IF v_now >= v_session.payment_deadline');
    EXECUTE body;
  ELSIF position('verified_paid_at' IN body) > 0 THEN
    RAISE EXCEPTION 'PHASE_10F_HARDENING_UNEXPECTED_PAYMENT_DEFINITION';
  END IF;
END;
$payment$;

-- Mixed physical orders can contain packaged items at different collection areas.
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS food_collection_area_name text;
DO $checkout$
DECLARE body text := pg_get_functiondef('public.create_cart_checkout_atomic(text,jsonb,uuid[])'::regprocedure);
BEGIN
  IF position('food_collection_area_name' IN body) = 0 THEN
    body := pg_temp.replace_food_fragment(body,
      $old$             l.image_paths, l.is_food, l.availability_mode, l.service_mode,$old$,
      $new$             l.image_paths, l.is_food, l.availability_mode, l.service_mode,
             CASE WHEN l.is_food THEN (SELECT ca.name FROM public.collection_areas ca
               WHERE ca.id = l.collection_area_id) END AS food_collection_area_name,$new$);
    body := pg_temp.replace_food_fragment(body,
      'pickup_window_end, preorder_close_at, packaged_food_acknowledged, pickup_note,',
      'pickup_window_end, preorder_close_at, packaged_food_acknowledged, food_collection_area_name, pickup_note,');
    body := pg_temp.replace_food_fragment(body,'        v_ci.packaged_food_acknowledged,',
      E'        v_ci.packaged_food_acknowledged,\n        v_ci.food_collection_area_name,');
    EXECUTE body;
  END IF;
END;
$checkout$;

-- Both the seller RPC and checkout update parent and variant quantities in one
-- transaction. A direct edit must leave the same invariant at commit.
CREATE OR REPLACE FUNCTION public.check_preorder_variant_totals()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_listing_id uuid;
  parent public.listings;
  active_qty bigint;
  active_reserved bigint;
BEGIN
  IF TG_TABLE_NAME = 'listings' THEN
    v_listing_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    v_listing_id := OLD.listing_id;
  ELSE
    v_listing_id := NEW.listing_id;
  END IF;
  SELECT l.* INTO parent FROM public.listings l WHERE l.id = v_listing_id;
  IF NOT FOUND OR NOT parent.is_food OR parent.availability_mode <> 'pre_order'
    OR NOT parent.has_variants OR parent.status <> 'published' THEN RETURN NULL; END IF;

  SELECT COALESCE(sum(v.quantity),0), COALESCE(sum(v.reserved_quantity),0)
  INTO active_qty, active_reserved FROM public.listing_variants v WHERE v.listing_id = parent.id AND v.active;
  IF parent.quantity <> active_qty OR parent.reserved_quantity <> active_reserved THEN
    RAISE EXCEPTION 'FOOD_VARIANT_TOTAL_MISMATCH';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.check_preorder_variant_totals() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_food_listing_totals ON public.listings;
CREATE CONSTRAINT TRIGGER trg_food_listing_totals
AFTER INSERT OR UPDATE OF quantity, reserved_quantity, has_variants, status, is_food, availability_mode ON public.listings
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (NEW.is_food AND NEW.availability_mode = 'pre_order' AND NEW.has_variants AND NEW.status = 'published')
EXECUTE FUNCTION public.check_preorder_variant_totals();

DROP TRIGGER IF EXISTS trg_food_variant_totals ON public.listing_variants;
CREATE CONSTRAINT TRIGGER trg_food_variant_totals
AFTER INSERT OR UPDATE OF quantity, reserved_quantity, active OR DELETE ON public.listing_variants
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_preorder_variant_totals();

CREATE OR REPLACE FUNCTION public.food_order_chat_terms(p_order uuid, p_item uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH purchased AS (
    SELECT COALESCE(oi.food_collection_area_name,
      CASE WHEN oi.availability_mode = 'pre_order' THEN o.collection_area_name END) AS area,
      oi.pickup_window_start, oi.pickup_window_end, oi.preorder_close_at
    FROM public.orders o JOIN public.order_items oi ON oi.order_id = o.id
    WHERE o.id = p_order AND oi.is_food AND (p_item IS NULL OR oi.id = p_item)
  )
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'pickup', CASE WHEN count(DISTINCT area) = 1 THEN min(area) END,
    'foodPickupAreas', CASE WHEN count(DISTINCT area) > 1 THEN
      jsonb_agg(DISTINCT area ORDER BY area) FILTER (WHERE area IS NOT NULL) END,
    'foodPickupStart', min(pickup_window_start), 'foodPickupEnd', max(pickup_window_end),
    'foodCutoff', CASE WHEN p_item IS NOT NULL THEN min(preorder_close_at) END,
    'foodCutoffs', CASE WHEN p_item IS NULL THEN
      jsonb_agg(DISTINCT preorder_close_at ORDER BY preorder_close_at)
        FILTER (WHERE preorder_close_at IS NOT NULL) END
  )) FROM purchased;
$$;
REVOKE ALL ON FUNCTION public.food_order_chat_terms(uuid,uuid) FROM PUBLIC, anon, authenticated;

DO $chat$
DECLARE body text;
BEGIN
  body := pg_get_functiondef('public.build_chat_context(uuid,text,uuid,uuid,uuid)'::regprocedure);
  IF position('food_order_chat_terms' IN body) = 0 THEN
    body := pg_temp.replace_food_fragment(body,
      $old$  v_base := v_base || jsonb_build_object('code',v_order.order_code,'orderStatus',v_order.status);$old$,
      $new$  v_base := v_base || jsonb_build_object('code',v_order.order_code,'orderStatus',v_order.status)
    || public.food_order_chat_terms(p_target,p_item);$new$);
    body := pg_temp.replace_food_fragment(body,'IF v_image IS NULL AND NOT v_item.is_service THEN',
      'IF v_image IS NULL AND NOT v_item.is_service AND NOT v_item.is_food THEN');
    body := pg_temp.replace_food_fragment(body,$old$  IF v_image IS NULL THEN
    SELECT l.image_paths[1] INTO v_image FROM public.listings l WHERE l.id = v_item.listing_id;
  END IF;$old$,$new$  IF v_image IS NULL AND NOT v_item.is_food THEN
    SELECT l.image_paths[1] INTO v_image FROM public.listings l WHERE l.id = v_item.listing_id;
  END IF;$new$);
    EXECUTE body;
  END IF;

  body := pg_get_functiondef('public.present_chat_context(jsonb,uuid,uuid)'::regprocedure);
  IF position('food_order_chat_terms' IN body) = 0 THEN
    body := pg_temp.replace_food_fragment(body,
      $old$v_result := v_result - ARRAY['title','imagePath','variation','priceMinSen','priceMaxSen'];$old$,
      $new$v_result := v_result - ARRAY['title','imagePath','variation','variantId','priceMinSen','priceMaxSen',
        'foodCutoff','foodPickupStart','foodPickupEnd'];$new$);
    body := pg_temp.replace_food_fragment(body,
      $old$    IF NOT FOUND THEN RETURN jsonb_build_object('kind','order','unavailable','Order Unavailable'); END IF;$old$,
      $new$    IF NOT FOUND THEN RETURN jsonb_build_object('kind','order','unavailable','Order Unavailable'); END IF;
    -- Fill historical references from purchased snapshots without rewriting sent messages.
    v_result := public.food_order_chat_terms(v_target,(p_context->>'itemId')::uuid) || v_result;$new$);
    EXECUTE body;
  END IF;
END;
$chat$;

-- END EMBEDDED MIGRATION BODY

-- Use the installed expiry routine with only its selection scoped to the fixture.
DO $scope_expiry$
DECLARE body text := pg_get_functiondef('public.release_expired_cart_orders()'::regprocedure);
BEGIN
  body := pg_temp.replace_food_fragment(body, 'public.release_expired_cart_orders()', 'pg_temp.verify_release(p_fixture uuid)');
  body := pg_temp.replace_food_fragment(body, 'AND checkout_session_id IS NULL', 'AND false');
  body := pg_temp.replace_food_fragment(body, E'FROM public.checkout_sessions\n    WHERE source =',
    E'FROM public.checkout_sessions\n    WHERE id = p_fixture AND source =');
  EXECUTE body;
END;
$scope_expiry$;

DO $verify_food$
DECLARE
  k text := substr(replace(gen_random_uuid()::text,'-',''),1,12);
  buyer uuid := gen_random_uuid();
  seller uuid := gen_random_uuid();
  food uuid := gen_random_uuid();
  second_food uuid := gen_random_uuid();
  packaged uuid := gen_random_uuid();
  second_packaged uuid := gen_random_uuid();
  sold_variant uuid := gen_random_uuid();
  remaining_variant uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
  conversion uuid := gen_random_uuid();
  c1 uuid := gen_random_uuid();
  c2 uuid := gen_random_uuid();
  c3 uuid := gen_random_uuid();
  c4 uuid := gen_random_uuid();
  session_id uuid;
  expiry_session uuid;
  manual_session uuid;
  expiry_listing uuid := gen_random_uuid();
  expiry_cart uuid := gen_random_uuid();
  expiry_cutoff timestamptz;
  evidence jsonb;
  conversation uuid := gen_random_uuid();
  whole_message uuid := gen_random_uuid();
  item_message uuid := gen_random_uuid();
  product_message uuid := gen_random_uuid();
  whole_ref jsonb;
  item_ref jsonb;
  food_order uuid;
  food_item uuid;
  old_area text;
  packaged_order uuid;
  extra_variant uuid := gen_random_uuid();
  checkout_deadline timestamptz;
  cutoff timestamptz := clock_timestamp()+interval '5 minutes';
  pickup timestamptz := date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur') AT TIME ZONE 'Asia/Kuala_Lumpur' + interval '1 day 12 hours';
  area text;
  second_area text := 'food-verify-' || k;
  cat text;
  child_count integer;
  item record;
  dispute_id uuid;
  refund_id uuid;
  restock_result text;
BEGIN
  SELECT id INTO STRICT area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;
  SELECT id INTO STRICT cat FROM public.categories WHERE active AND kind='product' ORDER BY id LIMIT 1;
  INSERT INTO public.collection_areas (id,name) VALUES (second_area,'Fixture Additional Area');
  INSERT INTO auth.users (id,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,aud,role,created_at,updated_at)
  SELECT uid,n || k || '@iluv.ums.edu.my','x',now(),'{}','{}','authenticated','authenticated',now(),now()
    FROM (VALUES (buyer,'food_b_'),(seller,'food_s_')) AS users(uid,n);
  INSERT INTO public.profiles (id,email,full_name,display_name,university_role,status)
  SELECT uid,n || k || '@iluv.ums.edu.my',n,n,'student','active'
    FROM (VALUES (buyer,'food_b_'),(seller,'food_s_')) AS users(uid,n)
  ON CONFLICT (id) DO UPDATE SET status='active',university_role='student';

  INSERT INTO public.listings (id,seller_id,title,description,kind,is_food,category_id,collection_area_id,
    price_sen,quantity,availability_mode,preorder_close_at,pickup_window_start,pickup_window_end,
    packaged_food_acknowledged,image_paths,rules_acknowledged,status,published_at)
  VALUES (food,seller,'Fixture Nasi lemak','Synthetic campus food fixture with collection hours.','business',true,cat,area,
      600,30,'pre_order',cutoff,pickup,pickup+interval '1 hour',false,ARRAY[seller::text || '/food.jpg'],true,'published',now()),
    (second_food,seller,'Fixture Nasi ayam','Synthetic campus food fixture with collection hours.','business',true,cat,area,
      700,30,'pre_order',cutoff,pickup+interval '2 hours',pickup+interval '3 hours',false,ARRAY[seller::text || '/food2.jpg'],true,'published',now()),
    (packaged,seller,'Fixture shelf-stable biscuits','Synthetic packaged biscuits for verification only.','business',true,cat,area,
      300,10,'ready',NULL,NULL,NULL,true,ARRAY[seller::text || '/packaged.jpg'],true,'published',now()),
    (second_packaged,seller,'Fixture shelf-stable crisps','Synthetic packaged crisps for verification only.','business',true,cat,second_area,
      300,10,'ready',NULL,NULL,NULL,true,ARRAY[seller::text || '/crisps.jpg'],true,'published',now());
  UPDATE public.listings SET has_variants=true, option_groups=ARRAY['Flavour'], variation_photo_group='Flavour' WHERE id=second_food;
  INSERT INTO public.listing_variants (id,listing_id,option_values,price_sen,quantity,active,image_path)
  VALUES (sold_variant,second_food,'{"Flavour":"Spicy"}',700,1,true,seller::text || '/food2.jpg'),
         (remaining_variant,second_food,'{"Flavour":"Mild"}',700,29,true,NULL);
  BEGIN
    INSERT INTO public.listings (id,seller_id,title,description,kind,is_food,category_id,collection_area_id,price_sen,
      quantity,availability_mode,status)
    VALUES (legacy,seller,'Fixture unclassified food','Synthetic listing without acknowledgment.','business',true,cat,area,
      300,1,'ready','published');
    RAISE EXCEPTION 'UNCLASSIFIED_FOOD_ACCEPTED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FOOD_CLASSIFICATION_REQUIRED' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public.listings SET allow_offers=true WHERE id=packaged;
    RAISE EXCEPTION 'FOOD_BARGAINING_ACCEPTED';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'FOOD_OFFERS_FORBIDDEN' THEN RAISE; END IF;
  END;

  PERFORM set_config('request.jwt.claim.sub',seller::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',seller,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.listings (id,seller_id,title,description,kind,is_food,category_id,collection_area_id,
    price_sen,quantity,availability_mode,has_variants,option_groups,image_paths,rules_acknowledged,status,published_at)
  VALUES (conversion,seller,'Conversion fixture','Synthetic listing eligible for food conversion.','business',false,cat,area,
    600,5,'ready',true,ARRAY['Flavour'],ARRAY[seller::text || '/conversion.jpg'],true,'published',now());
  INSERT INTO public.listing_variants (listing_id,option_values,price_sen,quantity,active)
  VALUES (conversion,'{"Flavour":"Original"}',600,4,true);
  -- Drain setup events so only the listing conversion can detect the mismatch.
  SET CONSTRAINTS trg_food_listing_totals, trg_food_variant_totals IMMEDIATE;
  SET CONSTRAINTS trg_food_listing_totals, trg_food_variant_totals DEFERRED;
  BEGIN
    UPDATE public.listings SET is_food=true,availability_mode='pre_order',preorder_close_at=cutoff,
      pickup_window_start=pickup,pickup_window_end=pickup+interval '1 hour' WHERE id=conversion;
    IF NOT FOUND THEN RAISE EXCEPTION 'DIRECT_FOOD_CONVERSION_NOT_APPLIED'; END IF;
    SET CONSTRAINTS trg_food_listing_totals IMMEDIATE;
    RAISE EXCEPTION 'MISMATCHED_FOOD_CONVERSION_ACCEPTED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FOOD_VARIANT_TOTAL_MISMATCH' THEN RAISE; END IF; END;
  UPDATE public.listings SET quantity=4 WHERE id=conversion;
  UPDATE public.listings SET is_food=true,availability_mode='pre_order',preorder_close_at=cutoff,
    pickup_window_start=pickup,pickup_window_end=pickup+interval '1 hour' WHERE id=conversion;
  IF NOT FOUND THEN RAISE EXCEPTION 'MATCHED_FOOD_CONVERSION_NOT_APPLIED'; END IF;
  SET CONSTRAINTS trg_food_listing_totals IMMEDIATE;
  SET CONSTRAINTS trg_food_listing_totals DEFERRED;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub',buyer::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',buyer,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.cart_items (id,user_id,listing_id,variant_id,quantity)
  VALUES (c1,buyer,food,NULL,30),(c2,buyer,second_food,sold_variant,1),
    (c3,buyer,packaged,NULL,1),(c4,buyer,second_packaged,NULL,1);
  RESET ROLE;
  UPDATE public.listings SET preorder_close_at=cutoff-interval '30 seconds' WHERE id=food;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.create_cart_checkout_atomic('stale-' || k,NULL,ARRAY[c1]);
    RAISE EXCEPTION 'STALE_SCHEDULE_ACCEPTED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FOOD_SCHEDULE_RECONFIRM' THEN RAISE; END IF; END;
  IF public.reconfirm_food_cart_schedule(c1,'[]'::jsonb) THEN RAISE EXCEPTION 'UNSEEN_SCHEDULE_CONFIRMED'; END IF;
  IF NOT public.reconfirm_food_cart_schedule(c1, (SELECT public.food_schedule(l) FROM public.listings l WHERE l.id=food)) THEN
    RAISE EXCEPTION 'RECONFIRM_FAILED';
  END IF;
  SELECT t.id,t.payment_deadline INTO STRICT session_id,checkout_deadline
  FROM public.create_cart_checkout_atomic('food-' || k,NULL,ARRAY[c1,c2,c3,c4]) t;
  RESET ROLE;
  IF checkout_deadline IS DISTINCT FROM cutoff-interval '30 seconds' THEN RAISE EXCEPTION 'FOOD_CHECKOUT_CUTOFF_WRONG'; END IF;
  SELECT count(*) INTO child_count FROM public.orders WHERE checkout_session_id=session_id;
  IF child_count <> 3 OR NOT EXISTS (SELECT 1 FROM public.checkout_sessions WHERE id=session_id AND fpx_fee_sen=100)
    OR NOT EXISTS (
      SELECT 1 FROM public.order_items oi JOIN public.orders o ON o.id=oi.order_id
      WHERE o.checkout_session_id=session_id AND oi.listing_id=food AND oi.quantity=30
      AND oi.pickup_window_start=pickup AND oi.pickup_window_end=pickup+interval '1 hour'
      AND oi.preorder_close_at=checkout_deadline
    ) THEN RAISE EXCEPTION 'FOOD_GROUP_OR_SNAPSHOT_WRONG'; END IF;
  BEGIN
    UPDATE public.listings SET pickup_window_end=pickup+interval '90 minutes' WHERE id=food;
    RAISE EXCEPTION 'RESERVED_SCHEDULE_EDIT_ACCEPTED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FOOD_EVENT_SCHEDULE_LOCKED' THEN RAISE; END IF; END;
  UPDATE public.checkout_sessions SET bill_creation_state='ready',bill_code='bill-' || k,
    bill_url='https://dev.toyyibpay.com/bill-' || k WHERE id=session_id;
  SET LOCAL ROLE service_role;
  IF public.confirm_checkout_payment_atomic(session_id,'bill-' || k,'tx-' || k,19400,'{}') IS DISTINCT FROM 'confirmed_paid'
    OR public.confirm_checkout_payment_atomic(session_id,'bill-' || k,'tx-' || k,19400,'{}') IS DISTINCT FROM 'already_paid'
    THEN RAISE EXCEPTION 'PAYMENT_OR_DUPLICATE_CALLBACK_WRONG'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id=second_food AND quantity=29 AND food_event_closed_at IS NULL)
    THEN RAISE EXCEPTION 'PARTIAL_VARIANT_SELL_OUT_CLOSED_EVENT'; END IF;

  -- After a partial sale, direct edits must preserve the active totals and purchased options.
  PERFORM set_config('request.jwt.claim.sub',seller::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',seller,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.listing_variants SET quantity=30 WHERE id=remaining_variant;
    SET CONSTRAINTS trg_food_variant_totals IMMEDIATE;
    RAISE EXCEPTION 'UNSYNCED_VARIANT_EDIT_ACCEPTED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FOOD_VARIANT_TOTAL_MISMATCH' THEN RAISE; END IF; END;
  BEGIN
    DELETE FROM public.listing_variants WHERE id=sold_variant;
    RAISE EXCEPTION 'PURCHASED_VARIANT_DELETED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FOOD_COMMITTED_VARIANT' THEN RAISE; END IF; END;
  UPDATE public.listing_variants SET price_sen=800 WHERE id=sold_variant;
  UPDATE public.listing_variants SET active=false WHERE id=remaining_variant;
  UPDATE public.listings SET quantity=0 WHERE id=second_food;
  SET CONSTRAINTS trg_food_variant_totals, trg_food_listing_totals IMMEDIATE;
  SET CONSTRAINTS trg_food_variant_totals, trg_food_listing_totals DEFERRED;
  UPDATE public.listing_variants SET active=true,quantity=28 WHERE id=remaining_variant;
  INSERT INTO public.listing_variants (id,listing_id,option_values,price_sen,quantity,active)
    VALUES (extra_variant,second_food,'{"Flavour":"Extra"}',700,1,true);
  UPDATE public.listings SET quantity=29 WHERE id=second_food;
  SET CONSTRAINTS trg_food_variant_totals, trg_food_listing_totals IMMEDIATE;
  SET CONSTRAINTS trg_food_variant_totals, trg_food_listing_totals DEFERRED;
  DELETE FROM public.listing_variants WHERE id=extra_variant;
  UPDATE public.listings SET quantity=28 WHERE id=second_food;
  BEGIN
    UPDATE public.listings SET pickup_window_end=pickup+interval '4 hours' WHERE id=second_food;
    RAISE EXCEPTION 'PAID_SCHEDULE_EDIT_ACCEPTED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FOOD_EVENT_SCHEDULE_LOCKED' THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claim.sub',buyer::text,true);
  INSERT INTO public.cart_items (id,user_id,listing_id,variant_id,quantity) VALUES (c2,buyer,second_food,remaining_variant,1);
  SELECT t.id INTO STRICT manual_session FROM public.create_cart_checkout_atomic('manual-' || k,NULL,ARRAY[c2]) t;
  PERFORM set_config('request.jwt.claim.sub',seller::text,true);
  IF NOT public.close_food_preorder(second_food) THEN RAISE EXCEPTION 'MANUAL_CLOSE_FAILED'; END IF;
  BEGIN
    UPDATE public.listing_variants SET quantity=30 WHERE id=remaining_variant;
    RAISE EXCEPTION 'CLOSED_VARIANT_CAPACITY_INCREASED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FOOD_EVENT_PERMANENTLY_CLOSED' THEN RAISE; END IF; END;
  RESET ROLE;
  UPDATE public.checkout_sessions SET bill_creation_state='ready',bill_code='manual-' || k WHERE id=manual_session;
  SET LOCAL ROLE service_role;
  IF public.confirm_checkout_payment_atomic(manual_session,'manual-' || k,'manual-tx-' || k,800,'{}')
    IS DISTINCT FROM 'confirmed_paid' THEN RAISE EXCEPTION 'MANUAL_CLOSE_DROPPED_RESERVATION'; END IF;
  RESET ROLE;

  SELECT o.id,oi.id,o.collection_area_name INTO STRICT food_order,food_item,old_area
    FROM public.orders o JOIN public.order_items oi ON oi.order_id=o.id
    WHERE o.checkout_session_id=session_id AND oi.listing_id=second_food;
  SELECT oi.order_id INTO STRICT packaged_order FROM public.order_items oi JOIN public.orders o ON o.id=oi.order_id
    WHERE o.checkout_session_id=session_id AND oi.listing_id=second_packaged
    AND oi.food_collection_area_name='Fixture Additional Area';
  IF jsonb_array_length(public.food_order_chat_terms(packaged_order,NULL)->'foodPickupAreas') IS DISTINCT FROM 2
    THEN RAISE EXCEPTION 'MIXED_PACKAGED_COLLECTION_AREAS_WRONG'; END IF;
  INSERT INTO public.conversations (id,member_a,member_b) VALUES (conversation,least(buyer,seller),greatest(buyer,seller));
  PERFORM set_config('request.jwt.claim.sub',buyer::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',buyer,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM public.send_contextual_message(whole_message,conversation,'','{}','order',food_order);
  PERFORM public.send_contextual_message(item_message,conversation,'','{}','order',food_order,NULL,food_item);
  PERFORM public.send_contextual_message(product_message,conversation,'','{}','product',second_food);
  RESET ROLE;
  UPDATE public.listings SET title='Changed name',status='archived' WHERE id=second_food;
  SET LOCAL ROLE authenticated;
  SELECT reference INTO STRICT whole_ref FROM public.read_chat_contexts(ARRAY[whole_message]);
  SELECT reference INTO STRICT item_ref FROM public.read_chat_contexts(ARRAY[item_message]);
  IF whole_ref->>'pickup' IS DISTINCT FROM old_area OR item_ref->>'pickup' IS DISTINCT FROM old_area
    OR (whole_ref->'foodCutoffs'->>0)::timestamptz IS DISTINCT FROM cutoff
    OR (item_ref->>'foodCutoff')::timestamptz IS DISTINCT FROM cutoff
    OR (whole_ref->>'foodPickupStart')::timestamptz IS DISTINCT FROM pickup+interval '2 hours'
    OR (item_ref->>'foodPickupEnd')::timestamptz IS DISTINCT FROM pickup+interval '3 hours'
    OR item_ref->>'title' IS DISTINCT FROM 'Fixture Nasi ayam'
    OR item_ref->>'imagePath' IS DISTINCT FROM seller::text || '/food2.jpg'
    OR item_ref->'variation'->>'Flavour' IS DISTINCT FROM 'Spicy' OR item_ref->>'quantity' IS DISTINCT FROM '1'
    OR item_ref->>'priceMinSen' IS DISTINCT FROM '700'
    OR COALESCE(item_ref->>'code','') = '' OR item_ref ? 'pickupPin' OR whole_ref ? 'pickupPin'
    OR EXISTS (SELECT 1 FROM public.read_chat_contexts(ARRAY[product_message]) WHERE reference ?| ARRAY['foodCutoff','foodPickupStart','foodPickupEnd','priceMinSen','imagePath','title'])
    THEN RAISE EXCEPTION 'HISTORICAL_CHAT_SNAPSHOT_WRONG'; END IF;
  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  IF EXISTS (SELECT 1 FROM public.read_chat_contexts(ARRAY[whole_message,item_message]))
    THEN RAISE EXCEPTION 'ORDER_REFERENCES_VISIBLE_TO_OUTSIDER'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub',buyer::text,true);

  expiry_cutoff := clock_timestamp()+interval '4 seconds';
  INSERT INTO public.listings (id,seller_id,title,description,kind,is_food,category_id,collection_area_id,
    price_sen,quantity,availability_mode,preorder_close_at,pickup_window_start,pickup_window_end,
    image_paths,rules_acknowledged,status,published_at)
  VALUES (expiry_listing,seller,'Expiry fixture','Synthetic campus food reservation expiry fixture.','business',true,cat,area,
    600,1,'pre_order',expiry_cutoff,pickup,pickup+interval '1 hour',ARRAY[seller::text || '/expiry.jpg'],true,'published',now());
  SET LOCAL ROLE authenticated;
  INSERT INTO public.cart_items (id,user_id,listing_id,quantity) VALUES (expiry_cart,buyer,expiry_listing,1);
  SELECT t.id INTO STRICT expiry_session FROM public.create_cart_checkout_atomic('expiry-early-' || k,NULL,ARRAY[expiry_cart]) t;
  RESET ROLE;
  UPDATE public.checkout_sessions SET created_at=clock_timestamp()-interval '3 minutes',payment_deadline=clock_timestamp()-interval '1 minute',
    bill_creation_state='ready',bill_code='early-' || k WHERE id=expiry_session;
  SET LOCAL ROLE service_role;
  FOREACH evidence IN ARRAY ARRAY['{}'::jsonb,
      '{"verified_tx":{"paidAt":"invalid"}}'::jsonb,
      jsonb_build_object('verified_tx',jsonb_build_object('paidAt',clock_timestamp()-interval '30 seconds')),
      jsonb_build_object('verified_tx',jsonb_build_object('paidAt',clock_timestamp()-interval '2 minutes'))]
  LOOP
    IF public.confirm_checkout_payment_atomic(expiry_session,'early-' || k,'late-' || k,700,evidence)
      IS DISTINCT FROM 'late_payment_reconciliation' THEN RAISE EXCEPTION 'UNVERIFIED_TIMING_SETTLED'; END IF;
  END LOOP;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id=expiry_listing AND quantity=1 AND reserved_quantity=1 AND food_event_closed_at IS NULL)
    THEN RAISE EXCEPTION 'REVIEW_CHANGED_RESERVED_STOCK'; END IF;
  PERFORM pg_temp.verify_release(expiry_session);
  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id=expiry_listing AND quantity=1 AND reserved_quantity=0 AND food_event_closed_at IS NULL)
    THEN RAISE EXCEPTION 'EARLY_RELEASE_DID_NOT_RESTORE_STOCK'; END IF;
  SET LOCAL ROLE service_role;
  IF public.confirm_checkout_payment_atomic(expiry_session,'early-' || k,'late-' || k,700,'{}')
    IS DISTINCT FROM 'late_payment_reconciliation' THEN RAISE EXCEPTION 'RELEASED_RESERVATION_SETTLED'; END IF;
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  INSERT INTO public.cart_items (id,user_id,listing_id,quantity) VALUES (expiry_cart,buyer,expiry_listing,1);
  SELECT t.id INTO STRICT expiry_session FROM public.create_cart_checkout_atomic('expiry-at-cutoff-' || k,NULL,ARRAY[expiry_cart]) t;
  RESET ROLE;
  PERFORM pg_sleep(greatest(0,extract(epoch FROM expiry_cutoff-clock_timestamp()))+0.1);
  PERFORM pg_temp.verify_release(expiry_session);
  IF NOT EXISTS (SELECT 1 FROM public.checkout_sessions WHERE id=expiry_session AND status='expired')
    OR NOT EXISTS (SELECT 1 FROM public.listings WHERE id=expiry_listing AND quantity=1 AND reserved_quantity=0
      AND food_event_closed_at IS NOT NULL) THEN RAISE EXCEPTION 'CUTOFF_RELEASE_REOPENED_EVENT'; END IF;
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.cart_items (user_id,listing_id,quantity) VALUES (buyer,expiry_listing,1);
    RAISE EXCEPTION 'EXPIRED_EVENT_ADDED_TO_CART';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FOOD_UNAVAILABLE' THEN RAISE; END IF; END;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id=food AND quantity=0 AND food_event_closed_at IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM public.listing_variants WHERE id=sold_variant AND quantity=0 AND reserved_quantity=0)
    OR NOT EXISTS (SELECT 1 FROM public.listing_variants WHERE id=remaining_variant AND quantity=27)
    OR NOT EXISTS (SELECT 1 FROM public.order_items WHERE variant_id=sold_variant
      AND variant_snapshot->>'Flavour'='Spicy' AND image_path=seller::text || '/food2.jpg')
    OR EXISTS (SELECT 1 FROM public.orders WHERE checkout_session_id=session_id AND (paid_at IS NULL OR pickup_pin IS NULL))
    THEN RAISE EXCEPTION 'CAPACITY_OR_COMPLETION_PIN_WRONG'; END IF;
  BEGIN
    UPDATE public.listings SET quantity=5 WHERE id=food;
    RAISE EXCEPTION 'EXHAUSTED_EVENT_REOPENED';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'FOOD_EVENT_PERMANENTLY_CLOSED' THEN RAISE; END IF; END;
  FOR item IN
    SELECT oi.id,oi.order_id,oi.listing_id FROM public.order_items oi JOIN public.orders o ON o.id=oi.order_id
    WHERE o.checkout_session_id=session_id AND oi.listing_id IN (food,packaged)
  LOOP
    dispute_id := gen_random_uuid();
    refund_id := gen_random_uuid();
    INSERT INTO public.order_disputes (id,order_id,opened_by,reason,dispute_code,previous_order_status)
    VALUES (dispute_id,item.order_id,buyer,'Synthetic refund inventory verification','DIS-' || dispute_id,'paid');
    INSERT INTO public.order_refunds (id,refund_code,dispute_id,order_id,refund_type,refund_amount_sen,
      commission_reversal_sen,seller_deduction_sen,status,idempotency_key,restock_status,restock_plan)
    VALUES (refund_id,'REF-' || refund_id,dispute_id,item.order_id,'partial_refund',300,6,294,'succeeded',
      'phase-10f-' || refund_id,'approved_pending_refund',
      jsonb_build_array(jsonb_build_object('order_item_id',item.id,'quantity',1)));
    restock_result := public.execute_approved_refund_restock_internal(refund_id,seller);
    IF restock_result IS DISTINCT FROM (CASE WHEN item.listing_id=food THEN 'inventory_exception' ELSE 'approved_restocked' END)
    THEN RAISE EXCEPTION 'WRONG_FOOD_REFUND_RESTOCK_RESULT'; END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.listings WHERE id=food AND quantity=0 AND food_event_closed_at IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM public.listings WHERE id=packaged AND quantity=10)
    THEN RAISE EXCEPTION 'WRONG_FOOD_REFUND_STOCK'; END IF;
  RAISE NOTICE 'PHASE_10F_HARDENING_VERIFY_PASSED';
END;
$verify_food$;

SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
