-- =============================================================================
-- BUY-U PHASE 10F — FOD03 PRE-ORDER EARLY COMPLETION GUARD ROLLBACK VERIFICATION
-- =============================================================================
-- Strictly wrapped in BEGIN ... ROLLBACK. Zero persistent mutations.
-- Embedded Migration File: docs/sql/phase-10f-preorder-early-completion-guard.sql
-- Embedded Migration File SHA-256: 462AD8F05A7EC0560B31968E3A457292E92BC71396D8F77259BD29D24531D977
-- Embedded Migration Body SHA-256: 9C0E51999D6E8C8CDEADA4135119F211A46EBA37FEFF4B21D718F691F01D5B6F
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. EXACT EMBEDDED MIGRATION BODY (docs/sql/phase-10f-preorder-early-completion-guard.sql)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_preorder_food_collection_start(p_order_id uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT MAX(oi.pickup_window_start)
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id
    AND oi.is_food IS TRUE
    AND oi.availability_mode = 'pre_order'
    AND oi.pickup_window_start IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION public.get_preorder_food_collection_start(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_preorder_early_completion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_collection_start timestamptz;
  v_is_historical_dispute_restore boolean := false;
BEGIN
  IF (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed')
     OR (NEW.auto_complete_at IS NOT NULL AND NEW.auto_complete_at IS DISTINCT FROM OLD.auto_complete_at) THEN
    v_collection_start := public.get_preorder_food_collection_start(NEW.id);
    IF v_collection_start IS NOT NULL THEN
      IF NEW.status = 'completed'
         AND OLD.status IS DISTINCT FROM 'completed'
         AND clock_timestamp() < v_collection_start THEN
        v_is_historical_dispute_restore := (
          OLD.status = 'disputed'
          AND OLD.completed_at IS NOT NULL
          AND NEW.completed_at IS NOT DISTINCT FROM OLD.completed_at
          AND NEW.protection_expires_at IS NOT DISTINCT FROM OLD.protection_expires_at
          AND (
            public.is_active_admin()
            OR COALESCE(NULLIF(auth.role(), ''), 'service_role') = 'service_role'
          )
          AND EXISTS (
            SELECT 1
            FROM public.order_disputes d
            WHERE d.order_id = NEW.id
              AND d.status = 'resolved'
              AND d.previous_order_status = 'completed'
              AND (
                d.resolution_type = 'release_to_seller'
                OR (d.resolution_type = 'partial_refund' AND d.refund_execution_status = 'executed')
              )
          )
        );

        IF NOT v_is_historical_dispute_restore THEN
          RAISE EXCEPTION 'COLLECTION_NOT_STARTED'
            USING DETAIL = to_char(v_collection_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                  ERRCODE = 'P0001';
        END IF;
      END IF;

      IF NEW.auto_complete_at IS NOT NULL
         AND NEW.auto_complete_at IS DISTINCT FROM OLD.auto_complete_at
         AND NEW.auto_complete_at < v_collection_start THEN
        RAISE EXCEPTION 'PREMATURE_AUTO_COMPLETE_SCHEDULED'
          USING DETAIL = to_char(v_collection_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.guard_preorder_early_completion() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_guard_preorder_early_completion ON public.orders;
CREATE TRIGGER trg_guard_preorder_early_completion
  BEFORE UPDATE OF status, auto_complete_at ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_preorder_early_completion();

CREATE OR REPLACE FUNCTION public.verify_order_pickup_pin_atomic(p_order_id uuid, p_pin text)
 RETURNS TABLE(outcome text, order_id uuid, status text, handed_over_at timestamp with time zone, failed_attempts integer, attempts_remaining integer, locked_until timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_now timestamptz;
  v_collection_start timestamptz;
  v_clean_pin text;
  v_payment_ok boolean := false;
  v_base_attempts integer := 0;
  v_new_attempts integer := 0;
  v_locked_until timestamptz := NULL;
  v_max_attempts CONSTANT integer := 5;
  v_lockout_window CONSTANT interval := interval '15 minutes';
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  SELECT o.* INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.seller_id <> v_uid OR v_order.buyer_id = v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN_SELLER_ONLY' USING ERRCODE = '42501';
  END IF;

  v_now := clock_timestamp();

  IF v_order.status = 'handed_over' THEN
    RETURN QUERY SELECT
      'already_handed_over'::text, v_order.id, v_order.status, v_order.handed_over_at,
      COALESCE(v_order.pin_failed_attempts, 0), v_max_attempts, NULL::timestamptz;
    RETURN;
  END IF;

  IF v_order.status = 'completed' THEN
    RETURN QUERY SELECT
      'already_completed'::text, v_order.id, v_order.status, v_order.handed_over_at,
      0, v_max_attempts, NULL::timestamptz;
    RETURN;
  END IF;

  IF v_order.status = 'disputed' OR public.is_order_completion_blocked(v_order.id) THEN
    RETURN QUERY SELECT
      'order_disputed'::text, v_order.id, v_order.status, v_order.handed_over_at,
      COALESCE(v_order.pin_failed_attempts, 0),
      GREATEST(0, v_max_attempts - COALESCE(v_order.pin_failed_attempts, 0)),
      v_order.pin_locked_until;
    RETURN;
  END IF;

  IF v_order.status <> 'paid' THEN
    RETURN QUERY SELECT
      'invalid_status'::text, v_order.id, v_order.status, v_order.handed_over_at,
      COALESCE(v_order.pin_failed_attempts, 0),
      GREATEST(0, v_max_attempts - COALESCE(v_order.pin_failed_attempts, 0)),
      v_order.pin_locked_until;
    RETURN;
  END IF;

  IF v_order.paid_at IS NOT NULL THEN
    IF v_order.checkout_session_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.checkout_sessions cs
        WHERE cs.id = v_order.checkout_session_id
          AND cs.buyer_id = v_order.buyer_id
          AND cs.status = 'paid'
          AND cs.payment_status = 'paid'
          AND cs.paid_at IS NOT NULL
      ) INTO v_payment_ok;
    ELSE
      SELECT EXISTS (
        SELECT 1
        FROM public.payments p
        WHERE p.order_id = v_order.id
          AND p.status = 'paid'
          AND p.verified_at IS NOT NULL
      ) INTO v_payment_ok;
    END IF;
  END IF;

  IF NOT v_payment_ok THEN
    RETURN QUERY SELECT
      'payment_unverified'::text, v_order.id, v_order.status, v_order.handed_over_at,
      COALESCE(v_order.pin_failed_attempts, 0),
      GREATEST(0, v_max_attempts - COALESCE(v_order.pin_failed_attempts, 0)),
      v_order.pin_locked_until;
    RETURN;
  END IF;

  v_collection_start := public.get_preorder_food_collection_start(v_order.id);
  IF v_collection_start IS NOT NULL AND v_now < v_collection_start THEN
    RETURN QUERY SELECT
      'collection_not_started'::text, v_order.id, v_order.status, v_order.handed_over_at,
      COALESCE(v_order.pin_failed_attempts, 0),
      GREATEST(0, v_max_attempts - COALESCE(v_order.pin_failed_attempts, 0)),
      v_order.pin_locked_until;
    RETURN;
  END IF;

  IF v_order.pickup_pin IS NULL OR length(trim(v_order.pickup_pin)) <> 6 THEN
    RETURN QUERY SELECT
      'pin_unavailable'::text, v_order.id, v_order.status, v_order.handed_over_at,
      COALESCE(v_order.pin_failed_attempts, 0),
      GREATEST(0, v_max_attempts - COALESCE(v_order.pin_failed_attempts, 0)),
      v_order.pin_locked_until;
    RETURN;
  END IF;

  IF v_order.pin_locked_until IS NOT NULL AND v_now < v_order.pin_locked_until THEN
    RETURN QUERY SELECT
      'locked'::text, v_order.id, v_order.status, v_order.handed_over_at,
      COALESCE(v_order.pin_failed_attempts, v_max_attempts), 0, v_order.pin_locked_until;
    RETURN;
  END IF;

  IF v_order.pin_locked_until IS NOT NULL AND v_now >= v_order.pin_locked_until THEN
    v_base_attempts := 0;
  ELSE
    v_base_attempts := GREATEST(0, COALESCE(v_order.pin_failed_attempts, 0));
  END IF;

  v_clean_pin := trim(COALESCE(p_pin, ''));
  IF v_clean_pin !~ '^[0-9]{6}$' THEN
    RETURN QUERY SELECT
      'invalid_pin_format'::text, v_order.id, v_order.status, v_order.handed_over_at,
      v_base_attempts, GREATEST(0, v_max_attempts - v_base_attempts), NULL::timestamptz;
    RETURN;
  END IF;

  IF encode(sha256(convert_to(v_clean_pin, 'UTF8')), 'hex')
     <> encode(sha256(convert_to(v_order.pickup_pin, 'UTF8')), 'hex') THEN
    v_new_attempts := v_base_attempts + 1;
    IF v_new_attempts >= v_max_attempts THEN
      v_locked_until := v_now + v_lockout_window;
    ELSE
      v_locked_until := NULL;
    END IF;

    UPDATE public.orders o
    SET pin_failed_attempts = v_new_attempts,
        pin_locked_until = v_locked_until,
        updated_at = v_now
    WHERE o.id = v_order.id;

    RETURN QUERY SELECT
      CASE WHEN v_locked_until IS NOT NULL THEN 'locked' ELSE 'invalid_pin' END::text,
      v_order.id, v_order.status, v_order.handed_over_at,
      v_new_attempts, GREATEST(0, v_max_attempts - v_new_attempts), v_locked_until;
    RETURN;
  END IF;

  UPDATE public.orders o
  SET status = 'completed',
      handed_over_at = COALESCE(o.handed_over_at, v_now),
      completed_at = v_now,
      completed_method = 'pickup_pin',
      pickup_pin = NULL,
      pin_failed_attempts = 0,
      pin_locked_until = NULL,
      updated_at = v_now
  WHERE o.id = v_order.id;

  RETURN QUERY SELECT
    'completed'::text, v_order.id, 'completed'::text, COALESCE(v_order.handed_over_at, v_now), 0, v_max_attempts, NULL::timestamptz;
END;
$function$;

REVOKE ALL ON FUNCTION public.verify_order_pickup_pin_atomic(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_order_pickup_pin_atomic(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_buyer_order_receipt_atomic(p_order_id uuid)
 RETURNS TABLE(outcome text, order_id uuid, status text, completed_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_now timestamptz;
  v_collection_start timestamptz;
  v_payment_ok boolean := false;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  SELECT o.* INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND';
  END IF;

  IF v_order.buyer_id <> v_uid OR v_order.seller_id = v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN_BUYER_ONLY' USING ERRCODE = '42501';
  END IF;

  IF v_order.status = 'completed' THEN
    RETURN QUERY SELECT
      'already_completed'::text, v_order.id, v_order.status, v_order.completed_at;
    RETURN;
  END IF;

  IF v_order.status = 'disputed' OR public.is_order_completion_blocked(v_order.id) THEN
    RETURN QUERY SELECT
      'order_disputed'::text, v_order.id, v_order.status, v_order.completed_at;
    RETURN;
  END IF;

  IF v_order.status <> 'handed_over' OR v_order.handed_over_at IS NULL THEN
    RETURN QUERY SELECT
      'invalid_status'::text, v_order.id, v_order.status, v_order.completed_at;
    RETURN;
  END IF;

  IF v_order.paid_at IS NOT NULL THEN
    IF v_order.checkout_session_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.checkout_sessions cs
        WHERE cs.id = v_order.checkout_session_id
          AND cs.buyer_id = v_order.buyer_id
          AND cs.status = 'paid'
          AND cs.payment_status = 'paid'
          AND cs.paid_at IS NOT NULL
      ) INTO v_payment_ok;
    ELSE
      SELECT EXISTS (
        SELECT 1
        FROM public.payments p
        WHERE p.order_id = v_order.id
          AND p.status = 'paid'
          AND p.verified_at IS NOT NULL
      ) INTO v_payment_ok;
    END IF;
  END IF;

  IF NOT v_payment_ok THEN
    RETURN QUERY SELECT
      'payment_unverified'::text, v_order.id, v_order.status, v_order.completed_at;
    RETURN;
  END IF;

  v_now := clock_timestamp();
  v_collection_start := public.get_preorder_food_collection_start(v_order.id);
  IF v_collection_start IS NOT NULL AND v_now < v_collection_start THEN
    RETURN QUERY SELECT
      'collection_not_started'::text, v_order.id, v_order.status, v_order.completed_at;
    RETURN;
  END IF;

  UPDATE public.orders o
  SET status = 'completed',
      completed_at = v_now,
      completed_method = 'pickup_pin',
      pickup_pin = NULL,
      updated_at = v_now
  WHERE o.id = v_order.id;

  RETURN QUERY SELECT
    'completed'::text, v_order.id, 'completed'::text, v_now;
END;
$function$;

REVOKE ALL ON FUNCTION public.confirm_buyer_order_receipt_atomic(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_buyer_order_receipt_atomic(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.reveal_order_completion_pin(p_order_id uuid, p_acknowledged boolean)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_collection_start timestamptz;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_member() OR p_acknowledged IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'PIN_REVEAL_NOT_AUTHORIZED' USING ERRCODE = '42501';
  END IF;

  SELECT o.* INTO v_order FROM public.orders o
  WHERE o.id = p_order_id AND o.buyer_id = v_uid AND o.seller_id <> v_uid
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PIN_REVEAL_NOT_AUTHORIZED' USING ERRCODE = '42501';
  END IF;

  IF v_order.status <> 'paid' OR v_order.pickup_pin IS NULL
     OR NOT public.is_order_payment_verified(v_order.id)
     OR public.is_order_completion_blocked(v_order.id) THEN
    RETURN NULL;
  END IF;

  v_collection_start := public.get_preorder_food_collection_start(v_order.id);
  IF v_collection_start IS NOT NULL AND clock_timestamp() < v_collection_start THEN
    RAISE EXCEPTION 'COLLECTION_NOT_STARTED'
      USING DETAIL = to_char(v_collection_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            ERRCODE = 'P0001';
  END IF;

  RETURN v_order.pickup_pin;
END;
$function$;

REVOKE ALL ON FUNCTION public.reveal_order_completion_pin(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reveal_order_completion_pin(uuid, boolean) TO authenticated;

-- =============================================================================
-- 2. ROLLBACK VERIFICATION TESTS
-- =============================================================================
DO $verify$
DECLARE
  k text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  v_buyer uuid := gen_random_uuid();
  v_seller uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_prod_cat text;
  v_svc_cat text;
  v_area text;
  v_preorder_listing uuid := gen_random_uuid();
  v_packaged_listing uuid := gen_random_uuid();
  v_product_listing uuid := gen_random_uuid();
  v_service_listing uuid := gen_random_uuid();
  v_chk_session uuid := gen_random_uuid();
  v_preorder_order uuid := gen_random_uuid();
  v_preorder_after_end uuid := gen_random_uuid();
  v_handed_over_preorder uuid := gen_random_uuid();
  v_overdue_auto_preorder uuid := gen_random_uuid();
  v_auto_eligible_order uuid := gen_random_uuid();
  v_packaged_order uuid := gen_random_uuid();
  v_product_order uuid := gen_random_uuid();
  v_service_order uuid := gen_random_uuid();
  v_historical_order uuid := gen_random_uuid();
  v_future_start timestamptz := clock_timestamp() + interval '2 hours';
  v_future_end timestamptz := clock_timestamp() + interval '3 hours';
  v_hist_completed timestamptz := clock_timestamp() - interval '2 days';
  v_hist_protection timestamptz := clock_timestamp() - interval '2 days' + interval '7 days';
  v_pin text;
  v_res record;
  v_receipt record;
  v_hist_dispute record;
  v_ord public.orders;
  v_blocked boolean;
  v_auto_count integer := 0;
BEGIN
  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  SELECT uid, n || k || '@iluv.ums.edu.my', 'x', now(), '{}', '{}', 'authenticated', 'authenticated', now(), now()
  FROM (VALUES (v_buyer,'fod03b_'),(v_seller,'fod03s_'),(v_other,'fod03o_'),(v_admin,'fod03a_')) AS u(uid,n);

  INSERT INTO public.profiles (id, email, full_name, display_name, university_role, status)
  SELECT uid, n || k || '@iluv.ums.edu.my', n, n, 'student', 'active'
  FROM (VALUES (v_buyer,'fod03b_'),(v_seller,'fod03s_'),(v_other,'fod03o_'),(v_admin,'fod03a_')) AS u(uid,n)
  ON CONFLICT (id) DO UPDATE SET status = 'active', university_role = 'student';

  INSERT INTO public.admin_users (user_id, active) VALUES (v_admin, true);

  SELECT id INTO STRICT v_prod_cat FROM public.categories WHERE active AND kind = 'product' ORDER BY id LIMIT 1;
  SELECT id INTO STRICT v_svc_cat FROM public.categories WHERE active AND kind = 'service' ORDER BY id LIMIT 1;
  SELECT id INTO STRICT v_area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;

  INSERT INTO public.listings (
    id, seller_id, kind, is_food, title, description, category_id, condition, price_sen, quantity,
    reserved_quantity, collection_area_id, has_variants, option_groups, allow_offers,
    availability_mode, packaged_food_acknowledged, preorder_close_at, pickup_window_start, pickup_window_end,
    accepting_requests, service_mode, image_paths, rules_acknowledged, status, published_at
  ) VALUES
    (v_preorder_listing, v_seller, 'business', true, 'FOD03 Pre-order Nasi Lemak', 'Synthetic pre-order food listing fixture.',
     v_prod_cat, NULL, 800, 10, 0, v_area, false, ARRAY[]::text[], false,
     'pre_order', false, clock_timestamp() + interval '1 hour', v_future_start, v_future_end,
     true, NULL, ARRAY[v_seller::text || '/po.jpg'], true, 'published', now()),
    (v_packaged_listing, v_seller, 'business', true, 'FOD03 Packaged Kuih', 'Synthetic packaged food listing fixture.',
     v_prod_cat, NULL, 600, 10, 0, v_area, false, ARRAY[]::text[], false,
     'ready', true, NULL, NULL, NULL,
     true, NULL, ARRAY[v_seller::text || '/pk.jpg'], true, 'published', now()),
    (v_product_listing, v_seller, 'pre_loved', false, 'FOD03 Pre-Loved Book', 'Synthetic ordinary product listing fixture.',
     v_prod_cat, 'Like New', 1500, 5, 0, v_area, false, ARRAY[]::text[], true,
     'ready', false, NULL, NULL, NULL,
     true, NULL, ARRAY[v_seller::text || '/pr.jpg'], true, 'published', now()),
    (v_service_listing, v_seller, 'service', false, 'FOD03 Tutoring', 'Synthetic student service listing fixture.',
     v_svc_cat, NULL, 2000, 1, 0, NULL, false, ARRAY[]::text[], false,
     'ready', false, NULL, NULL, NULL,
     true, 'remote', ARRAY[]::text[], true, 'published', now());

  -- Unified checkout session covering unified payment verification path
  INSERT INTO public.checkout_sessions (
    id, checkout_code, buyer_id, source, idempotency_key,
    combined_subtotal_sen, fpx_fee_sen, total_paid_sen,
    status, payment_deadline, paid_at, provider, bill_code, bill_url,
    bill_creation_state, payment_status, transaction_ref, verified_at
  ) VALUES (
    v_chk_session, 'CHK-FOD03-' || k, v_buyer, 'cart', 'fod03_chk_' || k,
    800, 100, 900,
    'paid', now() + interval '15 minutes', now(), 'toyyibpay',
    'BILL-FOD03-' || k, 'https://dev.toyyibpay.com/BILL-FOD03-' || k,
    'ready', 'paid', 'TX-CHK-FOD03-' || k, now()
  );

  -- Seed unified checkout pre-order + legacy payment pre-orders, overdue auto-complete fixture, and historical completed order
  INSERT INTO public.orders (
    id, order_code, buyer_id, seller_id, source, checkout_session_id, subtotal_sen, fpx_fee_sen, total_paid_sen,
    commission_sen, seller_net_sen, status, is_food_order, pickup_pin, payment_deadline, paid_at,
    handed_over_at, auto_complete_at, completed_at, protection_expires_at
  ) VALUES
    (v_preorder_order, 'FOD03-PRE-' || k, v_buyer, v_seller, 'cart', v_chk_session, 800, 0, 800, 16, 784, 'paid', true, '111222', now() + interval '15 minutes', now(), NULL, NULL, NULL, NULL),
    (v_preorder_after_end, 'FOD03-END-' || k, v_buyer, v_seller, 'cart', NULL, 800, 100, 900, 16, 784, 'paid', true, '222333', now() + interval '15 minutes', now(), NULL, NULL, NULL, NULL),
    (v_handed_over_preorder, 'FOD03-HO-' || k, v_buyer, v_seller, 'cart', NULL, 800, 100, 900, 16, 784, 'handed_over', true, NULL, now() + interval '15 minutes', now(), now() - interval '1 hour', NULL, NULL, NULL),
    (v_overdue_auto_preorder, 'FOD03-OVD-' || k, v_buyer, v_seller, 'cart', NULL, 800, 100, 900, 16, 784, 'handed_over', true, NULL, now() + interval '15 minutes', now(), now() - interval '49 hours', now() - interval '1 hour', NULL, NULL),
    (v_auto_eligible_order, 'FOD03-AUTO-' || k, v_buyer, v_seller, 'cart', NULL, 1500, 100, 1600, 30, 1470, 'handed_over', false, NULL, now() + interval '15 minutes', now(), now() - interval '49 hours', now() - interval '1 hour', NULL, NULL),
    (v_packaged_order, 'FOD03-PKG-' || k, v_buyer, v_seller, 'cart', NULL, 600, 100, 700, 12, 588, 'paid', true, '333444', now() + interval '15 minutes', now(), NULL, NULL, NULL, NULL),
    (v_product_order, 'FOD03-PRD-' || k, v_buyer, v_seller, 'cart', NULL, 1500, 100, 1600, 30, 1470, 'paid', false, '444555', now() + interval '15 minutes', now(), NULL, NULL, NULL, NULL),
    (v_service_order, 'FOD03-SVC-' || k, v_buyer, v_seller, 'cart', NULL, 2000, 100, 2100, 40, 1960, 'paid', false, '555666', now() + interval '15 minutes', now(), NULL, NULL, NULL, NULL),
    (v_historical_order, 'FOD03-HIS-' || k, v_buyer, v_seller, 'cart', NULL, 800, 100, 900, 16, 784, 'completed', true, NULL, now() + interval '15 minutes', now(), v_hist_completed, NULL, v_hist_completed, v_hist_protection);

  -- Legacy verified payment rows for standalone orders (checkout_session_id IS NULL)
  INSERT INTO public.payments (order_id, transaction_ref, amount_sen, status, verified_at)
  VALUES
    (v_preorder_after_end, 'FOD03-TX-2-' || k, 900, 'paid', now()),
    (v_handed_over_preorder, 'FOD03-TX-3-' || k, 900, 'paid', now()),
    (v_overdue_auto_preorder, 'FOD03-TX-3B-' || k, 900, 'paid', now()),
    (v_auto_eligible_order, 'FOD03-TX-4-' || k, 1600, 'paid', now()),
    (v_packaged_order, 'FOD03-TX-5-' || k, 700, 'paid', now()),
    (v_product_order, 'FOD03-TX-6-' || k, 1600, 'paid', now()),
    (v_service_order, 'FOD03-TX-7-' || k, 2100, 'paid', now()),
    (v_historical_order, 'FOD03-TX-8-' || k, 900, 'paid', now());

  INSERT INTO public.order_items (
    order_id, listing_id, title_snapshot, unit_sen, quantity, is_food, availability_mode,
    pickup_window_start, pickup_window_end, preorder_close_at, packaged_food_acknowledged, is_service
  ) VALUES
    (v_preorder_order, v_preorder_listing, 'FOD03 Pre-order Nasi Lemak', 800, 1, true, 'pre_order',
     v_future_start, v_future_end, clock_timestamp() + interval '1 hour', false, false),
    (v_preorder_after_end, v_preorder_listing, 'FOD03 Pre-order After Window', 800, 1, true, 'pre_order',
     clock_timestamp() - interval '2 hours', clock_timestamp() - interval '1 hour', clock_timestamp() - interval '3 hours', false, false),
    (v_handed_over_preorder, v_preorder_listing, 'FOD03 Handed-over Pre-order', 800, 1, true, 'pre_order',
     v_future_start, v_future_end, clock_timestamp() + interval '1 hour', false, false),
    (v_overdue_auto_preorder, v_preorder_listing, 'FOD03 Overdue Auto-Complete Pre-order', 800, 1, true, 'pre_order',
     v_future_start, v_future_end, clock_timestamp() + interval '1 hour', false, false),
    (v_auto_eligible_order, v_product_listing, 'FOD03 Auto-complete Product', 1500, 1, false, 'ready',
     NULL, NULL, NULL, false, false),
    (v_packaged_order, v_packaged_listing, 'FOD03 Packaged Kuih', 600, 1, true, 'ready',
     NULL, NULL, NULL, true, false),
    (v_product_order, v_product_listing, 'FOD03 Pre-Loved Book', 1500, 1, false, 'ready',
     NULL, NULL, NULL, false, false),
    (v_service_order, v_service_listing, 'FOD03 Tutoring', 2000, 1, false, 'ready',
     NULL, NULL, NULL, false, true),
    (v_historical_order, v_preorder_listing, 'FOD03 Historical Completed', 800, 1, true, 'pre_order',
     v_future_start, v_future_end, clock_timestamp() + interval '1 hour', false, false);

  -- 2A. Before collection start (unified checkout + legacy paths)
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v_blocked := false;
  BEGIN
    PERFORM public.reveal_order_completion_pin(v_preorder_order, true);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM IS DISTINCT FROM 'COLLECTION_NOT_STARTED' THEN RAISE; END IF;
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Pre-order PIN revealed before pickup_window_start'; END IF;

  SELECT * INTO STRICT v_receipt FROM public.confirm_buyer_order_receipt_atomic(v_handed_over_preorder);
  IF v_receipt.outcome IS DISTINCT FROM 'collection_not_started'
     OR v_receipt.status IS DISTINCT FROM 'handed_over'
     OR v_receipt.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'confirm_buyer_order_receipt_atomic allowed premature completion: %', v_receipt.outcome;
  END IF;
  RESET ROLE;

  SELECT * INTO STRICT v_ord FROM public.orders WHERE id = v_preorder_order;
  IF v_ord.completed_at IS NOT NULL OR v_ord.protection_expires_at IS NOT NULL THEN
    RAISE EXCEPTION 'Protection deadline set before completion on v_preorder_order';
  END IF;
  SELECT * INTO STRICT v_ord FROM public.orders WHERE id = v_handed_over_preorder;
  IF v_ord.completed_at IS NOT NULL OR v_ord.protection_expires_at IS NOT NULL THEN
    RAISE EXCEPTION 'Protection deadline set before completion on v_handed_over_preorder';
  END IF;

  -- Unauthorized caller (non-buyer) PIN reveal rejected with 42501
  PERFORM set_config('request.jwt.claim.sub', v_other::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_blocked := false;
  BEGIN
    PERFORM public.reveal_order_completion_pin(v_preorder_order, true);
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM IS DISTINCT FROM 'PIN_REVEAL_NOT_AUTHORIZED' THEN RAISE; END IF;
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Unauthorized caller bypassed PIN reveal auth'; END IF;
  RESET ROLE;

  -- Seller PIN verification before collection start returns collection_not_started and keeps order paid
  PERFORM set_config('request.jwt.claim.sub', v_seller::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_seller, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO STRICT v_res FROM public.verify_order_pickup_pin_atomic(v_preorder_order, '111222');
  IF v_res.outcome IS DISTINCT FROM 'collection_not_started'
     OR v_res.status IS DISTINCT FROM 'paid'
     OR v_res.failed_attempts IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'Pre-order seller completion was not blocked before collection start: %', v_res.outcome;
  END IF;
  RESET ROLE;

  -- Unauthorized buyer calling seller verification rejected with 42501
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_blocked := false;
  BEGIN
    PERFORM * FROM public.verify_order_pickup_pin_atomic(v_preorder_order, '111222');
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM IS DISTINCT FROM 'FORBIDDEN_SELLER_ONLY' THEN RAISE; END IF;
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Buyer bypassed seller-only completion RPC'; END IF;
  RESET ROLE;

  -- Overdue auto-completion fixture with future collection start MUST be blocked directly & skipped in batch sweep
  v_blocked := false;
  BEGIN
    UPDATE public.orders
    SET status = 'completed', completed_at = clock_timestamp(), completed_method = 'auto_complete'
    WHERE id = v_overdue_auto_preorder;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM IS DISTINCT FROM 'COLLECTION_NOT_STARTED' THEN RAISE; END IF;
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Overdue auto-completion succeeded before collection start'; END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.orders
    SET auto_complete_at = clock_timestamp() + interval '30 minutes'
    WHERE id = v_preorder_order;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM IS DISTINCT FROM 'PREMATURE_AUTO_COMPLETE_SCHEDULED' THEN RAISE; END IF;
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'Premature auto_complete_at scheduled before collection start'; END IF;

  WITH eligible AS (
    UPDATE public.orders o
    SET status = 'completed',
        completed_at = clock_timestamp(),
        completed_method = 'auto_complete',
        updated_at = clock_timestamp()
    WHERE o.id IN (v_overdue_auto_preorder, v_auto_eligible_order)
      AND o.status = 'handed_over'
      AND o.auto_complete_at IS NOT NULL
      AND o.auto_complete_at <= clock_timestamp()
      AND COALESCE(public.get_preorder_food_collection_start(o.id), '-infinity'::timestamptz) <= clock_timestamp()
    RETURNING o.id
  )
  SELECT count(*)::integer INTO v_auto_count FROM eligible;

  SELECT * INTO STRICT v_ord FROM public.orders WHERE id = v_auto_eligible_order;
  IF v_auto_count IS DISTINCT FROM 1
     OR v_ord.status IS DISTINCT FROM 'completed'
     OR v_ord.completed_at IS NULL
     OR v_ord.protection_expires_at IS DISTINCT FROM (v_ord.completed_at + interval '72 hours') THEN
    RAISE EXCEPTION 'Auto-completion sweep failed to complete unrelated eligible order cleanly';
  END IF;
  SELECT * INTO STRICT v_ord FROM public.orders WHERE id = v_overdue_auto_preorder;
  IF v_ord.status IS DISTINCT FROM 'handed_over' OR v_ord.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Auto-completion sweep prematurely completed overdue future pre-order food order';
  END IF;

  -- 2B. Historically completed disputed order ([owner-approved case] pattern): authorized release_to_seller restores completed status
  --     while preserving original completed_at, 7d protection_expires_at, and earnings.
  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO STRICT v_hist_dispute FROM public.open_order_dispute_atomic(
    v_historical_order,
    'other',
    'Historical completed pre-order dispute restoration test case.'
  );
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.admin_mark_dispute_under_review_atomic(v_hist_dispute.id);
  PERFORM public.admin_resolve_order_dispute_atomic(
    v_hist_dispute.id,
    'release_to_seller',
    'Verified historical completion and restored seller settlement cleanly.'
  );
  RESET ROLE;

  SELECT * INTO STRICT v_ord FROM public.orders WHERE id = v_historical_order;
  IF v_ord.status IS DISTINCT FROM 'completed'
     OR v_ord.completed_at IS DISTINCT FROM v_hist_completed
     OR v_ord.protection_expires_at IS DISTINCT FROM v_hist_protection
     OR v_ord.subtotal_sen IS DISTINCT FROM 800
     OR v_ord.commission_sen IS DISTINCT FROM 16
     OR v_ord.seller_net_sen IS DISTINCT FROM 784 THEN
    RAISE EXCEPTION 'Historical completed disputed order restoration failed or mutated timestamps/protection/earnings';
  END IF;

  -- 2C. At / after collection start (and after collection ends): PIN reveal, completion & buyer receipt succeed + 72h protection starts
  UPDATE public.order_items
  SET pickup_window_start = clock_timestamp()
  WHERE order_id IN (v_preorder_order, v_handed_over_preorder);

  PERFORM set_config('request.jwt.claim.sub', v_buyer::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_buyer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_pin := public.reveal_order_completion_pin(v_preorder_order, true);
  IF v_pin IS DISTINCT FROM '111222' THEN RAISE EXCEPTION 'Pre-order PIN reveal failed at collection start'; END IF;
  v_pin := public.reveal_order_completion_pin(v_preorder_after_end, true);
  IF v_pin IS DISTINCT FROM '222333' THEN RAISE EXCEPTION 'Pre-order PIN reveal failed after collection end'; END IF;

  SELECT * INTO STRICT v_receipt FROM public.confirm_buyer_order_receipt_atomic(v_handed_over_preorder);
  IF v_receipt.outcome IS DISTINCT FROM 'completed' OR v_receipt.completed_at IS NULL THEN
    RAISE EXCEPTION 'confirm_buyer_order_receipt_atomic failed after collection start: %', v_receipt.outcome;
  END IF;
  RESET ROLE;

  SELECT * INTO STRICT v_ord FROM public.orders WHERE id = v_handed_over_preorder;
  IF v_ord.protection_expires_at IS DISTINCT FROM (v_ord.completed_at + interval '72 hours') THEN
    RAISE EXCEPTION '72-hour protection did not start after valid buyer receipt confirmation';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_seller::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_seller, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO STRICT v_res FROM public.verify_order_pickup_pin_atomic(v_preorder_order, '111222');
  IF v_res.outcome IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'Pre-order completion failed at collection start'; END IF;
  SELECT * INTO STRICT v_res FROM public.verify_order_pickup_pin_atomic(v_preorder_after_end, '222333');
  IF v_res.outcome IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'Pre-order completion failed after collection end'; END IF;

  -- 2D. Ordinary product, Packaged Food, and Service remain unaffected
  SELECT * INTO STRICT v_res FROM public.verify_order_pickup_pin_atomic(v_packaged_order, '333444');
  IF v_res.outcome IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'Packaged food completion regressed'; END IF;
  SELECT * INTO STRICT v_res FROM public.verify_order_pickup_pin_atomic(v_product_order, '444555');
  IF v_res.outcome IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'Product completion regressed'; END IF;
  SELECT * INTO STRICT v_res FROM public.verify_order_pickup_pin_atomic(v_service_order, '555666');
  IF v_res.outcome IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'Service completion regressed'; END IF;
  RESET ROLE;

  SELECT * INTO STRICT v_ord FROM public.orders WHERE id = v_preorder_order;
  IF v_ord.completed_at IS NULL
     OR v_ord.protection_expires_at IS DISTINCT FROM (v_ord.completed_at + interval '72 hours') THEN
    RAISE EXCEPTION '72-hour protection did not start after valid unified pre-order completion';
  END IF;

  RAISE NOTICE 'FOD03_PREORDER_EARLY_COMPLETION_VERIFY_PASSED';
END;
$verify$;

SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
