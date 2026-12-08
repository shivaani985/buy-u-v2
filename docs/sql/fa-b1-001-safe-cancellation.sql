-- FA-B1-001. Review and approve before using on Buy-U Website.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.cancel_unpaid_order_or_checkout_atomic(uuid,uuid,uuid,text)'::regprocedure)) IS DISTINCT FROM 'f939c4e35e7db208ef659b8070eafa10' THEN
    RAISE EXCEPTION 'Batch 2 procedure differs from reviewed baseline: cancel_unpaid_order_or_checkout_atomic(uuid,uuid,uuid,text)';
  END IF;
  IF md5(pg_get_functiondef('public.release_expired_cart_orders()'::regprocedure)) IS DISTINCT FROM '12ba0821c25bf2f6811deedd180c1d33' THEN
    RAISE EXCEPTION 'Batch 2 procedure differs from reviewed baseline: release_expired_cart_orders()';
  END IF;
  IF md5(pg_get_functiondef('public.release_expired_offer_reservations()'::regprocedure)) IS DISTINCT FROM 'bf6830fde5f8c4a5b8300c710163ef2a' THEN
    RAISE EXCEPTION 'Batch 2 procedure differs from reviewed baseline: release_expired_offer_reservations()';
  END IF;
  IF md5(pg_get_functiondef('public.release_reserved_coupon_after_nonpayment_atomic(uuid,text,text,timestamp with time zone,jsonb)'::regprocedure)) IS DISTINCT FROM '2eab1f7b430f39a0a2c5d707f6e408d9' THEN
    RAISE EXCEPTION 'Batch 2 procedure differs from reviewed baseline: release_reserved_coupon_after_nonpayment_atomic(uuid,text,text,timestamp with time zone,jsonb)';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.cancel_unpaid_order_or_checkout_atomic(p_buyer_id uuid, p_checkout_session_id uuid, p_order_id uuid, p_expected_bill_code text, p_provider_checked_at timestamptz)
 RETURNS TABLE(outcome text, checkout_session_id uuid, order_ids uuid[], cancelled_count integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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

    IF v_session.status = 'expired' THEN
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
    IF (v_actual_bill IS NULL AND (v_session.bill_code IS NOT NULL OR v_session.bill_url IS NOT NULL OR v_session.bill_creation_attempt_token IS NOT NULL
        OR v_session.bill_creation_state IS NULL OR v_session.bill_creation_state NOT IN ('not_started', 'failed')
        OR v_session.payment_status NOT IN ('pending', 'failed', 'expired')
        OR v_session.verified_at IS NOT NULL OR v_session.transaction_ref IS NOT NULL))
       OR (v_actual_bill IS NOT NULL AND v_session.bill_creation_attempt_token IS NOT NULL) THEN
      RAISE EXCEPTION 'NONPAYMENT_NOT_CONCLUSIVE';
    END IF;
    IF v_actual_bill IS NOT NULL AND (
      p_provider_checked_at IS NULL OR NOT isfinite(p_provider_checked_at)
      OR p_provider_checked_at < v_now - interval '2 minutes'
      OR p_provider_checked_at > v_now + interval '30 seconds'
    ) THEN
      RAISE EXCEPTION 'NONPAYMENT_NOT_CONCLUSIVE';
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

    IF v_single_order.status = 'expired' THEN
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
    IF (v_actual_bill IS NULL AND EXISTS (
        SELECT 1 FROM public.payments p WHERE p.order_id = v_single_order.id
        AND (p.bill_code IS NOT NULL OR p.bill_url IS NOT NULL
          OR p.bill_creation_attempt_token IS NOT NULL
          OR p.bill_creation_state IS NULL OR p.bill_creation_state NOT IN ('not_started', 'failed')
          OR p.status NOT IN ('pending', 'failed', 'expired')
          OR p.verified_at IS NOT NULL OR p.transaction_ref IS NOT NULL)
      ))
       OR (v_actual_bill IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.payments p WHERE p.order_id = v_single_order.id
           AND (p.bill_creation_attempt_token IS NOT NULL
             OR p.bill_code IS NOT NULL AND btrim(p.bill_code) IS DISTINCT FROM v_actual_bill
             OR p.bill_code IS NULL AND p.bill_url IS NOT NULL
             OR p.bill_code IS NULL AND p.bill_creation_state NOT IN ('not_started', 'failed'))
       )) THEN
      RAISE EXCEPTION 'NONPAYMENT_NOT_CONCLUSIVE';
    END IF;
    IF v_actual_bill IS NOT NULL AND (
      p_provider_checked_at IS NULL OR NOT isfinite(p_provider_checked_at)
      OR p_provider_checked_at < v_now - interval '2 minutes'
      OR p_provider_checked_at > v_now + interval '30 seconds'
    ) THEN
      RAISE EXCEPTION 'NONPAYMENT_NOT_CONCLUSIVE';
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
$function$;
REVOKE ALL ON FUNCTION public.cancel_unpaid_order_or_checkout_atomic(uuid,uuid,uuid,text,timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_unpaid_order_or_checkout_atomic(uuid,uuid,uuid,text,timestamp with time zone) TO service_role;
REVOKE EXECUTE ON FUNCTION public.cancel_unpaid_order_or_checkout_atomic(uuid,uuid,uuid,text) FROM service_role;

CREATE OR REPLACE FUNCTION public.release_expired_cart_orders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_ord RECORD;
  v_sess RECORD;
  v_item RECORD;
  v_listing public.listings;
  v_variant public.listing_variants;
  v_now timestamptz := clock_timestamp();
  v_count integer := 0;
BEGIN
  -- Part A: Legacy standalone cart orders ONLY (`checkout_session_id IS NULL`)
  FOR v_ord IN
    SELECT id
    FROM public.orders
    WHERE source = 'cart'
      AND checkout_session_id IS NULL
      AND status = 'pending_payment'
      AND paid_at IS NULL
      AND payment_deadline IS NOT NULL
      AND payment_deadline <= v_now
    ORDER BY id
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      IF EXISTS (
        SELECT 1 FROM public.payments p WHERE p.order_id = v_ord.id
        AND (p.bill_code IS NOT NULL OR p.bill_url IS NOT NULL
          OR p.bill_creation_attempt_token IS NOT NULL
          OR p.bill_creation_state IS NULL OR p.bill_creation_state NOT IN ('not_started', 'failed')
          OR p.status NOT IN ('pending', 'failed', 'expired')
          OR p.verified_at IS NOT NULL OR p.transaction_ref IS NOT NULL)
      ) THEN
        CONTINUE;
      END IF;

      PERFORM 1
      FROM public.listings l
      WHERE l.id IN (
        SELECT DISTINCT oi.listing_id
        FROM public.order_items oi
        WHERE oi.order_id = v_ord.id
          AND COALESCE(oi.is_service, false) IS NOT TRUE
      )
      ORDER BY l.id
      FOR UPDATE;

      PERFORM 1
      FROM public.listing_variants lv
      WHERE lv.id IN (
        SELECT DISTINCT oi.variant_id
        FROM public.order_items oi
        WHERE oi.order_id = v_ord.id
          AND COALESCE(oi.is_service, false) IS NOT TRUE
          AND oi.variant_id IS NOT NULL
      )
      ORDER BY lv.id
      FOR UPDATE;

      FOR v_item IN
        SELECT listing_id, variant_id, quantity
        FROM public.order_items
        WHERE order_id = v_ord.id
          AND COALESCE(is_service, false) IS NOT TRUE
        ORDER BY listing_id, variant_id NULLS FIRST
      LOOP
        SELECT * INTO v_listing FROM public.listings WHERE id = v_item.listing_id;
        IF NOT FOUND OR v_listing.reserved_quantity < v_item.quantity THEN
          RAISE EXCEPTION 'INSUFFICIENT_LISTING_RESERVATION';
        END IF;

        IF v_item.variant_id IS NOT NULL THEN
          SELECT * INTO v_variant
          FROM public.listing_variants
          WHERE id = v_item.variant_id AND listing_id = v_item.listing_id;
          IF NOT FOUND OR v_variant.reserved_quantity < v_item.quantity THEN
            RAISE EXCEPTION 'INSUFFICIENT_VARIANT_RESERVATION';
          END IF;
        END IF;

        UPDATE public.listings
        SET reserved_quantity = reserved_quantity - v_item.quantity,
            updated_at = v_now
        WHERE id = v_item.listing_id;

        IF v_item.variant_id IS NOT NULL THEN
          UPDATE public.listing_variants
          SET reserved_quantity = reserved_quantity - v_item.quantity
          WHERE id = v_item.variant_id;
        END IF;
      END LOOP;

      UPDATE public.orders
      SET status = 'expired',
          updated_at = v_now
      WHERE id = v_ord.id
        AND status = 'pending_payment'
        AND paid_at IS NULL;

      v_count := v_count + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'release_expired_cart_orders skipped legacy order % due to %', v_ord.id, SQLERRM;
    END;
  END LOOP;

  -- Part B: Unified cart checkout sessions (whole-checkout expiry + product-only stock release)
  FOR v_sess IN
    SELECT id
    FROM public.checkout_sessions
    WHERE source = 'cart'
      AND status = 'pending_payment'
      AND paid_at IS NULL
      AND payment_deadline <= v_now
      AND NOT (bill_code IS NOT NULL OR bill_url IS NOT NULL OR bill_creation_attempt_token IS NOT NULL
        OR bill_creation_state IS NULL OR bill_creation_state NOT IN ('not_started', 'failed')
        OR payment_status NOT IN ('pending', 'failed', 'expired')
        OR verified_at IS NOT NULL OR transaction_ref IS NOT NULL)
    ORDER BY id
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      PERFORM 1
      FROM public.orders
      WHERE checkout_session_id = v_sess.id
      ORDER BY id
      FOR UPDATE;

      PERFORM 1
      FROM public.listings l
      WHERE l.id IN (
        SELECT DISTINCT oi.listing_id
        FROM public.order_items oi
        JOIN public.orders ord ON ord.id = oi.order_id
        WHERE ord.checkout_session_id = v_sess.id
          AND COALESCE(oi.is_service, false) IS NOT TRUE
      )
      ORDER BY l.id
      FOR UPDATE;

      PERFORM 1
      FROM public.listing_variants lv
      WHERE lv.id IN (
        SELECT DISTINCT oi.variant_id
        FROM public.order_items oi
        JOIN public.orders ord ON ord.id = oi.order_id
        WHERE ord.checkout_session_id = v_sess.id
          AND COALESCE(oi.is_service, false) IS NOT TRUE
          AND oi.variant_id IS NOT NULL
      )
      ORDER BY lv.id
      FOR UPDATE;

      FOR v_item IN
        SELECT oi.listing_id, oi.variant_id, oi.quantity
        FROM public.order_items oi
        JOIN public.orders ord ON ord.id = oi.order_id
        WHERE ord.checkout_session_id = v_sess.id
          AND COALESCE(oi.is_service, false) IS NOT TRUE
        ORDER BY oi.listing_id, oi.variant_id NULLS FIRST, oi.id
      LOOP
        SELECT * INTO v_listing FROM public.listings WHERE id = v_item.listing_id;
        IF NOT FOUND OR v_listing.reserved_quantity < v_item.quantity THEN
          RAISE EXCEPTION 'INSUFFICIENT_LISTING_RESERVATION';
        END IF;

        IF v_item.variant_id IS NOT NULL THEN
          SELECT * INTO v_variant
          FROM public.listing_variants
          WHERE id = v_item.variant_id AND listing_id = v_item.listing_id;
          IF NOT FOUND OR v_variant.reserved_quantity < v_item.quantity THEN
            RAISE EXCEPTION 'INSUFFICIENT_VARIANT_RESERVATION';
          END IF;
        END IF;

        UPDATE public.listings
        SET reserved_quantity = reserved_quantity - v_item.quantity,
            updated_at = v_now
        WHERE id = v_item.listing_id;

        IF v_item.variant_id IS NOT NULL THEN
          UPDATE public.listing_variants
          SET reserved_quantity = reserved_quantity - v_item.quantity
          WHERE id = v_item.variant_id;
        END IF;
      END LOOP;

      UPDATE public.orders
      SET status = 'expired',
          updated_at = v_now
      WHERE checkout_session_id = v_sess.id
        AND status = 'pending_payment'
        AND paid_at IS NULL;

      UPDATE public.checkout_sessions
      SET status = 'expired',
          payment_status = CASE
            WHEN payment_status IN ('paid', 'late_payment_review') THEN payment_status
            ELSE 'expired'
          END,
          updated_at = v_now
      WHERE id = v_sess.id
        AND status = 'pending_payment'
        AND paid_at IS NULL;

      v_count := v_count + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'release_expired_cart_orders skipped checkout_session % due to %', v_sess.id, SQLERRM;
    END;
  END LOOP;

  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_expired_offer_reservations()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_rec RECORD;
  v_offer public.offers;
  v_order public.orders;
  v_session public.checkout_sessions;
  v_listing public.listings;
  v_variant public.listing_variants;
  v_released integer := 0;
  v_checkout_session_id uuid;
BEGIN
  UPDATE public.offers
  SET status = 'expired'
  WHERE status = 'pending'
    AND expires_at <= v_now;

  FOR v_rec IN
    SELECT o.id, o.listing_id, o.variant_id, o.order_id
    FROM public.offers o
    WHERE o.status = 'accepted'
      AND o.reservation_released_at IS NULL
      AND o.reservation_expires_at IS NOT NULL
      AND o.reservation_expires_at <= v_now
      AND NOT EXISTS (
        SELECT 1
        FROM public.orders ord
        WHERE ord.id = o.order_id
          AND (
            ord.paid_at IS NOT NULL
            OR ord.status IN ('paid', 'ready_for_pickup', 'handed_over', 'completed')
          )
      )
    ORDER BY o.id
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    -- Re-read locked offer row and verify post-lock invariants
    SELECT * INTO v_offer
    FROM public.offers
    WHERE id = v_rec.id;

    v_now := clock_timestamp();

    IF NOT FOUND
       OR v_offer.status <> 'accepted'
       OR v_offer.reservation_released_at IS NOT NULL
       OR v_offer.reservation_expires_at IS NULL
       OR v_now < v_offer.reservation_expires_at THEN
      CONTINUE;
    END IF;

    v_checkout_session_id := NULL;
    v_order := NULL;
    v_session := NULL;

    IF v_offer.order_id IS NOT NULL THEN
      SELECT checkout_session_id INTO v_checkout_session_id
      FROM public.orders
      WHERE id = v_offer.order_id;

      -- Lock checkout_sessions BEFORE orders (strict global lock order)
      IF v_checkout_session_id IS NOT NULL THEN
        SELECT * INTO v_session
        FROM public.checkout_sessions
        WHERE id = v_checkout_session_id
        FOR UPDATE;

        -- A local expiry cannot establish provider finality.
        IF NOT FOUND OR (
          v_session.paid_at IS NOT NULL
          OR v_session.status IN ('paid', 'completed')
          OR (v_session.bill_code IS NOT NULL OR v_session.bill_url IS NOT NULL OR v_session.bill_creation_attempt_token IS NOT NULL
        OR v_session.bill_creation_state IS NULL OR v_session.bill_creation_state NOT IN ('not_started', 'failed')
        OR v_session.payment_status NOT IN ('pending', 'failed', 'expired')
        OR v_session.verified_at IS NOT NULL OR v_session.transaction_ref IS NOT NULL)
        ) THEN
          CONTINUE;
        END IF;
      END IF;

      SELECT * INTO v_order
      FROM public.orders
      WHERE id = v_offer.order_id
      FOR UPDATE;

      IF FOUND THEN
        -- Never release stock if order was paid or fulfilled.
        -- Do NOT assume an `expired`/`cancelled` order already released offer stock because
        -- `offers.reservation_released_at IS NULL` is the authoritative release flag for offers.
        IF v_order.paid_at IS NOT NULL
           OR v_order.status IN ('paid', 'ready_for_pickup', 'handed_over', 'completed')
           OR (v_checkout_session_id IS NULL AND EXISTS (
        SELECT 1 FROM public.payments p WHERE p.order_id = v_order.id
        AND (p.bill_code IS NOT NULL OR p.bill_url IS NOT NULL
          OR p.bill_creation_attempt_token IS NOT NULL
          OR p.bill_creation_state IS NULL OR p.bill_creation_state NOT IN ('not_started', 'failed')
          OR p.status NOT IN ('pending', 'failed', 'expired')
          OR p.verified_at IS NOT NULL OR p.transaction_ref IS NOT NULL)
      )) THEN
          CONTINUE;
        END IF;
      END IF;
    END IF;

    -- Lock listings -> listing_variants
    SELECT * INTO v_listing
    FROM public.listings
    WHERE id = v_offer.listing_id
    FOR UPDATE;

    IF NOT FOUND OR v_listing.reserved_quantity < 1 THEN
      RAISE WARNING 'release_expired_offer_reservations integrity mismatch on listing % for offer % (reserved_quantity=%)',
        v_offer.listing_id, v_offer.id, COALESCE(v_listing.reserved_quantity, -1);
      CONTINUE;
    END IF;

    IF v_offer.variant_id IS NOT NULL THEN
      SELECT * INTO v_variant
      FROM public.listing_variants
      WHERE id = v_offer.variant_id
        AND listing_id = v_offer.listing_id
      FOR UPDATE;

      IF NOT FOUND OR v_variant.reserved_quantity < 1 THEN
        RAISE WARNING 'release_expired_offer_reservations integrity mismatch on variant % for offer % (reserved_quantity=%)',
          v_offer.variant_id, v_offer.id, COALESCE(v_variant.reserved_quantity, -1);
        CONTINUE;
      END IF;

      UPDATE public.listing_variants
      SET reserved_quantity = reserved_quantity - 1
      WHERE id = v_variant.id;
    END IF;

    UPDATE public.listings
    SET reserved_quantity = reserved_quantity - 1,
        updated_at = v_now
    WHERE id = v_offer.listing_id;

    IF v_offer.order_id IS NOT NULL THEN
      UPDATE public.orders
      SET status = 'expired',
          updated_at = v_now
      WHERE id = v_offer.order_id
        AND status = 'pending_payment'
        AND paid_at IS NULL;

      IF v_checkout_session_id IS NOT NULL THEN
        UPDATE public.checkout_sessions
        SET status = 'expired',
            payment_status = CASE
              WHEN payment_status IN ('paid', 'late_payment_review') THEN payment_status
              ELSE 'expired'
            END,
            updated_at = v_now
        WHERE id = v_checkout_session_id
          AND status = 'pending_payment'
          AND paid_at IS NULL;
      END IF;
    END IF;

    UPDATE public.offers
    SET status = 'expired',
        reservation_released_at = v_now
    WHERE id = v_offer.id;

    v_released := v_released + 1;
  END LOOP;

  RETURN v_released;
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_reserved_coupon_after_nonpayment_atomic(p_checkout_session_id uuid, p_evidence_type text, p_bill_code text DEFAULT NULL::text, p_provider_checked_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_evidence jsonb DEFAULT '{}'::jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_session public.checkout_sessions;
  v_voucher_subject uuid;
  v_voucher buyu_rewards.reward_user_vouchers;
  v_now timestamptz := clock_timestamp();
  v_outcome text;
BEGIN
  IF p_checkout_session_id IS NULL
    OR p_evidence_type NOT IN ('no_bill_created_cancelled', 'provider_bill_final_nonpayment')
    OR p_evidence IS NULL OR jsonb_typeof(p_evidence) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_NONPAYMENT_EVIDENCE' USING ERRCODE = '22023';
  END IF;

  -- Global lock order: peek subject_id -> subject lock (24402) BEFORE checkout_sessions -> voucher FOR UPDATE
  SELECT v.subject_id INTO v_voucher_subject
  FROM buyu_rewards.reward_user_vouchers v
  WHERE v.reserved_checkout_id = p_checkout_session_id;

  IF v_voucher_subject IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_voucher_subject::text, 24402));
  END IF;

  SELECT * INTO v_session
  FROM public.checkout_sessions cs
  WHERE cs.id = p_checkout_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_FOUND';
  END IF;

  IF v_session.paid_at IS NOT NULL
    OR v_session.status = 'paid'
    OR v_session.payment_status IN ('paid', 'late_payment_review', 'late_payment_refunded') THEN
    RAISE EXCEPTION 'CHECKOUT_PAYMENT_ACTIVE_OR_REVIEW';
  END IF;

  IF v_session.bill_creation_state IN ('creating', 'ambiguous') THEN
    RAISE EXCEPTION 'BILL_STATE_UNCERTAIN';
  END IF;

  v_now := clock_timestamp();

  IF p_evidence_type = 'no_bill_created_cancelled' THEN
    IF v_session.status <> 'cancelled'
      OR (v_session.bill_creation_state IS NULL OR v_session.bill_creation_state NOT IN ('not_started', 'failed'))
      OR v_session.bill_code IS NOT NULL
      OR v_session.bill_creation_attempt_token IS NOT NULL THEN
      RAISE EXCEPTION 'NONPAYMENT_NOT_CONCLUSIVE';
    END IF;
  ELSE
    -- provider_bill_final_nonpayment: requires cancelled/expired checkout, matching bill_code,
    -- confirmed provider bill finality, and fresh unfiltered transaction check with zero paid/pending.
    IF v_session.status NOT IN ('cancelled', 'expired')
      OR p_bill_code IS NULL OR btrim(p_bill_code) = ''
      OR v_session.bill_code IS DISTINCT FROM btrim(p_bill_code)
      OR p_provider_checked_at IS NULL OR NOT isfinite(p_provider_checked_at)
      OR (p_evidence ->> 'bill_finality_confirmed') IS DISTINCT FROM 'true'
      OR (p_evidence ->> 'unfiltered_transactions_checked') IS DISTINCT FROM 'true'
      OR (p_evidence ->> 'has_paid_or_pending') IS DISTINCT FROM 'false' THEN
      RAISE EXCEPTION 'NONPAYMENT_NOT_CONCLUSIVE';
    END IF;

    IF p_provider_checked_at > v_now + interval '1 minute' THEN
      RAISE EXCEPTION 'NONPAYMENT_EVIDENCE_FUTURE_TIMESTAMP' USING ERRCODE = '22023';
    END IF;
    IF p_provider_checked_at < v_now - interval '15 minutes' THEN
      RAISE EXCEPTION 'NONPAYMENT_EVIDENCE_STALE_TIMESTAMP' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_voucher_subject IS NULL THEN
    SELECT v.subject_id INTO v_voucher_subject
    FROM buyu_rewards.reward_user_vouchers v
    WHERE v.reserved_checkout_id = v_session.id;
    IF NOT FOUND THEN
      RETURN 'no_reserved_voucher';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_voucher_subject::text, 24402));
  END IF;

  SELECT * INTO v_voucher
  FROM buyu_rewards.reward_user_vouchers v
  WHERE v.reserved_checkout_id = v_session.id
  FOR UPDATE;

  IF NOT FOUND OR v_voucher.subject_id IS DISTINCT FROM v_voucher_subject THEN
    RETURN 'no_reserved_voucher';
  END IF;

  v_now := clock_timestamp();
  IF v_now < v_voucher.expires_at THEN
    UPDATE buyu_rewards.reward_user_vouchers
    SET status = 'available',
        reserved_checkout_id = NULL,
        reserved_at = NULL
    WHERE id = v_voucher.id;
    v_outcome := 'released_available';
  ELSE
    IF v_voucher.redemption_ledger_id IS NOT NULL THEN
      INSERT INTO buyu_rewards.reward_point_ledger
        (member_id, subject_id, event_type, points_delta, source_type, source_id, idempotency_key,
         rule_version, reverses_id, qualified_at, reason)
      SELECT v_voucher.owner_id, l.subject_id, 'reversal', -l.points_delta, l.source_type, l.source_id,
        'coupon:expiry:' || v_voucher.id, l.rule_version, l.id, v_now, 'Unused coupon expired after nonpayment'
      FROM buyu_rewards.reward_point_ledger l
      WHERE l.id = v_voucher.redemption_ledger_id
      ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    UPDATE buyu_rewards.reward_user_vouchers
    SET status = 'expired',
        reserved_checkout_id = NULL,
        reserved_at = NULL,
        terminal_at = v_now,
        terminal_reason = 'Unused coupon expired after nonpayment'
    WHERE id = v_voucher.id;
    v_outcome := 'expired_after_nonpayment';
  END IF;

  INSERT INTO buyu_rewards.reward_coupon_nonpayment_evidence (
    voucher_id, checkout_session_id, outcome, evidence_type, bill_code, provider_checked_at, evidence
  ) VALUES (
    v_voucher.id, v_session.id, v_outcome, p_evidence_type,
    NULLIF(btrim(coalesce(p_bill_code, '')), ''), p_provider_checked_at, p_evidence
  );

  RETURN v_outcome;
END;
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
