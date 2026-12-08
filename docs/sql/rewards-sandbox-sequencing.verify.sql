-- Synthetic disposable database only. Tests the corrected Stage 1/2 sequencing.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '20s';
DO $verify$
DECLARE
  admin_id uuid := gen_random_uuid();
  buyer uuid := gen_random_uuid();
  ordinary uuid := gen_random_uuid();
  seller uuid := gen_random_uuid();
  listing uuid := gen_random_uuid();
  sandbox uuid;
  normal uuid;
  paid_campaign uuid;
  voucher uuid;
  normal_voucher uuid;
  checkout uuid;
  total integer;
  saved_policy jsonb;
  saved_ledger jsonb;
  saved_vouchers jsonb;
  issuance boolean;
  denied boolean;
  now_at timestamptz := clock_timestamp();
BEGIN
  SELECT to_jsonb(p), coupon_issuance INTO saved_policy, issuance FROM buyu_rewards.policy() p;
  INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,aud,role) VALUES
    (admin_id,'seq.admin@ums.edu.my',now_at-interval '5 days','{}','{"full_name":"Synthetic Admin","faculty":"FKI"}','authenticated','authenticated'),
    (buyer,'seq.buyer@iluv.ums.edu.my',now_at-interval '5 days','{}','{"full_name":"Synthetic Buyer","faculty":"FKI","matric_number":"SEQ00001"}','authenticated','authenticated'),
    (ordinary,'seq.ordinary@iluv.ums.edu.my',now_at-interval '5 days','{}','{"full_name":"Synthetic Ordinary","faculty":"FKI","matric_number":"SEQ00002"}','authenticated','authenticated'),
    (seller,'seq.seller@iluv.ums.edu.my',now_at-interval '5 days','{}','{"full_name":"Synthetic Seller","faculty":"FKI","matric_number":"SEQ00003"}','authenticated','authenticated');
  INSERT INTO public.admin_users(user_id,active) VALUES(admin_id,true);
  INSERT INTO public.listings(id,seller_id,title,description,kind,price_sen,quantity,reserved_quantity,status,category_id,collection_area_id,is_food,availability_mode)
    VALUES(listing,seller,'Synthetic sequencing book','Disposable verification only','pre_loved',2000,10,0,'published',
      (SELECT id FROM public.categories LIMIT 1),(SELECT id FROM public.collection_areas LIMIT 1),false,'ready');
  PERFORM set_config('request.jwt.claims',json_build_object('sub',admin_id,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',admin_id::text,true);
  sandbox := public.save_reward_coupon_campaign(NULL,'Synthetic sequencing sandbox','',300,1500,0,5,5,1500,
    now_at-interval '1 hour',now_at+interval '1 day',1::smallint,ARRAY['pre_loved'],'active','Synthetic sequencing test');
  normal := public.save_reward_coupon_campaign(NULL,'Synthetic normal coupon','',200,1000,0,5,5,1000,
    now_at-interval '1 hour',now_at+interval '1 day',1::smallint,ARRAY['pre_loved'],'active','Synthetic sequencing test');
  paid_campaign := public.save_reward_coupon_campaign(NULL,'Synthetic points coupon','',100,500,200,5,5,500,
    now_at-interval '1 hour',now_at+interval '1 day',1::smallint,ARRAY['pre_loved'],'active','Synthetic sequencing test');

  -- Execute real authenticated role restrictions, including active administrators.
  EXECUTE 'SET LOCAL ROLE authenticated';
  denied := false;
  BEGIN
    INSERT INTO buyu_rewards.sandbox_verification_allowlist VALUES(buyer,sandbox,now_at+interval '1 hour','Unauthorised direct write',now_at);
  EXCEPTION WHEN insufficient_privilege THEN denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'API administrator can write owner-only allowlist'; END IF;
  EXECUTE 'RESET ROLE';
  IF has_table_privilege('service_role','buyu_rewards.sandbox_verification_allowlist','INSERT')
    OR has_function_privilege('authenticated','buyu_rewards.register_sandbox_campaign()','EXECUTE') THEN
    RAISE EXCEPTION 'Private sandbox grants changed';
  END IF;

  denied := false;
  BEGIN
    INSERT INTO buyu_rewards.sandbox_verification_allowlist(member_id,campaign_id,expires_at,reason)
      VALUES(buyer,paid_campaign,statement_timestamp()+interval '1 hour','Points-funded sandbox forbidden');
  EXCEPTION WHEN raise_exception THEN denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'Points-funded sandbox accepted'; END IF;
  denied := false;
  BEGIN
    INSERT INTO buyu_rewards.sandbox_verification_allowlist(member_id,campaign_id,expires_at,reason)
      VALUES(buyer,sandbox,statement_timestamp()+interval '5 hours','Too long');
  EXCEPTION WHEN check_violation THEN denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'Five-hour authorisation accepted'; END IF;

  -- Create and register a new dedicated campaign within one owner transaction.
  -- This avoids exposing an active unregistered test campaign to ordinary users.
  IF issuance THEN
    PERFORM set_config('request.jwt.claims',json_build_object('sub',buyer,'role','authenticated')::text,true);
    PERFORM set_config('request.jwt.claim.sub',buyer::text,true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    normal_voucher := public.issue_reward_coupon(normal,gen_random_uuid());
    EXECUTE 'RESET ROLE';
    denied := false;
    BEGIN
      INSERT INTO buyu_rewards.sandbox_verification_allowlist(member_id,campaign_id,expires_at,reason)
        VALUES(buyer,normal,statement_timestamp()+interval '1 hour','Cannot adopt issued ordinary campaign');
    EXCEPTION WHEN raise_exception THEN denied := true;
    END;
    IF NOT denied THEN RAISE EXCEPTION 'Issued ordinary campaign adopted into sandbox'; END IF;
  END IF;
  SELECT jsonb_agg(to_jsonb(l) ORDER BY id) INTO saved_ledger FROM buyu_rewards.reward_point_ledger l;
  SELECT jsonb_agg(to_jsonb(v) ORDER BY id) INTO saved_vouchers FROM buyu_rewards.reward_user_vouchers v;
  INSERT INTO buyu_rewards.sandbox_verification_allowlist(member_id,campaign_id,expires_at,reason)
    VALUES(buyer,sandbox,statement_timestamp()+interval '1 hour','Approved synthetic verification');
  IF saved_policy IS DISTINCT FROM (SELECT to_jsonb(p) FROM buyu_rewards.policy() p)
    OR saved_ledger IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM buyu_rewards.reward_point_ledger l)
    OR saved_vouchers IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM buyu_rewards.reward_user_vouchers v) THEN
    RAISE EXCEPTION 'Registration changed points, cutoff, controls or existing coupons';
  END IF;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',ordinary,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',ordinary::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(public.get_my_rewards()->'catalog') c WHERE (c->>'id')::uuid=sandbox) THEN
    RAISE EXCEPTION 'Sandbox campaign leaked with ordinary issuance enabled';
  END IF;
  denied := false;
  BEGIN PERFORM public.issue_reward_coupon(sandbox,gen_random_uuid());
  EXCEPTION WHEN SQLSTATE '55000' THEN denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'Ordinary account claimed sandbox coupon'; END IF;
  IF (public.get_checkout_reward_coupons(NULL,NULL)->>'discounted_checkout')::boolean THEN
    RAISE EXCEPTION 'Ordinary discounted checkout enabled';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM set_config('request.jwt.claims',json_build_object('sub',buyer,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',buyer::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  voucher := public.issue_reward_coupon(sandbox,gen_random_uuid());
  EXECUTE 'RESET ROLE';
  INSERT INTO public.cart_items(user_id,listing_id,quantity) VALUES(buyer,listing,1);
  SELECT jsonb_agg(to_jsonb(l) ORDER BY id) INTO saved_ledger FROM buyu_rewards.reward_point_ledger l;
  SELECT jsonb_agg(to_jsonb(v) ORDER BY id) INTO saved_vouchers FROM buyu_rewards.reward_user_vouchers v WHERE v.campaign_id=normal;

  EXECUTE 'SET LOCAL ROLE authenticated';
  IF issuance THEN
    denied := false;
    BEGIN PERFORM public.create_cart_checkout_atomic('seq-wrong-campaign',NULL,NULL,normal_voucher);
    EXCEPTION WHEN SQLSTATE '55000' THEN denied := true;
    END;
    IF NOT denied THEN RAISE EXCEPTION 'Allowlisted account applied ordinary coupon while Stage 3 off'; END IF;
  END IF;
  SELECT id,total_paid_sen INTO STRICT checkout,total FROM public.create_cart_checkout_atomic('seq-exact-campaign',NULL,NULL,voucher);
  EXECUTE 'RESET ROLE';
  IF total<>1800 THEN RAISE EXCEPTION 'Existing allocation changed'; END IF;
  IF NOT EXISTS(SELECT 1 FROM buyu_rewards.reward_user_vouchers WHERE id=voucher AND status='reserved' AND reserved_checkout_id=checkout) THEN
    RAISE EXCEPTION 'Reservation not preserved';
  END IF;
  IF saved_policy IS DISTINCT FROM (SELECT to_jsonb(p) FROM buyu_rewards.policy() p)
    OR saved_ledger IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM buyu_rewards.reward_point_ledger l)
    OR saved_vouchers IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM buyu_rewards.reward_user_vouchers v WHERE v.campaign_id=normal) THEN
    RAISE EXCEPTION 'Sandbox checkout changed policy, points or ordinary coupon';
  END IF;

  -- Finality cannot be inferred from age/cancellation; unchanged API rejects it.
  UPDATE public.checkout_sessions SET status='cancelled',payment_status='expired',bill_creation_state='ready',bill_code='SEQ-UNRESOLVED' WHERE id=checkout;
  denied := false;
  BEGIN PERFORM public.release_reserved_coupon_after_nonpayment_atomic(checkout,'provider_bill_final_nonpayment','SEQ-UNRESOLVED',clock_timestamp(),
      '{"bill_finality_confirmed":true,"unfiltered_transactions_checked":true,"has_paid_or_pending":true}');
  EXCEPTION WHEN OTHERS THEN denied := true;
  END;
  IF EXISTS(SELECT 1 FROM buyu_rewards.reward_user_vouchers WHERE id=voucher AND status<>'reserved') THEN
    RAISE EXCEPTION 'Unresolved payment released coupon';
  END IF;

  UPDATE buyu_rewards.sandbox_verification_allowlist SET created_at=now_at-interval '2 hours',expires_at=now_at-interval '1 hour' WHERE member_id=buyer;
  PERFORM set_config('request.jwt.claims',json_build_object('sub',buyer,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',buyer::text,true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  denied := false;
  BEGIN PERFORM public.issue_reward_coupon(sandbox,gen_random_uuid());
  EXCEPTION WHEN SQLSTATE '55000' THEN denied := true;
  END;
  IF NOT denied OR (public.get_checkout_reward_coupons(NULL,NULL)->>'discounted_checkout')::boolean THEN
    RAISE EXCEPTION 'Expired authorisation still grants access';
  END IF;
  EXECUTE 'RESET ROLE';
  IF (SELECT budget_ceiling_sen FROM buyu_rewards.sandbox_verification_campaigns WHERE campaign_id=sandbox)<>1500 THEN
    RAISE EXCEPTION 'Budget ceiling changed';
  END IF;
  RAISE NOTICE 'SANDBOX_SEQUENCING_PASS issuance=%',issuance;
END
$verify$;
ROLLBACK;
