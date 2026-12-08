-- Run with ON_ERROR_STOP in an isolated synthetic PostgreSQL regression database only.
BEGIN;
DO $$ BEGIN IF current_database() <> 'buyu_batch2_local' THEN RAISE EXCEPTION 'Synthetic DB required'; END IF; END $$;
CREATE FUNCTION pg_temp.u(x integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-4000-8000-' || lpad(x::text,12,'0'))::uuid;
$$;
INSERT INTO public.profiles(id,status) VALUES (pg_temp.u(1),'active');
INSERT INTO auth.users(id,email_confirmed_at) VALUES(pg_temp.u(1),now());
-- Four shared cart checkouts: provider bill, no bill, paid, and failed creation without a bill.
INSERT INTO public.checkout_sessions(id,checkout_code,buyer_id,source,status,payment_status,payment_deadline,bill_code,bill_creation_state,paid_at)
SELECT pg_temp.u(n),'CHK-'||n,pg_temp.u(1),'cart',CASE WHEN n=22 THEN 'paid' ELSE 'pending_payment' END,
 CASE WHEN n=22 THEN 'paid' WHEN n=23 THEN 'failed' ELSE 'pending' END,now()-interval '1 hour',
 CASE WHEN n IN(20,22) THEN 'TEST-'||n END,CASE WHEN n IN(20,22) THEN 'ready' WHEN n=23 THEN 'failed' ELSE 'not_started' END,
 CASE WHEN n=22 THEN now() END FROM generate_series(20,23) n;
INSERT INTO public.orders(id,checkout_session_id,buyer_id,seller_id,source,status,payment_deadline)
SELECT pg_temp.u(n+100),pg_temp.u(n),pg_temp.u(1),pg_temp.u(2),'cart',
 CASE WHEN n=22 THEN 'paid' ELSE 'pending_payment' END,now()-interval '1 hour' FROM generate_series(20,23) n;
INSERT INTO public.order_items(id,order_id,listing_id,quantity,is_service)
SELECT pg_temp.u(n+200),pg_temp.u(n+100),pg_temp.u(n+300),1,false FROM generate_series(20,23) n;
INSERT INTO public.listings(id,quantity,reserved_quantity) SELECT pg_temp.u(n+300),2,1 FROM generate_series(20,23) n;
INSERT INTO buyu_rewards.reward_user_vouchers(id,owner_id,subject_id,reserved_checkout_id,status,expires_at)
VALUES(pg_temp.u(400),pg_temp.u(1),pg_temp.u(401),pg_temp.u(20),'reserved',now()+interval '1 hour');
DO $$
DECLARE verdict text; checked_at timestamptz;
BEGIN
 IF has_function_privilege('service_role','public.cancel_unpaid_order_or_checkout_atomic(uuid,uuid,uuid,text)','EXECUTE')
  OR has_function_privilege('authenticated','public.cancel_unpaid_order_or_checkout_atomic(uuid,uuid,uuid,text,timestamp with time zone)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.cancel_unpaid_order_or_checkout_atomic(uuid,uuid,uuid,text,timestamp with time zone)','EXECUTE')
 THEN RAISE EXCEPTION 'Cancellation RPC permissions are unsafe'; END IF;
 FOREACH checked_at IN ARRAY ARRAY[NULL::timestamptz,now()-interval '3 minutes',now()+interval '1 minute'] LOOP
   BEGIN
     PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(pg_temp.u(1),pg_temp.u(20),NULL,'TEST-20',checked_at);
     RAISE EXCEPTION 'Unproven provider finality accepted';
   EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'NONPAYMENT_NOT_CONCLUSIVE' THEN RAISE; END IF; END;
 END LOOP;
 BEGIN
   PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(pg_temp.u(1),pg_temp.u(20),NULL,'OTHER-BILL',now());
   RAISE EXCEPTION 'Wrong bill accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'BILL_STATE_CHANGED' THEN RAISE; END IF; END;
 PERFORM public.release_expired_cart_orders();
 IF (SELECT reserved_quantity FROM public.listings WHERE id=pg_temp.u(320))<>1
    OR (SELECT status FROM public.checkout_sessions WHERE id=pg_temp.u(20))<>'pending_payment'
    OR (SELECT status FROM buyu_rewards.reward_user_vouchers WHERE id=pg_temp.u(400))<>'reserved'
    OR (SELECT reserved_quantity FROM public.listings WHERE id=pg_temp.u(321))<>0
    OR (SELECT reserved_quantity FROM public.listings WHERE id=pg_temp.u(323))<>0
 THEN RAISE EXCEPTION 'Deadline guard failure'; END IF;
 BEGIN
  PERFORM * FROM public.cancel_unpaid_order_or_checkout_atomic(pg_temp.u(1),pg_temp.u(22),NULL,'TEST-22',now());
  RAISE EXCEPTION 'Paid order cancelled';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'ORDER_ALREADY_PAID' THEN RAISE; END IF; END;
 SELECT outcome INTO verdict FROM public.cancel_unpaid_order_or_checkout_atomic(pg_temp.u(1),pg_temp.u(20),NULL,'TEST-20',now());
 IF verdict <> 'cancelled' OR (SELECT reserved_quantity FROM public.listings WHERE id=pg_temp.u(320))<>0
   OR (SELECT quantity FROM public.listings WHERE id=pg_temp.u(320))<>2 THEN RAISE EXCEPTION 'Conclusive release incorrect'; END IF;
 SELECT outcome INTO verdict FROM public.cancel_unpaid_order_or_checkout_atomic(pg_temp.u(1),pg_temp.u(20),NULL,'TEST-20',NULL);
 IF verdict <> 'already_cancelled' THEN RAISE EXCEPTION 'Cancellation replay incorrect'; END IF;
 verdict:=public.release_reserved_coupon_after_nonpayment_atomic(pg_temp.u(20),'provider_bill_final_nonpayment','TEST-20',now(),'{"bill_finality_confirmed":true,"unfiltered_transactions_checked":true,"has_paid_or_pending":false}');
 IF verdict <> 'released_available' OR (SELECT COUNT(*) FROM buyu_rewards.reward_coupon_nonpayment_evidence WHERE voucher_id=pg_temp.u(400))<>1 THEN RAISE EXCEPTION 'Coupon release incorrect'; END IF;
 verdict:=public.release_reserved_coupon_after_nonpayment_atomic(pg_temp.u(20),'provider_bill_final_nonpayment','TEST-20',now(),'{"bill_finality_confirmed":true,"unfiltered_transactions_checked":true,"has_paid_or_pending":false}');
 IF verdict <> 'no_reserved_voucher' OR (SELECT COUNT(*) FROM buyu_rewards.reward_coupon_nonpayment_evidence WHERE voucher_id=pg_temp.u(400))<>1 THEN RAISE EXCEPTION 'Coupon replay incorrect'; END IF;
END $$;
SELECT 'database finality, permissions, deadline, paid path, stock and coupon checks passed' AS result;
ROLLBACK;
