-- Paste and run this entire file in Supabase SQL Editor as one batch.
-- Requires the existing Buy-U baseline and Phase I-B / student registration.
-- Run before installing the email migration. Expect locks until ROLLBACK.
-- Generates SQL-only synthetic events. No Auth API, gateway, sender or cron calls.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '45s';

DO $$
BEGIN
  IF to_regnamespace('buyu_email') IS NOT NULL THEN
    RAISE EXCEPTION 'Verifier requires an environment without the email migration';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE NOT t.tgisinternal AND t.tgenabled IN ('O','A')
      AND ((n.nspname = 'auth' AND c.relname = 'users') OR
        (n.nspname = 'public' AND c.relname IN ('profiles','admin_users','notifications','listings','order_items',
          'checkout_sessions','orders','payments','cart_items','seller_payout_accounts','financial_execution_attempts',
          'payout_allocations','payout_requests')))
      AND (p.pronamespace = to_regnamespace('supabase_functions')
        OR p.prosrc ~* '(net\.|http_|cron\.|pg_notify|send_email)')
  ) THEN
    RAISE EXCEPTION 'Outbound trigger detected. Review first and do not run this verifier here.';
  END IF;
END;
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

DO $verify$
DECLARE
  nonce text := left(replace(gen_random_uuid()::text,'-',''),10);
  buyer uuid := gen_random_uuid();
  seller_a uuid := gen_random_uuid();
  seller_b uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  old_user uuid := gen_random_uuid();
  product uuid := gen_random_uuid();
  food uuid := gen_random_uuid();
  preorder_myt_date date := (clock_timestamp() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + 1;
  service uuid := gen_random_uuid();
  legacy_product uuid := gen_random_uuid();
  legacy_order uuid := gen_random_uuid();
  cat_product text;
  cat_service text;
  area public.collection_areas.id%TYPE;
  cart_ids uuid[];
  checkout_id uuid;
  total_sen integer;
  bill text;
  scenario text;
  outcome text;
  pin text;
  completed_order record;
  payout record;
  provider_recorded boolean;
  job record;
  fresh_lease uuid;
  rejected_checkout_ids uuid[] := '{}';
  multi_checkout uuid;
BEGIN
  SELECT id INTO STRICT cat_product FROM public.categories WHERE active AND kind='product' ORDER BY id LIMIT 1;
  SELECT id INTO STRICT cat_service FROM public.categories WHERE active AND kind='service' ORDER BY id LIMIT 1;
  SELECT id INTO STRICT area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;

  INSERT INTO auth.users (id,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,aud,role,created_at,updated_at)
  SELECT uid, prefix || nonce || suffix, 'unused-sql-fixture', app_meta,
    jsonb_build_object('display_name',prefix,'full_name','PRIVATE-FIXTURE-NAME','faculty',faculty,'matric_number',matric),
    'authenticated','authenticated',now(),now()
  FROM (VALUES
    (buyer,'emailbuyer','@ums.edu.my','{}'::jsonb,NULL,NULL),
    (seller_a,'emailsellera','@iluv.ums.edu.my','{}'::jsonb,'FKI','eA' || nonce),
    (seller_b,'emailsellerb','@iluv.ums.edu.my','{}'::jsonb,'FKAL','eB' || nonce),
    (admin_id,'emailadmin','@ums.edu.my','{"is_admin":true}'::jsonb,NULL,NULL),
    (old_user,'emailold','@ums.edu.my','{}'::jsonb,NULL,NULL)
  ) f(uid,prefix,suffix,app_meta,faculty,matric);
  IF (SELECT count(*) FROM public.profiles WHERE (id= seller_a AND faculty='FKI' OR id=seller_b AND faculty='FKAL')
      AND matric_number IS NULL) <> 2 THEN
    RAISE EXCEPTION 'Student provisioning or unverified matric rule failed';
  END IF;
  UPDATE auth.users SET email_confirmed_at=now()-interval '1 second' WHERE id=old_user;
  SET CONSTRAINTS auth.trg_queue_welcome_email IMMEDIATE;
  SET CONSTRAINTS auth.trg_queue_welcome_email DEFERRED;
  UPDATE buyu_email.activation SET enabled_at=now(), ready_until=clock_timestamp()-interval '1 minute';
  UPDATE auth.users SET email_confirmed_at=now() WHERE id IN (buyer,seller_a,seller_b,admin_id);
  SET CONSTRAINTS auth.trg_queue_welcome_email IMMEDIATE;
  IF (SELECT count(*) FROM public.profiles WHERE (id=seller_a AND faculty='FKI' AND matric_number=upper('eA'||nonce))
      OR (id=seller_b AND faculty='FKAL' AND matric_number=upper('eB'||nonce))) <> 2
    OR (SELECT count(*) FROM buyu_email.outbox WHERE kind='welcome') <> 3
    OR EXISTS (SELECT 1 FROM buyu_email.capture_failures)
    OR EXISTS (SELECT 1 FROM public.claim_transactional_emails())
    OR NOT EXISTS (SELECT 1 FROM buyu_email.outbox WHERE event_key='welcome/'||buyer AND payload->>'staff'='true') THEN
    RAISE EXCEPTION 'Email confirmation, downtime capture, admin exclusion or no-backfill rule failed';
  END IF;
  UPDATE buyu_email.activation SET ready_until=clock_timestamp()+interval '5 minutes';
  UPDATE public.profiles SET status='active' WHERE id IN (buyer,seller_a,seller_b,admin_id);

  INSERT INTO public.listings (id,seller_id,title,description,kind,category_id,collection_area_id,price_sen,quantity,
    reserved_quantity,image_paths,rules_acknowledged,status,published_at)
  SELECT id,seller_a,title,'Synthetic held campus product fixture.','business',cat_product,area,1000,12,reserved,
    ARRAY[seller_a::text || '/fixture.jpg'],true,'published',now()
  FROM (VALUES (product,'Email physical',0),(legacy_product,'Email legacy',1)) f(id,title,reserved);
  INSERT INTO public.listings (id,seller_id,title,description,kind,is_food,category_id,collection_area_id,price_sen,quantity,
    availability_mode,preorder_close_at,pickup_window_start,pickup_window_end,packaged_food_acknowledged,
    image_paths,rules_acknowledged,status,published_at)
  VALUES (food,seller_a,'Email preorder','Synthetic food collection fixture.','business',true,cat_product,area,600,5,
    'pre_order',
    (preorder_myt_date + time '09:00') AT TIME ZONE 'Asia/Kuala_Lumpur',
    (preorder_myt_date + time '10:00') AT TIME ZONE 'Asia/Kuala_Lumpur',
    (preorder_myt_date + time '11:00') AT TIME ZONE 'Asia/Kuala_Lumpur',false,
    ARRAY[seller_a::text || '/fixture.jpg'],true,'published',now());
  INSERT INTO public.listings (id,seller_id,title,description,kind,category_id,collection_area_id,price_sen,quantity,
    accepting_requests,service_mode,image_paths,rules_acknowledged,status,published_at)
  VALUES (service,seller_b,'Email fixed service','Synthetic remote designer fixture.','service',cat_service,area,1500,1,
    true,'remote',ARRAY[seller_b::text || '/fixture.jpg'],true,'published',now());

  FOREACH scenario IN ARRAY ARRAY['single','multi','failed','cancelled','expired','late'] LOOP
    PERFORM set_config('request.jwt.claim.sub',buyer::text,true);
    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    PERFORM set_config('request.jwt.claims',json_build_object('sub',buyer,'role','authenticated')::text,true);
    SET LOCAL ROLE authenticated;
    WITH added AS (
      INSERT INTO public.cart_items (user_id,listing_id,quantity)
      SELECT buyer,fixture_id,1 FROM unnest(CASE WHEN scenario='multi'
        THEN ARRAY[food,service] ELSE ARRAY[product] END) AS f(fixture_id)
      RETURNING id
    ) SELECT array_agg(id) INTO cart_ids FROM added;
    SELECT t.id INTO STRICT checkout_id FROM public.create_cart_checkout_atomic('email-'||scenario||nonce,NULL,cart_ids) t;
    RESET ROLE;
    PERFORM set_config('request.jwt.claim.role','service_role',true);
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    bill := 'email-'||scenario||nonce;
    UPDATE public.checkout_sessions SET bill_creation_state='ready',bill_code=bill,bill_url='https://dev.toyyibpay.com/'||bill
    WHERE id=checkout_id RETURNING total_paid_sen INTO STRICT total_sen;
    IF scenario = 'cancelled' THEN
      SET LOCAL ROLE service_role;
      -- This generated bill is synthetic. First prove that missing evidence is rejected.
      BEGIN
        PERFORM 1 FROM public.cancel_unpaid_order_or_checkout_atomic(buyer,checkout_id,NULL,bill,NULL::timestamptz);
        RAISE EXCEPTION 'Cancellation accepted without synthetic nonpayment evidence';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'NONPAYMENT_NOT_CONCLUSIVE' THEN RAISE; END IF;
      END;
      -- A fresh timestamp stands in for authoritative nonpayment of this fixture only.
      SELECT t.outcome INTO STRICT outcome
      FROM public.cancel_unpaid_order_or_checkout_atomic(buyer,checkout_id,NULL,bill,clock_timestamp()) t;
      RESET ROLE;
      IF outcome IS DISTINCT FROM 'cancelled' OR NOT EXISTS (SELECT 1 FROM public.checkout_sessions WHERE id=checkout_id AND status='cancelled') THEN
        RAISE EXCEPTION 'Cancellation fixture failed (%)', outcome;
      END IF;
    ELSIF scenario = 'failed' THEN
      SET LOCAL ROLE service_role;
      PERFORM public.mark_checkout_payment_failed_atomic(checkout_id,bill,'{}');
      RESET ROLE;
      IF NOT EXISTS (SELECT 1 FROM public.checkout_sessions WHERE id=checkout_id AND payment_status='failed') THEN
        RAISE EXCEPTION 'Payment failure fixture failed';
      END IF;
    ELSE
      IF scenario = 'expired' THEN
        -- Model a persisted expiry on this fixture only. The global cleanup RPC touches real rows.
        UPDATE public.orders SET status='expired' WHERE checkout_session_id=checkout_id;
        UPDATE public.checkout_sessions SET status='expired',payment_status='expired',payment_deadline=now()-interval '1 minute'
        WHERE id=checkout_id;
      ELSIF scenario = 'late' THEN
        UPDATE public.checkout_sessions SET payment_deadline=now()-interval '1 minute' WHERE id=checkout_id;
      END IF;
      SET LOCAL ROLE service_role;
      outcome := public.confirm_checkout_payment_atomic(checkout_id,bill,bill||'-tx',total_sen,'{"synthetic":true}');
      IF scenario IN ('expired','late') THEN
        IF outcome IS DISTINCT FROM 'late_payment_reconciliation' THEN RAISE EXCEPTION 'Late payment fixture failed (%)', outcome; END IF;
      ELSIF outcome IS DISTINCT FROM 'confirmed_paid'
        OR public.confirm_checkout_payment_atomic(checkout_id,bill,bill||'-tx',total_sen,'{"synthetic":true}') IS DISTINCT FROM 'already_paid' THEN
        RAISE EXCEPTION 'Unified payment or duplicate callback failed (%)', outcome;
      END IF;
      RESET ROLE;
    END IF;
    IF scenario='multi' THEN multi_checkout := checkout_id; END IF;
    IF scenario IN ('failed','cancelled','expired','late') THEN rejected_checkout_ids := array_append(rejected_checkout_ids,checkout_id); END IF;
  END LOOP;

  -- Seed only a pending legacy reservation. The existing RPC supplies paid proof and consumes stock.
  INSERT INTO public.orders (id,order_code,buyer_id,seller_id,source,subtotal_sen,fpx_fee_sen,total_paid_sen,
    commission_sen,seller_net_sen,status,payment_deadline)
  VALUES (legacy_order,'TE-'||nonce,buyer,seller_a,'cart',1000,100,1100,20,980,'pending_payment',now()+interval '15 minutes');
  INSERT INTO public.order_items (order_id,listing_id,title_snapshot,unit_sen,quantity)
  VALUES (legacy_order,legacy_product,'Email legacy',1000,1);
  bill := 'email-legacy'||nonce;
  INSERT INTO public.payments (order_id,provider,bill_code,bill_url,bill_creation_state,amount_sen,status)
  VALUES (legacy_order,'toyyibpay',bill,'https://dev.toyyibpay.com/'||bill,'ready',1100,'pending');
  SET LOCAL ROLE service_role;
  IF public.confirm_order_payment_atomic(legacy_order,bill,bill||'-tx',1100,'{"synthetic":true}')
      IS DISTINCT FROM 'confirmed_paid'
    OR public.confirm_order_payment_atomic(legacy_order,bill,bill||'-tx',1100,'{"synthetic":true}')
      IS DISTINCT FROM 'already_paid' THEN
    RAISE EXCEPTION 'Legacy confirmation or callback replay failed';
  END IF;
  RESET ROLE;
  SET CONSTRAINTS ALL IMMEDIATE;

  IF (SELECT count(*) FROM buyu_email.outbox WHERE kind='purchase') <> 3
    OR (SELECT count(*) FROM buyu_email.outbox WHERE kind='seller_order') <> 4
    OR NOT EXISTS (SELECT 1 FROM buyu_email.outbox WHERE event_key='purchase/checkout/'||multi_checkout
      AND jsonb_array_length(payload->'orders')=2 AND payload->>'fee'='100' AND payload->>'sandbox'='true'
      AND jsonb_path_exists(payload,'$.orders[*].items[*] ? (@.preorder == true && @.pickup_start != null)')
      AND jsonb_path_exists(payload,'$.orders[*].items[*] ? (@.service == true)'))
    OR EXISTS (SELECT 1 FROM public.orders o JOIN buyu_email.outbox e ON e.event_key='seller_order/'||o.id
      WHERE o.checkout_session_id=ANY(rejected_checkout_ids)
        OR e.recipient IS DISTINCT FROM (SELECT u.email FROM auth.users u WHERE u.id=o.seller_id))
    OR (SELECT count(*) FROM public.notifications WHERE user_id=buyer AND kind='payment_confirmed') <> 3
    OR (SELECT count(*) FROM public.notifications WHERE user_id IN (seller_a,seller_b) AND kind='new_paid_order') <> 4 THEN
    RAISE EXCEPTION 'Authoritative payment capture, exclusions, recipient isolation or in-app notifications failed';
  END IF;

  SELECT pickup_pin INTO STRICT pin FROM public.orders WHERE id=legacy_order;
  PERFORM set_config('request.jwt.claim.sub',seller_a::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',seller_a,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  SELECT t.outcome INTO STRICT outcome FROM public.verify_order_pickup_pin_atomic(legacy_order,pin) t;
  RESET ROLE;
  SELECT status, completed_at, completed_method, pickup_pin IS NULL AS pin_cleared
  INTO STRICT completed_order FROM public.orders WHERE id=legacy_order;
  IF outcome IS DISTINCT FROM 'completed'
    OR completed_order.status IS DISTINCT FROM 'completed'
    OR completed_order.completed_at IS NULL
    OR completed_order.completed_method IS DISTINCT FROM 'pickup_pin'
    OR NOT completed_order.pin_cleared THEN
    RAISE EXCEPTION 'PIN completion fixture failed: outcome=%, status=%, completed_at=%, method=%, pin_cleared=%',
      outcome, completed_order.status, completed_order.completed_at, completed_order.completed_method, completed_order.pin_cleared;
  END IF;
  PERFORM set_config('request.jwt.claim.sub',buyer::text,true);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',buyer,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  SELECT t.outcome INTO STRICT outcome FROM public.confirm_buyer_order_receipt_atomic(legacy_order) t;
  RESET ROLE;
  IF outcome IS DISTINCT FROM 'already_completed' THEN
    RAISE EXCEPTION 'Buyer confirmation replay failed: outcome=% (expected already_completed)', outcome;
  END IF;
  -- Advance the protection clock on this synthetic completed order only.
  UPDATE public.orders SET protection_expires_at=now()-interval '1 second' WHERE id=legacy_order;

  PERFORM set_config('request.jwt.claim.role','service_role',true);
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  SET LOCAL ROLE service_role;
  PERFORM public.upsert_seller_bank_account_secure(seller_a,'Maybank','PRIVATE-ACCOUNT-HOLDER','v1:private-fixture-ciphertext','1234','****1234');
  RESET ROLE;
  CREATE TEMP TABLE email_verify_claims ON COMMIT DROP AS SELECT * FROM public.claim_transactional_emails();
  IF (SELECT count(*) FROM email_verify_claims) <> 10 OR EXISTS (SELECT 1 FROM public.claim_transactional_emails()) THEN
    RAISE EXCEPTION 'Worker claims were duplicated';
  END IF;
  SELECT * INTO job FROM email_verify_claims LIMIT 1;
  UPDATE buyu_email.outbox SET next_attempt_at=now() WHERE event_key=job.event_key;
  IF public.finish_transactional_email(job.event_key,job.lease,true) THEN RAISE EXCEPTION 'Expired lease accepted'; END IF;
  SELECT e.lease INTO STRICT fresh_lease FROM public.claim_transactional_emails() e WHERE e.event_key=job.event_key;
  IF fresh_lease=job.lease OR public.finish_transactional_email(job.event_key,job.lease,true)
    OR NOT public.finish_transactional_email(job.event_key,fresh_lease,true) THEN
    RAISE EXCEPTION 'Worker lease recovery failed';
  END IF;

  CREATE FUNCTION pg_temp.reject_email_for_test() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.kind='withdrawal' THEN RETURN NULL; END IF;
    RETURN NEW;
  END;
  $$;
  CREATE TRIGGER reject_email_for_test BEFORE INSERT ON buyu_email.outbox
  FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_email_for_test();
  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT payout FROM public.create_seller_withdrawal_atomic(seller_a,400,'email-payout-'||nonce);
  IF payout.action IS DISTINCT FROM 'created' OR payout.attempt_token IS NULL THEN
    RAISE EXCEPTION 'Withdrawal fixture creation failed: action=%, has_attempt=%', payout.action, payout.attempt_token IS NOT NULL;
  END IF;
  provider_recorded := public.record_provider_attempt_outcome_atomic(payout.attempt_token,'paid','SIM-TRF-TE-'||nonce,NULL);
  IF provider_recorded IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Withdrawal provider evidence failed: outcome=%', provider_recorded;
  END IF;
  outcome := public.finalize_seller_withdrawal_atomic(payout.withdrawal_id,payout.attempt_token,'paid','SIM-TRF-TE-'||nonce,NULL);
  RESET ROLE;
  IF outcome IS DISTINCT FROM 'paid' OR NOT EXISTS (
    SELECT 1 FROM buyu_email.capture_failures WHERE source='payout_requests' AND entity_id=payout.withdrawal_id
      AND error_code='ENQUEUE_NOT_READY' AND terminal_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id=seller_a AND dedupe_key='wdr-paid-'||payout.withdrawal_id) THEN
    RAISE EXCEPTION 'Withdrawal capture or in-app notification fixture failed: finalization outcome=%', outcome;
  END IF;
  DROP TRIGGER reject_email_for_test ON buyu_email.outbox;

  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT payout FROM public.create_seller_withdrawal_atomic(seller_a,400,'email-recovery-'||nonce);
  IF payout.action IS DISTINCT FROM 'created' OR payout.attempt_token IS NULL THEN
    RAISE EXCEPTION 'Recovery fixture creation failed: action=%, has_attempt=%', payout.action, payout.attempt_token IS NOT NULL;
  END IF;
  provider_recorded := public.record_provider_attempt_outcome_atomic(payout.attempt_token,'paid','SIM-TRF-TER-'||nonce,NULL);
  IF provider_recorded IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Recovery provider evidence failed: outcome=%', provider_recorded;
  END IF;
  outcome := public.recover_financial_execution_atomic('withdrawal',payout.withdrawal_id,admin_id);
  RESET ROLE;
  IF outcome IS DISTINCT FROM 'paid' THEN RAISE EXCEPTION 'Authoritative withdrawal recovery failed (%)',outcome; END IF;
  IF (SELECT count(*) FROM public.claim_transactional_emails() WHERE kind='withdrawal') <> 2 THEN
    RAISE EXCEPTION 'Expected two unique withdrawal claims';
  END IF;
  IF EXISTS (SELECT 1 FROM buyu_email.capture_failures)
    OR EXISTS (SELECT 1 FROM public.claim_transactional_emails()) THEN
    RAISE EXCEPTION 'Withdrawal capture recovery or duplicate claim invariant failed';
  END IF;
  IF (SELECT count(*) FROM buyu_email.outbox WHERE kind='withdrawal' AND payload->>'last4'='1234' AND payload->>'simulated'='true') <> 2
    OR EXISTS (SELECT 1 FROM buyu_email.outbox WHERE payload::text ~* 'pickup_pin|private-fixture|private-account|account_number|matric|raw_callback|@ums.edu.my')
    OR has_function_privilege('authenticated','public.claim_transactional_emails()','EXECUTE')
    OR has_function_privilege('anon','public.finish_transactional_email(text,uuid,boolean)','EXECUTE') THEN
    RAISE EXCEPTION 'Masking, private payload or worker permissions failed';
  END IF;
  RAISE NOTICE 'PASS: Buy-U transactional email technical fixtures. Rolling back.';
END;
$verify$;

ROLLBACK;
