BEGIN;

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

COMMIT;
