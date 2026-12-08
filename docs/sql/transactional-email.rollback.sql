-- Stop the scheduler, disarm capture, and let active sends and acknowledgements finish first.
BEGIN;
DROP TRIGGER IF EXISTS trg_queue_welcome_email ON auth.users;
DROP TRIGGER IF EXISTS trg_queue_checkout_email ON public.checkout_sessions;
DROP TRIGGER IF EXISTS trg_queue_seller_order_email ON public.orders;
DROP TRIGGER IF EXISTS trg_queue_withdrawal_email ON public.payout_requests;
DROP FUNCTION IF EXISTS public.renew_transactional_email_readiness();
DROP FUNCTION IF EXISTS public.claim_transactional_emails();
DROP FUNCTION IF EXISTS public.finish_transactional_email(text, uuid, boolean);
DROP FUNCTION IF EXISTS buyu_email.recover_capture_failures();
DROP FUNCTION IF EXISTS buyu_email.capture_event();
DROP FUNCTION IF EXISTS buyu_email.enqueue_event(text, uuid, timestamptz);
DROP FUNCTION IF EXISTS buyu_email.payment_is_sandbox(text, text);
DROP FUNCTION IF EXISTS buyu_email.order_snapshot(public.orders);
DROP FUNCTION IF EXISTS buyu_email.enqueue(text, text, uuid, jsonb);
DROP TABLE IF EXISTS buyu_email.outbox, buyu_email.capture_failures, buyu_email.activation;
DROP SCHEMA IF EXISTS buyu_email RESTRICT;
COMMIT;
