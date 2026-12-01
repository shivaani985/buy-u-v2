-- Run with psql -X -v ON_ERROR_STOP=1 -f transactional-email.verify.sql
-- against an EMPTY isolated PostgreSQL database. All objects and data roll back.
BEGIN;

CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz);
CREATE TABLE public.profiles (id uuid PRIMARY KEY, display_name text, university_role text);
CREATE TABLE public.admin_users (user_id uuid PRIMARY KEY);
CREATE TABLE public.storefronts (seller_id uuid PRIMARY KEY, shop_name text);
CREATE TABLE public.checkout_sessions (
  id uuid PRIMARY KEY, buyer_id uuid, checkout_code text, status text, payment_status text,
  paid_at timestamptz, verified_at timestamptz, transaction_ref text, bill_url text, provider text,
  combined_subtotal_sen integer, fpx_fee_sen integer, total_paid_sen integer
);
CREATE TABLE public.orders (
  id uuid PRIMARY KEY, buyer_id uuid, seller_id uuid, order_code text, status text, paid_at timestamptz,
  checkout_session_id uuid, collection_area_name text, pickup_scheduled_at timestamptz,
  subtotal_sen integer, fpx_fee_sen integer, commission_sen integer, seller_net_sen integer,
  created_at timestamptz DEFAULT now(), pickup_pin text DEFAULT '123456'
);
CREATE TABLE public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid, title_snapshot text, variant_snapshot jsonb,
  unit_sen integer, quantity integer, is_service boolean, availability_mode text,
  pickup_window_start timestamptz, pickup_window_end timestamptz, food_collection_area_name text, pickup_note text
);
CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid, status text,
  verified_at timestamptz, transaction_ref text, bill_url text, provider text, amount_sen integer
);
CREATE TABLE public.payout_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seller_id uuid, status text, completed_at timestamptz,
  transfer_ref text, withdrawal_code text, amount_sen integer, simulation_mode boolean, provider text, bank_snapshot jsonb
);

-- Existing confirmed accounts must produce no welcome on migration.
INSERT INTO auth.users VALUES
  ('00000000-0000-0000-0000-000000000001','buyer@iluv.ums.edu.my',NULL),
  ('00000000-0000-0000-0000-000000000002','seller1@iluv.ums.edu.my',now()),
  ('00000000-0000-0000-0000-000000000003','seller2@iluv.ums.edu.my',now()),
  ('00000000-0000-0000-0000-000000000004','staff@ums.edu.my',NULL),
  ('00000000-0000-0000-0000-000000000005','admin@ums.edu.my',NULL),
  ('00000000-0000-0000-0000-000000000006','unprovisioned@iluv.ums.edu.my',NULL),
  ('00000000-0000-0000-0000-000000000007','old@ums.edu.my',NULL);
INSERT INTO public.profiles SELECT id, split_part(email,'@',1),
  CASE WHEN email LIKE '%@ums.edu.my' THEN 'staff' ELSE 'student' END
FROM auth.users WHERE email NOT LIKE 'unprovisioned%';
INSERT INTO public.admin_users SELECT id FROM auth.users WHERE email LIKE 'admin%';

CREATE FUNCTION public.is_order_payment_verified(p_id uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = p_id AND o.paid_at IS NOT NULL AND
    ((o.checkout_session_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.checkout_sessions cs
      WHERE cs.id = o.checkout_session_id AND cs.buyer_id = o.buyer_id AND cs.status = 'paid'
        AND cs.payment_status = 'paid' AND cs.paid_at IS NOT NULL))
     OR (o.checkout_session_id IS NULL AND EXISTS (SELECT 1 FROM public.payments p
      WHERE p.order_id = o.id AND p.status = 'paid' AND p.verified_at IS NOT NULL))));
$$;

-- BEGIN EXACT MIGRATION BODY

CREATE SCHEMA buyu_email;
REVOKE ALL ON SCHEMA buyu_email FROM PUBLIC;

-- Owner-approved capture and temporary worker readiness are independent.
CREATE TABLE buyu_email.activation (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled_at timestamptz,
  ready_until timestamptz
);
INSERT INTO buyu_email.activation DEFAULT VALUES;
ALTER TABLE buyu_email.activation ENABLE ROW LEVEL SECURITY;

CREATE TABLE buyu_email.capture_failures (
  source text NOT NULL CHECK (source IN ('users','checkout_sessions','orders','payout_requests')),
  entity_id uuid NOT NULL,
  event_at timestamptz NOT NULL,
  first_failed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0,
  error_code text NOT NULL,
  terminal_at timestamptz,
  PRIMARY KEY (source, entity_id)
);
ALTER TABLE buyu_email.capture_failures ENABLE ROW LEVEL SECURITY;
CREATE INDEX email_capture_failures_due ON buyu_email.capture_failures (next_attempt_at) WHERE terminal_at IS NULL;

CREATE TABLE buyu_email.outbox (
  event_key text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('welcome', 'purchase', 'seller_order', 'withdrawal')),
  recipient text,
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  lease uuid,
  sent_at timestamptz,
  failed_at timestamptz
);
ALTER TABLE buyu_email.outbox ENABLE ROW LEVEL SECURITY;
CREATE INDEX email_outbox_due ON buyu_email.outbox (next_attempt_at)
  WHERE sent_at IS NULL AND failed_at IS NULL;

CREATE FUNCTION buyu_email.enqueue(p_key text, p_kind text, p_user uuid, p_payload jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  INSERT INTO buyu_email.outbox (event_key, kind, recipient, payload)
  SELECT p_key, p_kind, u.email, p_payload || jsonb_build_object('name', p.display_name)
  FROM auth.users u JOIN public.profiles p ON p.id = u.id
  WHERE u.id = p_user AND u.email_confirmed_at IS NOT NULL AND nullif(u.email, '') IS NOT NULL
  ON CONFLICT (event_key) DO NOTHING;
  RETURN FOUND OR EXISTS (SELECT 1 FROM buyu_email.outbox e WHERE e.event_key = p_key);
END;
$$;

CREATE FUNCTION buyu_email.order_snapshot(p_order public.orders)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', p_order.id, 'reference', p_order.order_code,
    'seller', coalesce((SELECT nullif(s.shop_name, '') FROM public.storefronts s WHERE s.seller_id = p_order.seller_id),
                       (SELECT p.display_name FROM public.profiles p WHERE p.id = p_order.seller_id), 'Campus seller'),
    'collection', p_order.collection_area_name, 'pickup_at', p_order.pickup_scheduled_at,
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'name', i.title_snapshot, 'variation', i.variant_snapshot, 'unit', i.unit_sen,
        'quantity', i.quantity, 'service', i.is_service, 'preorder', i.availability_mode = 'pre_order',
        'pickup_start', i.pickup_window_start, 'pickup_end', i.pickup_window_end,
        'pickup_area', i.food_collection_area_name, 'pickup_note', i.pickup_note
      ) ORDER BY i.id)
      FROM public.order_items i WHERE i.order_id = p_order.id
    ), '[]'::jsonb)
  );
$$;

CREATE FUNCTION buyu_email.payment_is_sandbox(p_provider text, p_url text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF lower(p_provider) = 'toyyibpay' THEN
    IF p_url LIKE 'https://dev.toyyibpay.com/%' THEN RETURN true; END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unknown payment environment';
END;
$$;

CREATE FUNCTION buyu_email.enqueue_event(p_source text, p_id uuid, p_event_at timestamptz)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  member record;
  checkout public.checkout_sessions;
  ord public.orders;
  payment public.payments;
  payout public.payout_requests;
  orders_json jsonb;
  buyer_name text;
  sandbox boolean;
  buyer_queued boolean := true;
  queued boolean;
BEGIN
  CASE p_source
  WHEN 'users' THEN
    SELECT p.university_role AS role, lower(u.email) AS email INTO member
    FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
    WHERE u.id = p_id AND u.email_confirmed_at = p_event_at
      AND (lower(u.email) LIKE '%@iluv.ums.edu.my' OR lower(u.email) LIKE '%@ums.edu.my')
      AND NOT EXISTS (SELECT 1 FROM public.admin_users a WHERE a.user_id = u.id);
    IF NOT FOUND THEN RETURN 'excluded'; END IF;
    IF member.role IS NULL THEN RETURN 'retry'; END IF;
    IF NOT ((member.role = 'student' AND member.email LIKE '%@iluv.ums.edu.my')
      OR (member.role = 'staff' AND member.email LIKE '%@ums.edu.my')) THEN RETURN 'excluded'; END IF;
    queued := buyu_email.enqueue('welcome/' || p_id, 'welcome', p_id, jsonb_build_object('staff', member.role = 'staff'));
  WHEN 'checkout_sessions' THEN
    SELECT * INTO checkout FROM public.checkout_sessions cs
    WHERE cs.id = p_id AND cs.status = 'paid' AND cs.payment_status = 'paid'
      AND cs.paid_at = p_event_at AND cs.verified_at IS NOT NULL AND nullif(btrim(cs.transaction_ref), '') IS NOT NULL;
    IF NOT FOUND THEN RETURN 'excluded'; END IF;
    SELECT jsonb_agg(buyu_email.order_snapshot(o) ORDER BY o.id) INTO orders_json
    FROM public.orders o WHERE o.checkout_session_id = p_id
    HAVING bool_and(o.buyer_id = checkout.buyer_id AND public.is_order_payment_verified(o.id));
    IF orders_json IS NULL THEN RETURN 'excluded'; END IF;
    queued := buyu_email.enqueue('purchase/checkout/' || p_id, 'purchase', checkout.buyer_id,
      jsonb_build_object('reference', checkout.checkout_code, 'paid_at', checkout.verified_at,
        'sandbox', buyu_email.payment_is_sandbox(checkout.provider, checkout.bill_url), 'provider', checkout.provider,
        'subtotal', checkout.combined_subtotal_sen, 'fee', checkout.fpx_fee_sen,
        'total', checkout.total_paid_sen, 'orders', orders_json));
  WHEN 'orders' THEN
    SELECT * INTO ord FROM public.orders o WHERE o.id = p_id AND o.paid_at = p_event_at
      AND o.status IN ('paid','ready_for_pickup','handed_over','completed') AND public.is_order_payment_verified(o.id);
    IF NOT FOUND THEN RETURN 'excluded'; END IF;
    IF ord.checkout_session_id IS NOT NULL THEN
      SELECT * INTO checkout FROM public.checkout_sessions cs WHERE cs.id = ord.checkout_session_id
        AND cs.buyer_id = ord.buyer_id AND cs.status = 'paid' AND cs.payment_status = 'paid'
        AND cs.paid_at IS NOT NULL AND cs.verified_at IS NOT NULL AND nullif(btrim(cs.transaction_ref), '') IS NOT NULL;
      IF NOT FOUND THEN RETURN 'excluded'; END IF;
      sandbox := buyu_email.payment_is_sandbox(checkout.provider, checkout.bill_url);
    ELSE
      SELECT * INTO payment FROM public.payments p WHERE p.order_id = p_id AND p.status = 'paid'
        AND p.verified_at IS NOT NULL AND nullif(btrim(p.transaction_ref), '') IS NOT NULL;
      IF NOT FOUND THEN RETURN 'excluded'; END IF;
      sandbox := buyu_email.payment_is_sandbox(payment.provider, payment.bill_url);
      buyer_queued := buyu_email.enqueue('purchase/legacy/' || payment.id, 'purchase', ord.buyer_id,
        jsonb_build_object('reference', ord.order_code, 'paid_at', payment.verified_at,
          'sandbox', sandbox, 'provider', payment.provider, 'subtotal', ord.subtotal_sen,
          'fee', ord.fpx_fee_sen, 'total', payment.amount_sen,
          'orders', jsonb_build_array(buyu_email.order_snapshot(ord))));
    END IF;
    SELECT p.display_name INTO buyer_name FROM public.profiles p WHERE p.id = ord.buyer_id;
    queued := buyu_email.enqueue('seller_order/' || p_id, 'seller_order', ord.seller_id,
      jsonb_build_object('buyer', buyer_name, 'sandbox', sandbox, 'ordered_at', ord.created_at,
        'order', buyu_email.order_snapshot(ord), 'gross', ord.subtotal_sen,
        'commission', ord.commission_sen, 'net', ord.seller_net_sen));
    queued := buyer_queued AND queued;
  WHEN 'payout_requests' THEN
    SELECT * INTO payout FROM public.payout_requests pr WHERE pr.id = p_id AND pr.status = 'paid'
      AND pr.completed_at = p_event_at AND nullif(btrim(pr.transfer_ref), '') IS NOT NULL;
    IF NOT FOUND THEN RETURN 'excluded'; END IF;
    queued := buyu_email.enqueue('withdrawal/' || p_id, 'withdrawal', payout.seller_id,
      jsonb_build_object('reference', payout.withdrawal_code, 'completed_at', payout.completed_at,
        'total', payout.amount_sen, 'fee', 0, 'simulated', payout.simulation_mode OR payout.provider = 'simulated_bank',
        'bank', payout.bank_snapshot->>'bank_name',
        'last4', substring(payout.bank_snapshot->>'account_number_last4' FROM '^[0-9]{4}$'),
        'transfer_ref', payout.transfer_ref));
  END CASE;
  RETURN CASE WHEN queued THEN 'queued' ELSE 'retry' END;
END;
$$;

CREATE FUNCTION buyu_email.capture_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  event_at timestamptz;
  failure_code text;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'users' THEN event_at := NEW.email_confirmed_at;
    WHEN 'payout_requests' THEN event_at := NEW.completed_at;
    ELSE event_at := NEW.paid_at;
  END CASE;
  IF NOT EXISTS (SELECT 1 FROM buyu_email.activation a WHERE event_at >= a.enabled_at) THEN RETURN NEW; END IF;
  BEGIN
    IF buyu_email.enqueue_event(TG_TABLE_NAME, NEW.id, event_at) = 'retry' THEN
      failure_code := 'ENQUEUE_NOT_READY';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    failure_code := SQLSTATE;
  END;
  IF failure_code IS NOT NULL THEN
    BEGIN
      INSERT INTO buyu_email.capture_failures (source, entity_id, event_at, error_code)
      VALUES (TG_TABLE_NAME, NEW.id, event_at, failure_code)
      ON CONFLICT (source, entity_id) DO NOTHING;
      RAISE WARNING 'Buy-U email capture deferred for % (%)', TG_TABLE_NAME, failure_code;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Buy-U email capture and recovery write both failed for %/% (%/%)',
        TG_TABLE_NAME, NEW.id, failure_code, SQLSTATE;
    END;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Buy-U email capture could not check eligibility for %/% (%)', TG_TABLE_NAME, NEW.id, SQLSTATE;
  RETURN NEW;
END;
$$;

-- Deferred capture sees verified legacy payment rows and all unified child orders.
CREATE CONSTRAINT TRIGGER trg_queue_welcome_email AFTER UPDATE ON auth.users
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL)
EXECUTE FUNCTION buyu_email.capture_event();

CREATE CONSTRAINT TRIGGER trg_queue_checkout_email AFTER UPDATE ON public.checkout_sessions
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (OLD.status = 'pending_payment' AND NEW.status = 'paid' AND NEW.payment_status = 'paid'
      AND NEW.paid_at IS NOT NULL AND NEW.verified_at IS NOT NULL AND nullif(btrim(NEW.transaction_ref), '') IS NOT NULL)
EXECUTE FUNCTION buyu_email.capture_event();

CREATE CONSTRAINT TRIGGER trg_queue_seller_order_email AFTER UPDATE ON public.orders
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (OLD.status = 'pending_payment' AND NEW.status = 'paid' AND NEW.paid_at IS NOT NULL)
EXECUTE FUNCTION buyu_email.capture_event();

CREATE CONSTRAINT TRIGGER trg_queue_withdrawal_email AFTER UPDATE ON public.payout_requests
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM 'paid' AND NEW.status = 'paid'
      AND NEW.completed_at IS NOT NULL AND nullif(btrim(NEW.transfer_ref), '') IS NOT NULL)
EXECUTE FUNCTION buyu_email.capture_event();

CREATE FUNCTION buyu_email.recover_capture_failures()
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  job buyu_email.capture_failures;
  outcome text;
  failure_code text;
BEGIN
  UPDATE buyu_email.capture_failures f SET terminal_at = clock_timestamp()
  WHERE f.terminal_at IS NULL AND f.first_failed_at <= clock_timestamp() - interval '23 hours';
  FOR job IN SELECT f.* FROM buyu_email.capture_failures f
    WHERE f.terminal_at IS NULL AND f.next_attempt_at <= clock_timestamp()
    ORDER BY f.next_attempt_at, f.source, f.entity_id LIMIT 10 FOR UPDATE SKIP LOCKED
  LOOP
    failure_code := 'ENQUEUE_NOT_READY';
    BEGIN
      outcome := buyu_email.enqueue_event(job.source, job.entity_id, job.event_at);
    EXCEPTION WHEN OTHERS THEN
      outcome := 'retry';
      failure_code := SQLSTATE;
    END;
    IF outcome = 'queued' THEN
      DELETE FROM buyu_email.capture_failures WHERE source = job.source AND entity_id = job.entity_id;
    ELSIF outcome = 'excluded' THEN
      UPDATE buyu_email.capture_failures SET terminal_at = clock_timestamp(), error_code = 'EVENT_INELIGIBLE'
      WHERE source = job.source AND entity_id = job.entity_id;
    ELSE
      UPDATE buyu_email.capture_failures SET attempts = job.attempts + 1, error_code = failure_code,
        next_attempt_at = clock_timestamp() + (job.attempts + 1) * interval '5 minutes',
        terminal_at = CASE WHEN job.attempts >= 4 THEN clock_timestamp() END
      WHERE source = job.source AND entity_id = job.entity_id;
    END IF;
  END LOOP;
END;
$$;

CREATE FUNCTION public.claim_transactional_emails()
RETURNS TABLE (event_key text, kind text, recipient text, payload jsonb, lease uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE buyu_email.outbox e SET failed_at = now(), lease = NULL, recipient = NULL, payload = NULL
  WHERE e.sent_at IS NULL AND e.failed_at IS NULL AND e.next_attempt_at <= now()
    AND (e.attempts >= 5 OR e.created_at <= now() - interval '23 hours');

  IF NOT EXISTS (SELECT 1 FROM buyu_email.activation a
    WHERE a.enabled_at <= clock_timestamp() AND a.ready_until > clock_timestamp()) THEN RETURN; END IF;
  PERFORM buyu_email.recover_capture_failures();
  RETURN QUERY
    WITH due AS (
      SELECT e.event_key FROM buyu_email.outbox e
      WHERE e.sent_at IS NULL AND e.failed_at IS NULL AND e.next_attempt_at <= now()
        AND e.created_at > now() - interval '23 hours' AND e.attempts < 5
      ORDER BY e.next_attempt_at, e.event_key LIMIT 10 FOR UPDATE SKIP LOCKED
    )
    UPDATE buyu_email.outbox e
    SET attempts = e.attempts + 1, lease = gen_random_uuid(), next_attempt_at = now() + interval '5 minutes'
    FROM due WHERE e.event_key = due.event_key
    RETURNING e.event_key, e.kind, e.recipient, e.payload, e.lease;
END;
$$;

CREATE FUNCTION public.finish_transactional_email(p_key text, p_lease uuid, p_sent boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE buyu_email.outbox e SET
    sent_at = CASE WHEN p_sent THEN now() END,
    failed_at = CASE WHEN NOT p_sent AND e.attempts >= 5 THEN now() END,
    next_attempt_at = now() + e.attempts * interval '5 minutes',
    recipient = CASE WHEN NOT p_sent AND e.attempts < 5 THEN e.recipient END,
    payload = CASE WHEN NOT p_sent AND e.attempts < 5 THEN e.payload END,
    lease = NULL
  WHERE e.event_key = p_key AND e.lease = p_lease AND e.next_attempt_at > clock_timestamp()
    AND e.sent_at IS NULL AND e.failed_at IS NULL;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA buyu_email FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_transactional_emails(), public.finish_transactional_email(text, uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_transactional_emails(), public.finish_transactional_email(text, uuid, boolean)
  TO service_role;

-- END EXACT MIGRATION BODY

-- Confirm one account while capture is disabled, then enable and prove no backfill.
UPDATE buyu_email.activation SET ready_until = clock_timestamp() + interval '10 minutes';
UPDATE auth.users SET email_confirmed_at = now() WHERE email LIKE 'old%';
SET CONSTRAINTS auth.trg_queue_welcome_email IMMEDIATE;
SET CONSTRAINTS auth.trg_queue_welcome_email DEFERRED;
UPDATE buyu_email.activation SET enabled_at = now(), ready_until = clock_timestamp() - interval '1 minute';

UPDATE auth.users SET email_confirmed_at = now() WHERE email_confirmed_at IS NULL AND email NOT LIKE 'unprovisioned%';
UPDATE auth.users SET email_confirmed_at = now() WHERE email LIKE 'buyer%';
INSERT INTO public.checkout_sessions VALUES
  ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','CHK-TEST','pending_payment',
   'pending',NULL,NULL,NULL,'https://dev.toyyibpay.com/test','toyyibpay',3500,100,3600);
INSERT INTO public.orders (id, buyer_id, seller_id, order_code, status, checkout_session_id, subtotal_sen, fpx_fee_sen, commission_sen, seller_net_sen)
VALUES
  ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','ORD-ONE','pending_payment','00000000-0000-0000-0000-000000000010',2000,0,40,1960),
  ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','ORD-TWO','pending_payment','00000000-0000-0000-0000-000000000010',1500,0,30,1470),
  ('00000000-0000-0000-0000-000000000013','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','ORD-LEGACY','pending_payment',NULL,2000,100,40,1960),
  ('00000000-0000-0000-0000-000000000014','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','ORD-UNVERIFIED','pending_payment',NULL,2000,100,40,1960);
INSERT INTO public.order_items (order_id,title_snapshot,variant_snapshot,unit_sen,quantity,is_service,availability_mode,pickup_window_start,pickup_window_end,food_collection_area_name)
SELECT id, CASE order_code WHEN 'ORD-TWO' THEN 'Poster Design' ELSE 'Doughnuts' END, '{"Flavour":"Vanilla"}',
  CASE order_code WHEN 'ORD-TWO' THEN 1500 ELSE 1000 END,
  CASE order_code WHEN 'ORD-TWO' THEN 1 ELSE 2 END, order_code = 'ORD-TWO',
  CASE order_code WHEN 'ORD-TWO' THEN NULL ELSE 'pre_order' END, now(), now() + interval '1 hour', 'Campus'
FROM public.orders;
INSERT INTO public.payments (order_id,status,bill_url,provider,amount_sen)
SELECT id,'pending','https://dev.toyyibpay.com/test','toyyibpay',2100
FROM public.orders WHERE checkout_session_id IS NULL;

-- Match production statement order. Unified verifies the parent first, legacy the order first.
UPDATE public.checkout_sessions SET status = 'paid',payment_status = 'paid',paid_at = now(),verified_at = now(),transaction_ref = 'test-checkout';
UPDATE public.orders SET status = 'paid',paid_at = now();
UPDATE public.payments p SET status = 'paid',verified_at = now(),transaction_ref = 'test-legacy'
WHERE p.order_id = '00000000-0000-0000-0000-000000000013';
UPDATE public.payments SET status = 'late_payment_review' WHERE verified_at IS NULL;
UPDATE public.checkout_sessions SET status = 'paid';

INSERT INTO public.payout_requests (seller_id,status,withdrawal_code,amount_sen,simulation_mode,provider,bank_snapshot)
SELECT id,'processing','WDR-' || RIGHT(id::text,1),500,true,'simulated_bank',
  '{"bank_name":"Fixture Bank","account_number_last4":"1234","account_number_encrypted":"must-not-appear"}'
FROM public.profiles WHERE display_name LIKE 'seller%';
UPDATE public.payout_requests SET status = 'paid',completed_at = now(),transfer_ref = 'SIM-PAID' WHERE withdrawal_code = 'WDR-2';
UPDATE public.payout_requests SET status = 'reconciliation_required' WHERE withdrawal_code = 'WDR-3';
SET CONSTRAINTS ALL IMMEDIATE;

DO $$
BEGIN
  IF (SELECT count(*) FROM buyu_email.outbox) <> 8
    OR EXISTS (SELECT 1 FROM buyu_email.capture_failures)
    OR EXISTS (SELECT 1 FROM public.claim_transactional_emails()) THEN
    RAISE EXCEPTION 'Downtime must retain eligible events without claiming or journaling excluded accounts';
  END IF;
END;
$$;
UPDATE buyu_email.activation SET ready_until = clock_timestamp() + interval '10 minutes';

DO $$
DECLARE
  job record;
  new_lease uuid;
BEGIN
  IF (SELECT count(*) FROM buyu_email.outbox) <> 8
      OR (SELECT count(*) FROM buyu_email.outbox WHERE kind='welcome') <> 2
      OR NOT EXISTS (SELECT 1 FROM buyu_email.outbox WHERE kind='welcome' AND payload->>'staff' = 'true')
      OR NOT EXISTS (SELECT 1 FROM buyu_email.outbox WHERE kind='welcome' AND payload->>'staff' = 'false')
      OR NOT EXISTS (SELECT 1 FROM buyu_email.outbox WHERE event_key LIKE 'purchase/checkout/%'
                     AND payload->>'total' = '3600' AND payload->>'fee' = '100'
                     AND jsonb_array_length(payload->'orders') = 2
                     AND payload->'orders'->0->'items'->0->>'preorder' = 'true'
                     AND payload->'orders'->0->'items'->0->>'pickup_start' IS NOT NULL
                     AND payload->'orders'->0->'items'->0->>'pickup_end' IS NOT NULL
                     AND payload->'orders'->0->'items'->0->>'pickup_area' = 'Campus')
      OR NOT EXISTS (SELECT 1 FROM buyu_email.outbox WHERE event_key LIKE 'purchase/legacy/%')
      OR NOT EXISTS (SELECT 1 FROM buyu_email.outbox WHERE kind='seller_order'
                     AND recipient LIKE 'seller2%' AND payload->'order'->>'reference' = 'ORD-TWO'
                     AND payload->'order'->'items'->0->>'service' = 'true')
      OR NOT EXISTS (SELECT 1 FROM buyu_email.outbox WHERE kind='withdrawal' AND payload->>'last4' = '1234')
      OR EXISTS (SELECT 1 FROM buyu_email.outbox WHERE payload::text ~ 'must-not-appear|pickup_pin|ORD-UNVERIFIED')
      OR has_function_privilege('authenticated','public.claim_transactional_emails()','EXECUTE')
      OR has_function_privilege('anon','public.finish_transactional_email(text,uuid,boolean)','EXECUTE')
      OR NOT has_function_privilege('service_role','public.claim_transactional_emails()','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected notifications, payload or permissions';
  END IF;

  PERFORM buyu_email.enqueue('welcome/00000000-0000-0000-0000-000000000001', 'welcome',
    '00000000-0000-0000-0000-000000000001', '{}');
  CREATE TEMPORARY TABLE claimed AS SELECT * FROM public.claim_transactional_emails();
  IF (SELECT count(*) FROM claimed) <> 8 OR EXISTS (SELECT 1 FROM public.claim_transactional_emails()) THEN
    RAISE EXCEPTION 'Claims must be unique while leased';
  END IF;
  SELECT * INTO job FROM claimed LIMIT 1;
  IF NOT public.finish_transactional_email(job.event_key, job.lease, false)
    OR public.finish_transactional_email(job.event_key, job.lease, true) THEN
    RAISE EXCEPTION 'Failure or stale lease acknowledgement is incorrect';
  END IF;
  UPDATE buyu_email.outbox SET next_attempt_at = now() WHERE event_key = job.event_key;
  SELECT e.lease INTO new_lease FROM public.claim_transactional_emails() e WHERE e.event_key = job.event_key;
  IF new_lease IS NULL OR new_lease = job.lease THEN
    RAISE EXCEPTION 'Retry lease incorrect';
  END IF;
  IF NOT public.finish_transactional_email(job.event_key, new_lease, true) THEN
    RAISE EXCEPTION 'Retry could not be acknowledged';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM buyu_email.outbox WHERE event_key = job.event_key AND payload IS NULL AND sent_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Successful delivery record incorrect';
  END IF;
  SELECT * INTO job FROM claimed WHERE event_key <> job.event_key LIMIT 1;
  UPDATE buyu_email.outbox SET next_attempt_at = now() WHERE event_key = job.event_key;
  IF public.finish_transactional_email(job.event_key, job.lease, true) THEN
    RAISE EXCEPTION 'Expired lease was allowed to acknowledge';
  END IF;
  SELECT e.lease INTO STRICT new_lease FROM public.claim_transactional_emails() e WHERE e.event_key = job.event_key;
  UPDATE buyu_email.outbox SET attempts = 5 WHERE event_key = job.event_key;
  PERFORM public.finish_transactional_email(job.event_key, new_lease, false);
  IF NOT EXISTS (SELECT 1 FROM buyu_email.outbox WHERE event_key = job.event_key AND failed_at IS NOT NULL
    AND recipient IS NULL AND payload IS NULL) THEN
    RAISE EXCEPTION 'Retry limit was not enforced';
  END IF;
END;
$$;

ALTER TABLE buyu_email.outbox ADD CONSTRAINT test_email_enqueue_failure CHECK (recipient NOT LIKE 'seller2%') NOT VALID;
UPDATE public.payout_requests SET status = 'paid', completed_at = now(), transfer_ref = 'SIM-RECOVERY'
WHERE withdrawal_code = 'WDR-3';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.payout_requests WHERE withdrawal_code = 'WDR-3' AND status = 'paid')
     OR EXISTS (SELECT 1 FROM buyu_email.outbox WHERE payload->>'reference' = 'WDR-3')
     OR NOT EXISTS (SELECT 1 FROM buyu_email.capture_failures WHERE source = 'payout_requests' AND error_code = '23514') THEN
    RAISE EXCEPTION 'Injected outbox failure interrupted financial finalization';
  END IF;
END;
$$;
ALTER TABLE buyu_email.outbox DROP CONSTRAINT test_email_enqueue_failure;
DO $$
BEGIN
  IF (SELECT count(*) FROM public.claim_transactional_emails() WHERE kind = 'withdrawal' AND payload->>'reference' = 'WDR-3') <> 1 THEN
    RAISE EXCEPTION 'Failed capture did not recover';
  END IF;
  IF EXISTS (SELECT 1 FROM buyu_email.capture_failures)
    OR EXISTS (SELECT 1 FROM public.claim_transactional_emails()) THEN
    RAISE EXCEPTION 'Recovery left a marker or duplicated a claim';
  END IF;
  BEGIN
    PERFORM buyu_email.payment_is_sandbox('toyyibpay', 'https://unknown.example/test');
    RAISE EXCEPTION 'Unknown environment was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END;
$$;

UPDATE auth.users SET email_confirmed_at = now() WHERE email LIKE 'unprovisioned%';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.claim_transactional_emails()) THEN
    RAISE EXCEPTION 'Unprovisioned recipient was claimed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM buyu_email.capture_failures
    WHERE source = 'users' AND entity_id = '00000000-0000-0000-0000-000000000006'
      AND error_code = 'ENQUEUE_NOT_READY' AND attempts = 1 AND terminal_at IS NULL) THEN
    RAISE EXCEPTION 'Eligible no-insert outcome did not enter bounded recovery';
  END IF;
END;
$$;
INSERT INTO public.profiles VALUES ('00000000-0000-0000-0000-000000000006','Recovered member','student');
UPDATE buyu_email.capture_failures SET next_attempt_at = clock_timestamp()
WHERE source = 'users' AND entity_id = '00000000-0000-0000-0000-000000000006';
DO $$
BEGIN
  IF (SELECT count(*) FROM public.claim_transactional_emails()
    WHERE event_key = 'welcome/00000000-0000-0000-0000-000000000006') <> 1 THEN
    RAISE EXCEPTION 'Provisioned recipient did not recover';
  END IF;
  IF EXISTS (SELECT 1 FROM buyu_email.capture_failures)
    OR EXISTS (SELECT 1 FROM public.claim_transactional_emails()) THEN
    RAISE EXCEPTION 'Recovered recipient left a marker or duplicate claim';
  END IF;
END;
$$;
ROLLBACK;
