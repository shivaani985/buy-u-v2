-- Apply before restoring the reservation task in hosted Rewards Cron.
BEGIN;
DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc
      WHERE oid = 'public.get_rewards_unresolved_reservations_batch(integer,integer)'::regprocedure)
      IS DISTINCT FROM 'abf37400057fcc266d786946b04e3099' THEN
    RAISE EXCEPTION 'Unexpected Rewards reservation selector version';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.get_rewards_unresolved_reservations_batch(p_min_age_minutes integer DEFAULT 15, p_limit integer DEFAULT 20)
 RETURNS TABLE(voucher_id uuid, checkout_session_id uuid, checkout_code text, checkout_status text, payment_status text, bill_code text, bill_creation_state text, payment_deadline timestamp with time zone, reserved_at timestamp with time zone, transaction_ref text, total_paid_sen integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cursor_id_before uuid;
BEGIN
  IF p_min_age_minutes IS NULL OR p_min_age_minutes NOT BETWEEN 0 AND 10080
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Invalid unresolved reservation batch parameters' USING ERRCODE = '22023';
  END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('buyu_rewards:reservation_worker', 24403)) THEN RETURN; END IF;
  SELECT wc.cursor_id INTO cursor_id_before FROM buyu_rewards.worker_checkpoints wc
  WHERE wc.worker_name = 'reservation_reconciliation';

  RETURN QUERY WITH candidates AS MATERIALIZED (
  SELECT
    v.id AS voucher_id,
    cs.id AS checkout_session_id,
    cs.checkout_code,
    cs.status AS checkout_status,
    cs.payment_status,
    cs.bill_code,
    cs.bill_creation_state,
    cs.payment_deadline,
    v.reserved_at,
    cs.transaction_ref,
    cs.total_paid_sen
  FROM buyu_rewards.reward_user_vouchers v
  JOIN public.checkout_sessions cs ON cs.id = v.reserved_checkout_id
  WHERE v.status = 'reserved'
    AND cs.status IN ('cancelled', 'expired')
    AND cs.payment_status NOT IN ('paid', 'late_payment_review', 'late_payment_refunded')
    AND cs.paid_at IS NULL
    -- Keep the three identified historical checkouts outside automatic reconciliation.
    AND cs.id NOT IN (
      '06cf8676-86d3-470b-a499-f2c59fa3a7d8'::uuid, -- CHK-2612-64226A
      'cb6c246e-4189-4728-bccf-f19617711521'::uuid, -- CHK-2612-5048E0
      'ce24c333-3c9d-4c07-a227-4a0e25de55e1'::uuid -- CHK-2612-C6AF69
    )
    AND v.reserved_at <= statement_timestamp() - make_interval(mins => p_min_age_minutes)
    AND (cursor_id_before IS NULL OR v.id > cursor_id_before)
  ORDER BY v.id
  LIMIT p_limit
  ), advance AS (
    INSERT INTO buyu_rewards.worker_checkpoints (worker_name,cursor_id,last_run_at,last_outcome,processed_count)
    SELECT 'reservation_reconciliation', CASE WHEN count(*) = p_limit
      THEN (array_agg(c.voucher_id ORDER BY c.voucher_id DESC))[1] END, statement_timestamp(),'selected',count(*)::integer
    FROM candidates c
    ON CONFLICT (worker_name) DO UPDATE SET cursor_id = EXCLUDED.cursor_id,last_run_at = EXCLUDED.last_run_at,
      last_outcome = EXCLUDED.last_outcome,processed_count = EXCLUDED.processed_count
  )
  SELECT c.* FROM candidates c ORDER BY c.voucher_id;
END;
$function$;
COMMIT;
