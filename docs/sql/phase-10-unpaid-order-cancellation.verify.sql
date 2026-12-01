-- =============================================================================
-- BUY-U PHASE 10 — UNPAID ORDER CANCELLATION ROLLBACK-ONLY VERIFICATION
-- =============================================================================
-- Strictly wrapped in BEGIN ... ROLLBACK. Zero persistent mutations.
-- Embedded Migration File: docs/sql/phase-10-unpaid-order-cancellation.sql
-- Embedded Migration File SHA-256: 87920B7C3F8150D8CFE0AC74FBC33101745703A830B672588BAEA2F288C918F6
-- Embedded Migration Body SHA-256: 5EDBE9699CA7D448A3A5C1983385279B234FCBF5D15DA1FC2159107314879533
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. EXACT EMBEDDED MIGRATION BODY (docs/sql/phase-10-unpaid-order-cancellation.sql)
-- =============================================================================

DROP FUNCTION IF EXISTS public.cancel_unpaid_order_or_checkout_atomic(uuid, uuid);

CREATE OR REPLACE FUNCTION public.cancel_unpaid_order_or_checkout_atomic(
  p_buyer_id uuid,
  p_checkout_session_id uuid DEFAULT NULL,
  p_order_id uuid DEFAULT NULL,
  p_expected_bill_code text DEFAULT NULL
)
RETURNS TABLE (
  outcome text,
  checkout_session_id uuid,
  order_ids uuid[],
  cancelled_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text := NULLIF(auth.role(), '');
  v_now timestamptz;
  v_target_session_id uuid := p_checkout_session_id;
  v_source text;
  v_session public.checkout_sessions;
  v_single_order public.orders;
  v_offer public.offers;
  v_order_ids uuid[] := ARRAY[]::uuid[];
  v_item RECORD;
  v_listing public.listings;
  v_variant public.listing_variants;
  v_paid_statuses text[] := ARRAY['paid', 'ready_for_pickup', 'handed_over', 'completed'];
  v_has_paid_payment boolean := false;
  v_has_review_payment boolean := false;
  v_has_creating_bill boolean := false;
  v_has_ambiguous_bill boolean := false;
  v_expected_bill text := NULLIF(trim(COALESCE(p_expected_bill_code, '')), '');
  v_actual_bill text := NULL;
BEGIN
  IF v_role IS NOT NULL AND v_role <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN_SERVER_ONLY' USING ERRCODE = '42501';
  END IF;

  IF p_buyer_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    JOIN auth.users u ON u.id = p.id
    WHERE p.id = p_buyer_id
      AND lower(COALESCE(p.status, '')) = 'active'
      AND u.email_confirmed_at IS NOT NULL
      AND (u.banned_until IS NULL OR u.banned_until <= now())
      AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;

  IF p_checkout_session_id IS NULL AND p_order_id IS NULL THEN
    RAISE EXCEPTION 'MISSING_CANCEL_TARGET';
  END IF;

  -- Non-locking target peek so lock acquisition follows global order:
  --   offers -> checkout_sessions -> orders -> payments -> listings -> listing_variants
  IF v_target_session_id IS NULL AND p_order_id IS NOT NULL THEN
    SELECT o.checkout_session_id, o.source
    INTO v_target_session_id, v_source
    FROM public.orders o
    WHERE o.id = p_order_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ORDER_NOT_FOUND';
    END IF;
  ELSIF v_target_session_id IS NOT NULL THEN
    SELECT cs.source
    INTO v_source
    FROM public.checkout_sessions cs
    WHERE cs.id = v_target_session_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'CHECKOUT_NOT_FOUND';
    END IF;
  END IF;

  -- Lock linked offer FIRST when source = 'offer' (deadlock-free with offer/payment RPCs)
  IF v_source = 'offer' THEN
    IF v_target_session_id IS NOT NULL THEN
      SELECT o.* INTO v_offer
      FROM public.offers o
      JOIN public.orders ord ON ord.id = o.order_id
      WHERE ord.checkout_session_id = v_target_session_id
      FOR UPDATE OF o;
    ELSE
      SELECT o.* INTO v_offer
      FROM public.offers o
      WHERE o.order_id = p_order_id
      FOR UPDATE OF o;
    END IF;

    IF v_offer.id IS NOT NULL AND v_offer.buyer_id IS DISTINCT FROM p_buyer_id THEN
      RAISE EXCEPTION 'FORBIDDEN_BUYER_ONLY' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Lock shared checkout_sessions (when unified) and all child orders in deterministic ID order
  IF v_target_session_id IS NOT NULL THEN
    SELECT cs.* INTO v_session
    FROM public.checkout_sessions cs
    WHERE cs.id = v_target_session_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'CHECKOUT_NOT_FOUND';
    END IF;

    IF v_session.buyer_id <> p_buyer_id THEN
      RAISE EXCEPTION 'FORBIDDEN_BUYER_ONLY' USING ERRCODE = '42501';
    END IF;

    IF p_order_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.orders ord
      WHERE ord.id = p_order_id AND ord.checkout_session_id = v_session.id
    ) THEN
      RAISE EXCEPTION 'CHECKOUT_ORDER_MISMATCH';
    END IF;

    SELECT COALESCE(array_agg(ord.id ORDER BY ord.id), ARRAY[]::uuid[])
    INTO v_order_ids
    FROM (
      SELECT o_lock.id
      FROM public.orders o_lock
      WHERE o_lock.checkout_session_id = v_session.id
      ORDER BY o_lock.id
      FOR UPDATE
    ) ord;

    IF EXISTS (
      SELECT 1 FROM public.orders ord
      WHERE ord.id = ANY(v_order_ids) AND ord.buyer_id <> p_buyer_id
    ) THEN
      RAISE EXCEPTION 'FORBIDDEN_BUYER_ONLY' USING ERRCODE = '42501';
    END IF;

    v_now := clock_timestamp();

    IF v_session.payment_status = 'late_payment_review' THEN
      RAISE EXCEPTION 'PAYMENT_UNDER_REVIEW';
    END IF;

    IF v_session.paid_at IS NOT NULL
       OR v_session.status = 'paid'
       OR v_session.payment_status = 'paid' THEN
      RAISE EXCEPTION 'ORDER_ALREADY_PAID';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.orders ord
      WHERE ord.id = ANY(v_order_ids)
        AND (ord.paid_at IS NOT NULL OR ord.status = ANY(v_paid_statuses))
    ) THEN
      RAISE EXCEPTION 'ORDER_ALREADY_PAID';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.orders ord
      WHERE ord.id = ANY(v_order_ids)
        AND ord.status IN ('disputed', 'refunded')
    ) OR EXISTS (
      SELECT 1 FROM public.order_disputes d WHERE d.order_id = ANY(v_order_ids)
    ) OR EXISTS (
      SELECT 1 FROM public.order_refunds r WHERE r.order_id = ANY(v_order_ids)
    ) THEN
      RAISE EXCEPTION 'ORDER_NOT_CANCELLABLE';
    END IF;

    IF v_session.status IN ('cancelled', 'canceled') THEN
      RETURN QUERY SELECT 'already_cancelled'::text, v_session.id, v_order_ids, 0;
      RETURN;
    END IF;

    IF v_session.status = 'expired' OR v_now >= v_session.payment_deadline THEN
      RETURN QUERY SELECT 'already_expired'::text, v_session.id, v_order_ids, 0;
      RETURN;
    END IF;

    IF v_session.status <> 'pending_payment'
       OR EXISTS (
         SELECT 1 FROM public.orders ord
         WHERE ord.id = ANY(v_order_ids) AND ord.status <> 'pending_payment'
       ) THEN
      RAISE EXCEPTION 'ORDER_NOT_CANCELLABLE';
    END IF;

    -- Recheck bill state & bill code AFTER FOR UPDATE lock (no creating/ambiguous/raced bills)
    IF v_session.bill_creation_state = 'creating' THEN
      RAISE EXCEPTION 'BILL_CREATION_IN_PROGRESS';
    END IF;

    IF v_session.bill_creation_state = 'ambiguous'
       OR COALESCE(v_session.bill_creation_state, 'not_started') NOT IN ('not_started', 'failed', 'ready') THEN
      RAISE EXCEPTION 'BILL_STATE_AMBIGUOUS';
    END IF;

    v_actual_bill := CASE
      WHEN v_session.bill_creation_state = 'ready'
           AND v_session.bill_code IS NOT NULL
           AND left(v_session.bill_code, 9) <> 'creating:'
        THEN NULLIF(trim(v_session.bill_code), '')
      ELSE NULL
    END;

    IF v_actual_bill IS DISTINCT FROM v_expected_bill THEN
      RAISE EXCEPTION 'BILL_STATE_CHANGED';
    END IF;
  ELSE
    -- Legacy standalone single order path (no checkout_session_id)
    SELECT ord.* INTO v_single_order
    FROM public.orders ord
    WHERE ord.id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ORDER_NOT_FOUND';
    END IF;

    IF v_single_order.buyer_id <> p_buyer_id THEN
      RAISE EXCEPTION 'FORBIDDEN_BUYER_ONLY' USING ERRCODE = '42501';
    END IF;

    v_order_ids := ARRAY[v_single_order.id];
    v_now := clock_timestamp();

    -- Lock payments rows in deterministic ID order BEFORE evaluating state
    PERFORM 1
    FROM public.payments p
    WHERE p.order_id = v_single_order.id
    ORDER BY p.id
    FOR UPDATE;

    SELECT
      COALESCE(bool_or(p.status = 'paid' OR p.verified_at IS NOT NULL), false),
      COALESCE(bool_or(p.status = 'late_payment_review'), false),
      COALESCE(bool_or(p.bill_creation_state = 'creating'), false),
      COALESCE(bool_or(
        p.bill_creation_state = 'ambiguous'
        OR (p.bill_creation_state IS NOT NULL AND p.bill_creation_state NOT IN ('not_started', 'failed', 'ready', 'creating'))
      ), false)
    INTO v_has_paid_payment, v_has_review_payment, v_has_creating_bill, v_has_ambiguous_bill
    FROM public.payments p
    WHERE p.order_id = v_single_order.id;

    IF v_has_review_payment THEN
      RAISE EXCEPTION 'PAYMENT_UNDER_REVIEW';
    END IF;

    IF v_single_order.paid_at IS NOT NULL
       OR v_single_order.status = ANY(v_paid_statuses)
       OR v_has_paid_payment THEN
      RAISE EXCEPTION 'ORDER_ALREADY_PAID';
    END IF;

    IF v_single_order.status IN ('disputed', 'refunded')
       OR EXISTS (SELECT 1 FROM public.order_disputes d WHERE d.order_id = v_single_order.id)
       OR EXISTS (SELECT 1 FROM public.order_refunds r WHERE r.order_id = v_single_order.id) THEN
      RAISE EXCEPTION 'ORDER_NOT_CANCELLABLE';
    END IF;

    IF v_single_order.status IN ('cancelled', 'canceled') THEN
      RETURN QUERY SELECT 'already_cancelled'::text, NULL::uuid, v_order_ids, 0;
      RETURN;
    END IF;

    IF v_single_order.status = 'expired'
       OR (v_single_order.payment_deadline IS NOT NULL AND v_now >= v_single_order.payment_deadline) THEN
      RETURN QUERY SELECT 'already_expired'::text, NULL::uuid, v_order_ids, 0;
      RETURN;
    END IF;

    IF v_single_order.status <> 'pending_payment' THEN
      RAISE EXCEPTION 'ORDER_NOT_CANCELLABLE';
    END IF;

    IF v_has_creating_bill THEN
      RAISE EXCEPTION 'BILL_CREATION_IN_PROGRESS';
    END IF;

    IF v_has_ambiguous_bill THEN
      RAISE EXCEPTION 'BILL_STATE_AMBIGUOUS';
    END IF;

    SELECT NULLIF(trim(p.bill_code), '')
    INTO v_actual_bill
    FROM public.payments p
    WHERE p.order_id = v_single_order.id
      AND COALESCE(p.bill_creation_state, 'ready') = 'ready'
      AND p.bill_code IS NOT NULL
      AND left(p.bill_code, 9) <> 'creating:'
    ORDER BY p.created_at DESC NULLS LAST, p.id DESC
    LIMIT 1;

    IF v_actual_bill IS DISTINCT FROM v_expected_bill THEN
      RAISE EXCEPTION 'BILL_STATE_CHANGED';
    END IF;
  END IF;

  -- Lock & release reserved stock strictly ONCE for physical products (services have zero stock reservation)
  IF v_source = 'offer' THEN
    IF v_offer.id IS NOT NULL
       AND v_offer.status = 'accepted'
       AND v_offer.reservation_released_at IS NULL THEN
      SELECT * INTO v_listing
      FROM public.listings
      WHERE id = v_offer.listing_id
      FOR UPDATE;

      IF NOT FOUND OR v_listing.reserved_quantity < 1 THEN
        RAISE EXCEPTION 'RESERVATION_INTEGRITY_ERROR';
      END IF;

      IF v_offer.variant_id IS NOT NULL THEN
        SELECT * INTO v_variant
        FROM public.listing_variants
        WHERE id = v_offer.variant_id
          AND listing_id = v_offer.listing_id
        FOR UPDATE;

        IF NOT FOUND OR v_variant.reserved_quantity < 1 THEN
          RAISE EXCEPTION 'RESERVATION_INTEGRITY_ERROR';
        END IF;

        UPDATE public.listing_variants
        SET reserved_quantity = reserved_quantity - 1
        WHERE id = v_variant.id;
      END IF;

      UPDATE public.listings
      SET reserved_quantity = reserved_quantity - 1,
          updated_at = v_now
      WHERE id = v_offer.listing_id;

      UPDATE public.offers
      SET status = 'cancelled',
          reservation_released_at = v_now
      WHERE id = v_offer.id
        AND reservation_released_at IS NULL;
    END IF;
  ELSE
    -- Cart / standard checkout: aggregate physical items in consistent ID order (deadlock-free)
    PERFORM 1
    FROM public.listings l
    WHERE l.id IN (
      SELECT DISTINCT oi.listing_id
      FROM public.order_items oi
      WHERE oi.order_id = ANY(v_order_ids)
        AND COALESCE(oi.is_service, false) IS NOT TRUE
        AND oi.listing_id IS NOT NULL
    )
    ORDER BY l.id
    FOR UPDATE;

    PERFORM 1
    FROM public.listing_variants lv
    WHERE lv.id IN (
      SELECT DISTINCT oi.variant_id
      FROM public.order_items oi
      WHERE oi.order_id = ANY(v_order_ids)
        AND COALESCE(oi.is_service, false) IS NOT TRUE
        AND oi.variant_id IS NOT NULL
    )
    ORDER BY lv.id
    FOR UPDATE;

    FOR v_item IN
      SELECT
        oi.listing_id,
        oi.variant_id,
        SUM(oi.quantity)::integer AS total_qty
      FROM public.order_items oi
      WHERE oi.order_id = ANY(v_order_ids)
        AND COALESCE(oi.is_service, false) IS NOT TRUE
        AND oi.listing_id IS NOT NULL
      GROUP BY oi.listing_id, oi.variant_id
      ORDER BY oi.listing_id, oi.variant_id NULLS FIRST
    LOOP
      SELECT * INTO v_listing
      FROM public.listings
      WHERE id = v_item.listing_id;

      IF NOT FOUND OR v_listing.reserved_quantity < v_item.total_qty THEN
        RAISE EXCEPTION 'INSUFFICIENT_LISTING_RESERVATION';
      END IF;

      IF v_item.variant_id IS NOT NULL THEN
        SELECT * INTO v_variant
        FROM public.listing_variants
        WHERE id = v_item.variant_id
          AND listing_id = v_item.listing_id;

        IF NOT FOUND OR v_variant.reserved_quantity < v_item.total_qty THEN
          RAISE EXCEPTION 'INSUFFICIENT_VARIANT_RESERVATION';
        END IF;

        UPDATE public.listing_variants
        SET reserved_quantity = reserved_quantity - v_item.total_qty
        WHERE id = v_item.variant_id;
      END IF;

      UPDATE public.listings
      SET reserved_quantity = reserved_quantity - v_item.total_qty,
          updated_at = v_now
      WHERE id = v_item.listing_id;
    END LOOP;
  END IF;

  -- Mark all child orders & parent checkout_session (or legacy payment) cancelled
  UPDATE public.orders
  SET status = 'cancelled',
      updated_at = v_now
  WHERE id = ANY(v_order_ids)
    AND status = 'pending_payment'
    AND paid_at IS NULL;

  IF v_target_session_id IS NOT NULL THEN
    UPDATE public.checkout_sessions
    SET status = 'cancelled',
        payment_status = CASE
          WHEN payment_status IN ('paid', 'late_payment_review') THEN payment_status
          ELSE 'expired'
        END,
        updated_at = v_now
    WHERE id = v_target_session_id
      AND status = 'pending_payment'
      AND paid_at IS NULL;
  ELSE
    UPDATE public.payments
    SET status = 'expired',
        updated_at = v_now
    WHERE order_id = ANY(v_order_ids)
      AND status IN ('pending', 'failed');
  END IF;

  RETURN QUERY SELECT
    'cancelled'::text,
    v_target_session_id,
    v_order_ids,
    COALESCE(array_length(v_order_ids, 1), 0);
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_unpaid_order_or_checkout_atomic(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_unpaid_order_or_checkout_atomic(uuid, uuid, uuid, text) TO service_role;

-- =============================================================================
-- 2. ROLLBACK VERIFICATION TESTS
-- =============================================================================
DO $verify$
DECLARE
  k text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  v_buyer uuid := gen_random_uuid();
  v_seller_a uuid := gen_random_uuid();
  v_seller_b uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_suspended uuid := gen_random_uuid();
  v_prod_cat text;
  v_svc_cat text;
  v_area text;
  v_preloved uuid := gen_random_uuid();
  v_business uuid := gen_random_uuid();
  v_var uuid := gen_random_uuid();
  v_packaged uuid := gen_random_uuid();
  v_preorder uuid := gen_random_uuid();
  v_preorder_var uuid := gen_random_uuid();
  v_service uuid := gen_random_uuid();
  v_paid_listing uuid := gen_random_uuid();
  v_legacy_listing uuid := gen_random_uuid();
  v_legacy_var uuid := gen_random_uuid();
  v_legacy_order uuid := gen_random_uuid();
  v_cart_ids uuid[];
  v_chk record;
  v_chk_paid record;
  v_cancel record;
  v_child_orders uuid[];
  v_conv uuid;
  v_offer public.offers;
  v_offer_chk record;
  v_cutoff timestamptz := clock_timestamp() + interval '5 minutes';
  v_pickup timestamptz := date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur') AT TIME ZONE 'Asia/Kuala_Lumpur' + interval '1 day 12 hours';
  v_rejected boolean;
  v_late text;
  v_slot text;
BEGIN
  -- 2A. Security privilege checks: ONLY service_role can call cancellation RPC; legacy overload removed
  IF to_regprocedure('public.cancel_unpaid_order_or_checkout_atomic(uuid,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'Legacy 2-arg authenticated overload must be dropped';
  END IF;
  IF has_function_privilege('anon', 'public.cancel_unpaid_order_or_checkout_atomic(uuid,uuid,uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.cancel_unpaid_order_or_checkout_atomic(uuid,uuid,uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.cancel_unpaid_order_or_checkout_atomic(uuid,uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected execute privileges on cancel_unpaid_order_or_checkout_atomic';
  END IF;

  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  SELECT uid, n || k || '@iluv.ums.edu.my', 'x', now(), '{}', '{}', 'authenticated', 'authenticated', now(), now()
  FROM (VALUES (v_buyer,'cnl_b_'),(v_seller_a,'cnl_sa_'),(v_seller_b,'cnl_sb_'),(v_other,'cnl_o_'),(v_suspended,'cnl_s_')) AS u(uid,n);

  INSERT INTO public.profiles (id, email, full_name, display_name, university_role, status)
  SELECT uid, n || k || '@iluv.ums.edu.my', n, n, 'student',
         CASE WHEN uid = v_suspended THEN 'suspended' ELSE 'active' END
  FROM (VALUES (v_buyer,'cnl_b_'),(v_seller_a,'cnl_sa_'),(v_seller_b,'cnl_sb_'),(v_other,'cnl_o_'),(v_suspended,'cnl_s_')) AS u(uid,n)
  ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, university_role = 'student';

  SELECT id INTO STRICT v_prod_cat FROM public.categories WHERE active AND kind = 'product' ORDER BY id LIMIT 1;
  SELECT id INTO STRICT v_svc_cat FROM public.categories WHERE active AND kind = 'service' ORDER BY id LIMIT 1;
  SELECT id INTO STRICT v_area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;

  -- All 5 listing types across two sellers for shared mixed checkout (+ pre-order variants for deferred constraints)
  INSERT INTO public.listings (
    id, seller_id, kind, is_food, title, description, category_id, condition, price_sen, quantity,
    reserved_quantity, collection_area_id, has_variants, option_groups, variation_photo_group,
    allow_offers, availability_mode, packaged_food_acknowledged, preorder_close_at,
    pickup_window_start, pickup_window_end, accepting_requests, service_mode,
    image_paths, rules_acknowledged, status, published_at
  ) VALUES
    (v_preloved, v_seller_a, 'pre_loved', false, 'Cancel Pre-Loved', 'Pre-loved fixture for cancellation.',
     v_prod_cat, 'Like New', 1500, 3, 0, v_area, false, ARRAY[]::text[], NULL,
     true, 'ready', false, NULL, NULL, NULL, true, NULL,
     ARRAY[v_seller_a::text || '/p.jpg'], true, 'published', now()),
    (v_business, v_seller_a, 'business', false, 'Cancel Business Var', 'Business variant fixture.',
     v_prod_cat, 'New/Unused', 2000, 4, 0, v_area, true, ARRAY['Size'], 'Size',
     true, 'ready', false, NULL, NULL, NULL, true, NULL,
     ARRAY[v_seller_a::text || '/b.jpg'], true, 'published', now()),
    (v_packaged, v_seller_b, 'business', true, 'Cancel Packaged Food', 'Packaged food fixture.',
     v_prod_cat, NULL, 500, 5, 0, v_area, false, ARRAY[]::text[], NULL,
     false, 'ready', true, NULL, NULL, NULL, true, NULL,
     ARRAY[v_seller_b::text || '/pk.jpg'], true, 'published', now()),
    (v_preorder, v_seller_b, 'business', true, 'Cancel Pre-order Food', 'Pre-order food with variants fixture.',
     v_prod_cat, NULL, 700, 6, 0, v_area, true, ARRAY['Portion'], 'Portion',
     false, 'pre_order', false, v_cutoff, v_pickup, v_pickup + interval '1 hour', true, NULL,
     ARRAY[v_seller_b::text || '/po.jpg'], true, 'published', now()),
    (v_service, v_seller_b, 'service', false, 'Cancel Service', 'Student service fixture.',
     v_svc_cat, NULL, 1200, 1, 0, NULL, false, ARRAY[]::text[], NULL,
     false, 'ready', false, NULL, NULL, NULL, true, 'remote',
     ARRAY[]::text[], true, 'published', now()),
    (v_paid_listing, v_seller_a, 'pre_loved', false, 'Already Paid Item', 'Synthetic paid order listing for cancellation protection testing.',
     v_prod_cat, 'Like New', 1000, 3, 0, v_area, false, ARRAY[]::text[], NULL,
     false, 'ready', false, NULL, NULL, NULL, true, NULL,
     ARRAY[v_seller_a::text || '/paid.jpg'], true, 'published', now()),
    (v_legacy_listing, v_seller_a, 'business', false, 'Legacy Order Item', 'Legacy unpaid cancellation fixture.',
     v_prod_cat, 'New/Unused', 1800, 4, 2, v_area, true, ARRAY['Color'], 'Color',
     false, 'ready', false, NULL, NULL, NULL, true, NULL,
     ARRAY[v_seller_a::text || '/leg.jpg'], true, 'published', now());

  INSERT INTO public.listing_variants (id, listing_id, option_values, price_sen, quantity, reserved_quantity, active, image_path)
  VALUES
    (v_var, v_business, '{"Size":"M"}', 2000, 4, 0, true, v_seller_a::text || '/b.jpg'),
    (v_preorder_var, v_preorder, '{"Portion":"Regular"}', 700, 6, 0, true, v_seller_b::text || '/po.jpg'),
    (v_legacy_var, v_legacy_listing, '{"Color":"Purple"}', 1800, 4, 2, true, v_seller_a::text || '/leg.jpg');

  -- 2B. Buyer adds all 5 types to cart and creates unified shared checkout -> 4 child orders
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  WITH ci AS (
    INSERT INTO public.cart_items (user_id, listing_id, variant_id, quantity)
    VALUES
      (v_buyer, v_preloved, NULL, 1),
      (v_buyer, v_business, v_var, 2),
      (v_buyer, v_packaged, NULL, 1),
      (v_buyer, v_preorder, v_preorder_var, 2),
      (v_buyer, v_service, NULL, 1)
    RETURNING id
  )
  SELECT array_agg(id) INTO v_cart_ids FROM ci;

  SELECT * INTO STRICT v_chk FROM public.create_cart_checkout_atomic('cnl_shared_' || k, NULL, v_cart_ids);
  RESET ROLE;

  -- Seller A: product (Pre-Loved + Business) -> 1
  -- Seller B: product (Packaged Food) -> 1, pre_order food (area/pickup) -> 1, service -> 1
  -- Total = 4 child orders under existing seller/fulfilment grouping
  SELECT array_agg(id ORDER BY id) INTO v_child_orders FROM public.orders WHERE checkout_session_id = v_chk.id;
  IF array_length(v_child_orders, 1) <> 4 THEN
    RAISE EXCEPTION 'Expected 4 child orders across 2 sellers and fulfilment groups in shared checkout, got %', array_length(v_child_orders, 1);
  END IF;

  -- Direct authenticated role call must fail (privilege revoked + inside-RPC defense-in-depth)
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, v_chk.id, NULL, NULL);
  EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Authenticated client bypassed ToyyibPay server check'; END IF;
  RESET ROLE;

  -- Even as service_role, stale authenticated JWT claim is blocked
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE service_role;
  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, v_chk.id, NULL, NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'FORBIDDEN_SERVER_ONLY' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Stale authenticated JWT claim was not rejected'; END IF;
  RESET ROLE;

  -- Switch to trusted server context (service_role)
  PERFORM set_config('request.jwt.claim.sub', NULL, true);
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

  -- Suspended or non-owner buyer rejected
  SET LOCAL ROLE service_role;
  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_suspended, v_chk.id, NULL, NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'UNAUTHORIZED' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Suspended buyer allowed to cancel checkout'; END IF;

  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_other, v_chk.id, NULL, NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'FORBIDDEN_BUYER_ONLY' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Non-owner buyer cancelled checkout'; END IF;
  RESET ROLE;

  -- Close pre-order event permanently BEFORE cancel; cancel must preserve closure & deadlines
  PERFORM set_config('request.jwt.claim.sub', v_seller_b::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_seller_b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.close_food_preorder(v_preorder);
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', NULL, true);
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

  -- 2C. Payment / bill-creation races on shared checkout
  -- Stale creating bill MUST block cancellation
  UPDATE public.checkout_sessions
  SET bill_creation_state = 'creating', bill_code = 'creating:' || k, bill_creation_started_at = clock_timestamp() - interval '2 minutes'
  WHERE id = v_chk.id;
  SET LOCAL ROLE service_role;
  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, v_chk.id, NULL, NULL);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'BILL_CREATION_IN_PROGRESS' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Stale creating bill was cancelled'; END IF;
  RESET ROLE;

  -- Ambiguous bill MUST block cancellation
  UPDATE public.checkout_sessions
  SET bill_creation_state = 'ambiguous', bill_code = 'creating:' || k
  WHERE id = v_chk.id;
  SET LOCAL ROLE service_role;
  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, v_chk.id, NULL, NULL);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'BILL_STATE_AMBIGUOUS' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Ambiguous bill was cancelled'; END IF;
  RESET ROLE;

  -- Bill appeared/changed between server verification (NULL) and cancellation lock ('ready') -> rejected
  UPDATE public.checkout_sessions
  SET bill_creation_state = 'ready', bill_code = 'BILL_CHK_' || k, bill_url = 'https://dev.toyyibpay.com/BILL_CHK_' || k
  WHERE id = v_chk.id;
  SET LOCAL ROLE service_role;
  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, v_chk.id, NULL, NULL);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'BILL_STATE_CHANGED' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Changed bill bypassed expected bill guard'; END IF;

  -- Buyer cancels entire shared checkout via ONE child order_id with verified bill_code -> cancels all 4
  SELECT * INTO STRICT v_cancel
  FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, NULL, v_child_orders[1], 'BILL_CHK_' || k);
  IF v_cancel.outcome <> 'cancelled' OR v_cancel.cancelled_count <> 4 OR v_cancel.checkout_session_id <> v_chk.id THEN
    RAISE EXCEPTION 'Shared checkout cancel outcome unexpected: outcome=%, count=%', v_cancel.outcome, v_cancel.cancelled_count;
  END IF;

  -- Idempotent repeat call must not double-release stock
  SELECT * INTO STRICT v_cancel FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, v_chk.id, NULL, 'BILL_CHK_' || k);
  IF v_cancel.outcome <> 'already_cancelled' OR v_cancel.cancelled_count <> 0 THEN
    RAISE EXCEPTION 'Repeat cancel was not idempotent';
  END IF;
  RESET ROLE;

  -- Verify all physical reservations = 0 (including pre-order variants), food deadline + permanent closure intact
  IF EXISTS (SELECT 1 FROM public.listings WHERE id IN (v_preloved, v_business, v_packaged, v_preorder, v_service) AND reserved_quantity <> 0)
     OR EXISTS (SELECT 1 FROM public.listing_variants WHERE id IN (v_var, v_preorder_var) AND reserved_quantity <> 0)
     OR (SELECT food_event_closed_at FROM public.listings WHERE id = v_preorder) IS NULL
     OR (SELECT preorder_close_at FROM public.listings WHERE id = v_preorder) IS DISTINCT FROM v_cutoff
     OR EXISTS (SELECT 1 FROM public.orders WHERE checkout_session_id = v_chk.id AND status <> 'cancelled')
     OR (SELECT status FROM public.checkout_sessions WHERE id = v_chk.id) <> 'cancelled' THEN
    RAISE EXCEPTION 'Shared cancellation left stale reservations, reopened closed food event, or partial cancelled state';
  END IF;

  -- Expiry sweeper & bill-slot claim must be no-op / rejected
  PERFORM public.release_expired_cart_orders();
  SELECT action INTO STRICT v_slot FROM public.claim_checkout_bill_slot(v_chk.id);
  IF v_slot <> 'checkout_expired' THEN
    RAISE EXCEPTION 'Cancelled checkout still permitted bill slot claim: %', v_slot;
  END IF;

  -- Late verified payment callback after cancel routes to reconciliation without touching stock
  SET LOCAL ROLE service_role;
  v_late := public.confirm_checkout_payment_atomic(v_chk.id, 'BILL_CHK_' || k, 'TX_LATE_' || k, v_chk.total_paid_sen, '{"verify":"late_after_cancel"}'::jsonb);
  RESET ROLE;
  IF v_late <> 'late_payment_reconciliation'
     OR (SELECT payment_status FROM public.checkout_sessions WHERE id = v_chk.id) <> 'late_payment_review'
     OR (SELECT quantity FROM public.listings WHERE id = v_preloved) <> 3 THEN
    RAISE EXCEPTION 'Late payment after cancel did not route to reconciliation cleanly';
  END IF;

  -- 2D. Legacy standalone order (`checkout_session_id IS NULL`) tests
  INSERT INTO public.orders (
    id, order_code, buyer_id, seller_id, source, checkout_session_id,
    subtotal_sen, fpx_fee_sen, total_paid_sen, commission_sen, seller_net_sen,
    status, collection_area_name, payment_deadline
  ) VALUES (
    v_legacy_order, 'BU-LEG-' || k, v_buyer, v_seller_a, 'cart', NULL,
    3600, 100, 3700, 72, 3528, 'pending_payment', 'UMSKAL Campus', clock_timestamp() + interval '15 minutes'
  );
  INSERT INTO public.order_items (
    order_id, listing_id, variant_id, title_snapshot, variant_snapshot, unit_sen, quantity, image_path, is_service
  ) VALUES (
    v_legacy_order, v_legacy_listing, v_legacy_var, 'Legacy Order Item', '{"Color":"Purple"}'::jsonb,
    1800, 2, v_seller_a::text || '/leg.jpg', false
  );
  INSERT INTO public.payments (
    order_id, provider, bill_code, bill_url, amount_sen, status, bill_creation_state, bill_creation_started_at
  ) VALUES (
    v_legacy_order, 'toyyibpay', 'creating:leg_' || k, NULL, 3700, 'pending', 'creating', clock_timestamp() - interval '2 minutes'
  );

  SET LOCAL ROLE service_role;
  -- Non-owner rejected on legacy order
  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_other, NULL, v_legacy_order, NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'FORBIDDEN_BUYER_ONLY' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Non-owner buyer cancelled legacy order'; END IF;

  -- Legacy creating bill rejected
  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, NULL, v_legacy_order, NULL);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'BILL_CREATION_IN_PROGRESS' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Legacy creating bill was cancelled'; END IF;
  RESET ROLE;

  -- Legacy ambiguous bill rejected
  UPDATE public.payments SET bill_creation_state = 'ambiguous' WHERE order_id = v_legacy_order;
  SET LOCAL ROLE service_role;
  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, NULL, v_legacy_order, NULL);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'BILL_STATE_AMBIGUOUS' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Legacy ambiguous bill was cancelled'; END IF;
  RESET ROLE;

  -- Legacy bill-state change race rejected
  UPDATE public.payments
  SET bill_creation_state = 'ready', bill_code = 'BILL_LEG_' || k, bill_url = 'https://dev.toyyibpay.com/BILL_LEG_' || k
  WHERE order_id = v_legacy_order;
  SET LOCAL ROLE service_role;
  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, NULL, v_legacy_order, NULL);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'BILL_STATE_CHANGED' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Legacy bill-state change was not caught'; END IF;

  -- Valid legacy cancellation releases reservation once & marks payment expired
  SELECT * INTO STRICT v_cancel FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, NULL, v_legacy_order, 'BILL_LEG_' || k);
  IF v_cancel.outcome <> 'cancelled' OR v_cancel.checkout_session_id IS NOT NULL OR v_cancel.cancelled_count <> 1 THEN
    RAISE EXCEPTION 'Legacy cancel outcome unexpected: %', v_cancel.outcome;
  END IF;
  IF (SELECT reserved_quantity FROM public.listings WHERE id = v_legacy_listing) <> 0
     OR (SELECT reserved_quantity FROM public.listing_variants WHERE id = v_legacy_var) <> 0
     OR (SELECT status FROM public.payments WHERE order_id = v_legacy_order) <> 'expired' THEN
    RAISE EXCEPTION 'Legacy cancel left stale reservation or active payment';
  END IF;

  -- Legacy late callback routes to late_payment_review without touching stock
  v_late := public.confirm_order_payment_atomic(v_legacy_order, 'BILL_LEG_' || k, 'TX_LEG_' || k, 3700, '{"verify":"legacy_late"}'::jsonb);
  IF v_late <> 'late_payment_reconciliation'
     OR (SELECT status FROM public.payments WHERE order_id = v_legacy_order) <> 'late_payment_review'
     OR (SELECT quantity FROM public.listings WHERE id = v_legacy_listing) <> 4 THEN
    RAISE EXCEPTION 'Legacy late payment reconciliation failed: %', v_late;
  END IF;
  RESET ROLE;

  -- 2E. Paid checkout cannot be cancelled
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  WITH ci AS (INSERT INTO public.cart_items (user_id, listing_id, quantity) VALUES (v_buyer, v_paid_listing, 1) RETURNING id)
  SELECT array_agg(id) INTO v_cart_ids FROM ci;
  SELECT * INTO STRICT v_chk_paid FROM public.create_cart_checkout_atomic('cnl_paid_' || k, NULL, v_cart_ids);
  RESET ROLE;

  UPDATE public.checkout_sessions
  SET bill_creation_state = 'ready', bill_code = 'BILL_PAID_' || k, bill_url = 'https://dev.toyyibpay.com/BILL_PAID_' || k
  WHERE id = v_chk_paid.id;
  PERFORM set_config('request.jwt.claim.sub', NULL, true);
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  SET LOCAL ROLE service_role;
  PERFORM public.confirm_checkout_payment_atomic(v_chk_paid.id, 'BILL_PAID_' || k, 'TX_PAID_' || k, v_chk_paid.total_paid_sen, '{"verify":"paid"}'::jsonb);

  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, v_chk_paid.id, NULL, 'BILL_PAID_' || k);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'ORDER_ALREADY_PAID' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Paid checkout was cancelled'; END IF;
  RESET ROLE;

  -- 2F. Accepted offer checkout cancellation & unauthorized guard
  INSERT INTO public.conversations (member_a, member_b)
  VALUES (LEAST(v_buyer, v_seller_a), GREATEST(v_buyer, v_seller_a))
  RETURNING id INTO v_conv;

  INSERT INTO public.offers (conversation_id, listing_id, variant_id, buyer_id, seller_id, offer_price_sen)
  VALUES (v_conv, v_business, v_var, v_buyer, v_seller_a, 1800)
  RETURNING * INTO v_offer;

  PERFORM set_config('request.jwt.claim.sub', v_seller_a::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_seller_a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO STRICT v_offer FROM public.accept_offer_atomic(v_offer.id);
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO STRICT v_offer_chk FROM public.create_offer_checkout_atomic(v_offer.id, 'cnl_off_' || k);
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', NULL, true);
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  SET LOCAL ROLE service_role;

  v_rejected := false;
  BEGIN
    PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(v_other, v_offer_chk.id, NULL, NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'FORBIDDEN_BUYER_ONLY' THEN RAISE; END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Non-owner buyer cancelled accepted offer checkout'; END IF;

  SELECT * INTO STRICT v_cancel FROM public.cancel_unpaid_order_or_checkout_atomic(v_buyer, v_offer_chk.id, NULL, NULL);
  RESET ROLE;

  PERFORM public.release_expired_offer_reservations();
  IF v_cancel.outcome <> 'cancelled'
     OR (SELECT status FROM public.offers WHERE id = v_offer.id) <> 'cancelled'
     OR (SELECT reservation_released_at FROM public.offers WHERE id = v_offer.id) IS NULL
     OR (SELECT reserved_quantity FROM public.listing_variants WHERE id = v_var) <> 0
     OR (SELECT reserved_quantity FROM public.listings WHERE id = v_business) <> 0 THEN
    RAISE EXCEPTION 'Offer checkout cancellation broke release/offer invariants';
  END IF;

  RAISE NOTICE 'Phase 10 Unpaid Order Cancellation verification passed cleanly. Rolling back.';
END;
$verify$;

SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
