-- =============================================================================
-- BUY-U PHASE 10 — UNPAID ORDER CANCELLATION (UNIFIED & LEGACY ORDERS)
-- =============================================================================
-- STATUS: STANDALONE MIGRATION — DO NOT APPLY WITHOUT EXPLICIT OWNER APPROVAL
-- TARGET PROJECT: duwwlcpdidrxkixvflag
--
-- Scope:
--   1. Drops legacy 2-arg authenticated overload so buyers cannot bypass
--      server-side ToyyibPay verification via direct client RPC calls.
--   2. Adds trusted server-only `public.cancel_unpaid_order_or_checkout_atomic(
--      p_buyer_id uuid, p_checkout_session_id uuid, p_order_id uuid,
--      p_expected_bill_code text)` (`SECURITY DEFINER`, `service_role` only).
--   3. Enforces verified active buyer ownership, idempotency, bill-state/code
--      recheck after `FOR UPDATE` (blocking `creating`, `ambiguous`, and changed
--      bills), and global deadlock-free lock order:
--        offers -> checkout_sessions -> orders -> payments -> listings -> listing_variants
--   4. Cancels the entire shared `checkout_sessions` row and all child orders
--      (or standalone legacy order), releasing reserved inventory once for
--      physical items (`is_service IS NOT TRUE`, parent + variant) and
--      preserving pre-order deadlines and `food_event_closed_at`.
--   5. Preserves late-payment reconciliation: `confirm_checkout_payment_atomic`
--      and `confirm_order_payment_atomic` continue routing post-cancel verified
--      callbacks to `late_payment_review` without re-deducting inventory.
-- =============================================================================

BEGIN;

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

COMMIT;
