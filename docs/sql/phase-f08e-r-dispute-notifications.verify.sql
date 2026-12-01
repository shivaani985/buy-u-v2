-- Run as database owner against the installed F08E schema.
-- Embedded Migration File: docs/sql/phase-f08e-r-dispute-notifications.sql
-- Embedded Migration File SHA-256: A94C70607D5791329C62A66B7DDB7D0A6B0972EE5E93806F91A29FC59545E5E6
-- Embedded Migration Body SHA-256: 8502CF2D7671511835F17A2B7CE41FE9D0C13CB1CF96F23588D4031043F883CB
BEGIN;

CREATE TEMP TABLE f08er_admin_notify_cases (
  buyer uuid,
  seller uuid,
  admin_a uuid,
  admin_b uuid,
  admin_inactive uuid,
  admin_suspended uuid,
  admin_banned uuid,
  listing_id uuid,
  pre_order_id uuid,
  pre_dispute_id uuid,
  order_id uuid,
  order_code text
) ON COMMIT DROP;

DO $fixtures$
DECLARE
  k text := substr(replace(gen_random_uuid()::text,'-',''),1,12);
  buyer uuid := gen_random_uuid();
  seller uuid := gen_random_uuid();
  admin_a uuid := gen_random_uuid();
  admin_b uuid := gen_random_uuid();
  admin_inactive uuid := gen_random_uuid();
  admin_suspended uuid := gen_random_uuid();
  admin_banned uuid := gen_random_uuid();
  area text;
  category text;
  v_listing uuid := gen_random_uuid();
  v_pre_order uuid := gen_random_uuid();
  v_pre_dispute uuid := gen_random_uuid();
  v_order uuid := gen_random_uuid();
  v_order_code text := 'F08DN-' || k;
BEGIN
  SELECT id INTO STRICT area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;
  SELECT id INTO STRICT category FROM public.categories WHERE active AND kind='product' ORDER BY id LIMIT 1;

  INSERT INTO auth.users (id,email,encrypted_password,email_confirmed_at,banned_until,raw_app_meta_data,raw_user_meta_data,aud,role,created_at,updated_at)
  VALUES
    (buyer, 'f08b-' || k || '@iluv.ums.edu.my', 'x', now(), NULL, '{}', '{}', 'authenticated', 'authenticated', now(), now()),
    (seller, 'f08s-' || k || '@iluv.ums.edu.my', 'x', now(), NULL, '{}', '{}', 'authenticated', 'authenticated', now(), now()),
    (admin_a, 'f08aa-' || k || '@iluv.ums.edu.my', 'x', now(), NULL, '{}', '{}', 'authenticated', 'authenticated', now(), now()),
    (admin_b, 'f08ab-' || k || '@iluv.ums.edu.my', 'x', now(), NULL, '{}', '{}', 'authenticated', 'authenticated', now(), now()),
    (admin_inactive, 'f08ai-' || k || '@iluv.ums.edu.my', 'x', now(), NULL, '{}', '{}', 'authenticated', 'authenticated', now(), now()),
    (admin_suspended, 'f08as-' || k || '@iluv.ums.edu.my', 'x', now(), NULL, '{}', '{}', 'authenticated', 'authenticated', now(), now()),
    (admin_banned, 'f08ax-' || k || '@iluv.ums.edu.my', 'x', now(), now() + interval '1 day', '{}', '{}', 'authenticated', 'authenticated', now(), now());

  INSERT INTO public.profiles (id,email,full_name,display_name,university_role,status)
  VALUES
    (buyer, 'f08b-' || k || '@iluv.ums.edu.my', 'Buyer Fixture', 'Buyer', 'student', 'active'),
    (seller, 'f08s-' || k || '@iluv.ums.edu.my', 'Seller Fixture', 'Seller', 'student', 'active'),
    (admin_a, 'f08aa-' || k || '@iluv.ums.edu.my', 'Admin A', 'Admin A', 'staff', 'active'),
    (admin_b, 'f08ab-' || k || '@iluv.ums.edu.my', 'Admin B', 'Admin B', 'staff', 'active'),
    (admin_inactive, 'f08ai-' || k || '@iluv.ums.edu.my', 'Inactive Admin', 'Inactive', 'staff', 'active'),
    (admin_suspended, 'f08as-' || k || '@iluv.ums.edu.my', 'Suspended Admin', 'Suspended', 'staff', 'suspended'),
    (admin_banned, 'f08ax-' || k || '@iluv.ums.edu.my', 'Banned Admin', 'Banned', 'staff', 'active')
  ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, university_role = EXCLUDED.university_role;

  INSERT INTO public.admin_users (user_id, active) VALUES
    (admin_a, true),
    (admin_b, true),
    (admin_inactive, false),
    (admin_suspended, true),
    (admin_banned, true);

  INSERT INTO public.listings (id,seller_id,title,description,kind,category_id,collection_area_id,
    price_sen,quantity,image_paths,rules_acknowledged,status,published_at)
  VALUES (v_listing,seller,'F08E-R admin notify fixture','Synthetic dispute notification listing.','business',category,area,1500,5,
    ARRAY[seller::text || '/f08er.jpg'],true,'published',now());

  -- Pre-existing dispute created BEFORE migration trigger installation (must not be backfilled)
  INSERT INTO public.orders (id,order_code,buyer_id,seller_id,source,subtotal_sen,fpx_fee_sen,total_paid_sen,
    commission_sen,seller_net_sen,status,payment_deadline,paid_at,pickup_pin)
  VALUES (v_pre_order, v_order_code || '-PRE', buyer, seller, 'cart', 1500, 100, 1600, 30, 1470, 'disputed',
    now() + interval '1 minute', now(), '123456');
  INSERT INTO public.order_items (order_id,listing_id,title_snapshot,unit_sen,quantity,image_path)
  VALUES (v_pre_order,v_listing,'Pre-migration F08E-R item',1500,1,seller::text || '/f08er.jpg');
  INSERT INTO public.payments (order_id,transaction_ref,amount_sen,status,verified_at)
  VALUES (v_pre_order,'F08DN-TX-PRE-' || k,1600,'paid',now());
  INSERT INTO public.order_disputes (id,order_id,opened_by,reason_code,reason,description,dispute_code,status,previous_order_status)
  VALUES (v_pre_dispute,v_pre_order,buyer,'damaged','Damaged or defective item','Pre-migration open dispute must not receive admin backfill.','DSP-PRE-' || k,'open','paid');

  -- Fresh paid order for post-migration buyer dispute opening
  INSERT INTO public.orders (id,order_code,buyer_id,seller_id,source,subtotal_sen,fpx_fee_sen,total_paid_sen,
    commission_sen,seller_net_sen,status,payment_deadline,paid_at,pickup_pin)
  VALUES (v_order, v_order_code, buyer, seller, 'cart', 1500, 100, 1600, 30, 1470, 'paid',
    now() + interval '1 minute', now(), '654321');
  INSERT INTO public.order_items (order_id,listing_id,title_snapshot,unit_sen,quantity,image_path)
  VALUES (v_order,v_listing,'F08E-R admin notify item',1500,1,seller::text || '/f08er.jpg');
  INSERT INTO public.payments (order_id,transaction_ref,amount_sen,status,verified_at)
  VALUES (v_order,'F08DN-TX-' || k,1600,'paid',now());

  INSERT INTO pg_temp.f08er_admin_notify_cases VALUES (
    buyer, seller, admin_a, admin_b, admin_inactive, admin_suspended, admin_banned,
    v_listing, v_pre_order, v_pre_dispute, v_order, v_order_code
  );
END;
$fixtures$;

-- BEGIN EMBEDDED MIGRATION BODY

CREATE OR REPLACE FUNCTION public.notify_admins_dispute_opened()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order_code text;
BEGIN
  SELECT o.order_code INTO v_order_code
  FROM public.orders o
  WHERE o.id = NEW.order_id;

  IF v_order_code IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (user_id, kind, title, body, href, dedupe_key)
  SELECT
    au.user_id,
    'dispute_opened',
    'New Dispute Requires Review',
    'Dispute ' || NEW.dispute_code || ' opened for order #' || v_order_code || '.',
    '/admin?dispute=' || NEW.dispute_code || '#dispute-' || NEW.id::text,
    'admin-dispute-opened-' || NEW.id::text
  FROM public.admin_users au
  JOIN public.profiles p ON p.id = au.user_id
  JOIN auth.users u ON u.id = au.user_id
  WHERE au.active = true
    AND lower(COALESCE(p.status, '')) = 'active'
    AND u.email_confirmed_at IS NOT NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())
    AND u.deleted_at IS NULL
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_admins_dispute_opened() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_notify_admins_dispute_opened ON public.order_disputes;
CREATE TRIGGER trg_notify_admins_dispute_opened
  AFTER INSERT ON public.order_disputes
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_admins_dispute_opened();

-- END EMBEDDED MIGRATION BODY

DO $verify$
DECLARE
  c pg_temp.f08er_admin_notify_cases;
  v_opened record;
  v_admin_key text;
  v_expected_body text;
  v_expected_href text;
  v_notice_a uuid;
  v_notice_b uuid;
  v_before_total integer;
BEGIN
  SELECT * INTO STRICT c FROM pg_temp.f08er_admin_notify_cases;

  -- 1. Historical / pre-migration dispute must NOT have any admin notification backfilled
  IF EXISTS (
    SELECT 1 FROM public.notifications
    WHERE dedupe_key = 'admin-dispute-opened-' || c.pre_dispute_id::text
  ) THEN
    RAISE EXCEPTION 'HISTORICAL_DISPUTE_BACKFILLED';
  END IF;

  -- 2. Failed dispute open (non-buyer) must roll back with zero admin notifications
  SELECT count(*)::integer INTO v_before_total
  FROM public.notifications
  WHERE user_id IN (c.admin_a, c.admin_b, c.admin_inactive, c.admin_suspended, c.admin_banned)
    AND kind = 'dispute_opened';

  PERFORM set_config('request.jwt.claim.sub', c.seller::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.open_order_dispute_atomic(
      c.order_id,
      'damaged',
      'Seller cannot open dispute on their own order.'
    );
    RAISE EXCEPTION 'NON_BUYER_OPENED_DISPUTE';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'FORBIDDEN_BUYER_ONLY' THEN RAISE; END IF;
  END;
  RESET ROLE;

  IF (
    SELECT count(*)::integer
    FROM public.notifications
    WHERE user_id IN (c.admin_a, c.admin_b, c.admin_inactive, c.admin_suspended, c.admin_banned)
      AND kind = 'dispute_opened'
  ) <> v_before_total THEN
    RAISE EXCEPTION 'FAILED_DISPUTE_CREATED_ADMIN_NOTIFICATION';
  END IF;

  -- 3. Buyer opens dispute atomically -> seller + every active admin notified once
  PERFORM set_config('request.jwt.claim.sub', c.buyer::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO STRICT v_opened
  FROM public.open_order_dispute_atomic(
    c.order_id,
    'damaged',
    'Item arrived cracked inside the sealed parcel.'
  );
  RESET ROLE;

  v_admin_key := 'admin-dispute-opened-' || v_opened.id::text;
  v_expected_body := 'Dispute ' || v_opened.dispute_code || ' opened for order #' || c.order_code || '.';
  v_expected_href := '/admin?dispute=' || v_opened.dispute_code || '#dispute-' || v_opened.id::text;

  -- Seller notification preserved
  IF NOT EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.user_id = c.seller
      AND n.kind = 'dispute_opened'
      AND n.dedupe_key = 'dispute-opened-' || v_opened.id::text
      AND n.href = '/seller/disputes'
      AND n.read_at IS NULL
  ) THEN
    RAISE EXCEPTION 'SELLER_DISPUTE_NOTIFICATION_MISSING';
  END IF;

  -- Inactive, suspended, and banned admins excluded
  IF EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.dedupe_key = v_admin_key
      AND n.user_id IN (c.admin_inactive, c.admin_suspended, c.admin_banned)
  ) THEN
    RAISE EXCEPTION 'INACTIVE_ADMIN_NOTIFIED';
  END IF;

  -- Exact copy check for active admins
  IF (
    SELECT count(*) FROM public.notifications n
    WHERE n.dedupe_key = v_admin_key
      AND n.user_id IN (c.admin_a, c.admin_b)
      AND n.kind = 'dispute_opened'
      AND n.title = 'New Dispute Requires Review'
      AND n.body = v_expected_body
      AND n.href = v_expected_href
      AND n.read_at IS NULL
  ) <> 2 THEN
    RAISE EXCEPTION 'ACTIVE_ADMIN_NOTIFICATION_MISMATCH';
  END IF;

  -- Duplicate insert attempt with same dedupe_key is ignored per admin
  INSERT INTO public.notifications (user_id, kind, title, body, href, dedupe_key)
  VALUES
    (c.admin_a, 'dispute_opened', 'New Dispute Requires Review', v_expected_body, v_expected_href, v_admin_key),
    (c.admin_b, 'dispute_opened', 'New Dispute Requires Review', v_expected_body, v_expected_href, v_admin_key)
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;

  IF (SELECT count(*) FROM public.notifications n WHERE n.dedupe_key = v_admin_key AND n.user_id IN (c.admin_a, c.admin_b)) <> 2 THEN
    RAISE EXCEPTION 'DUPLICATE_ADMIN_NOTIFICATION_INSERTED';
  END IF;

  -- 4. Privacy & per-admin independent read state via RLS / mark_notifications_read_atomic
  SELECT id INTO STRICT v_notice_a FROM public.notifications WHERE user_id = c.admin_a AND dedupe_key = v_admin_key;
  SELECT id INTO STRICT v_notice_b FROM public.notifications WHERE user_id = c.admin_b AND dedupe_key = v_admin_key;

  PERFORM set_config('request.jwt.claim.sub', c.buyer::text, true);
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key = v_admin_key)
     OR public.mark_notifications_read_atomic(v_notice_a) <> 0 THEN
    RAISE EXCEPTION 'NON_ADMIN_READ_ADMIN_NOTIFICATION';
  END IF;
  RESET ROLE;

  PERFORM set_config('request.jwt.claim.sub', c.admin_a::text, true);
  SET LOCAL ROLE authenticated;
  IF public.mark_notifications_read_atomic(v_notice_b) <> 0
     OR public.mark_notifications_read_atomic(v_notice_a) <> 1 THEN
    RAISE EXCEPTION 'ADMIN_NOTIFICATION_READ_SCOPE_WRONG';
  END IF;
  RESET ROLE;

  IF EXISTS (SELECT 1 FROM public.notifications WHERE id = v_notice_b AND read_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ADMIN_A_CHANGED_ADMIN_B_READ_STATE';
  END IF;
END;
$verify$;

SET CONSTRAINTS ALL IMMEDIATE;
DO $$ BEGIN RAISE NOTICE 'F08E_R_DISPUTE_NOTIFICATIONS_VERIFY_PASSED'; END $$;
ROLLBACK;
