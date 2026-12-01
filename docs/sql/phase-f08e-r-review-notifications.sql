BEGIN;

CREATE OR REPLACE FUNCTION public.admin_mark_dispute_under_review_atomic(p_dispute_id uuid, p_admin_notes text DEFAULT NULL)
RETURNS TABLE(id uuid, dispute_code text, status text, under_review_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_order_id uuid;
  v_order public.orders;
  v_dispute public.order_disputes;
  v_now timestamptz;
  v_body text;
  v_key text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;

  SELECT d.order_id INTO v_order_id FROM public.order_disputes d WHERE d.id = p_dispute_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'DISPUTE_NOT_FOUND'; END IF;
  SELECT o.* INTO v_order FROM public.orders o WHERE o.id = v_order_id FOR UPDATE;
  SELECT d.* INTO v_dispute FROM public.order_disputes d WHERE d.id = p_dispute_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DISPUTE_NOT_FOUND'; END IF;
  IF v_dispute.status = 'resolved' THEN RAISE EXCEPTION 'DISPUTE_ALREADY_RESOLVED'; END IF;

  IF v_dispute.status = 'open' THEN
    v_now := clock_timestamp();
    UPDATE public.order_disputes d
    SET status = 'under_review', under_review_at = v_now, under_review_by = v_uid,
        admin_notes = COALESCE(trim(p_admin_notes),d.admin_notes), updated_at = v_now
    WHERE d.id = v_dispute.id RETURNING * INTO v_dispute;

    v_body := 'Buy-U is reviewing the dispute for order #' || v_order.order_code || '. We will notify you when a decision is recorded.';
    v_key := 'dispute-under-review-' || v_dispute.id;
    INSERT INTO public.notifications(user_id,kind,title,body,href,dedupe_key)
    VALUES (v_order.buyer_id,'dispute_under_review','Dispute Under Review',v_body,'/orders/' || v_order.id || '#dispute',v_key),
      (v_order.seller_id,'dispute_under_review','Dispute Under Review',v_body,'/seller/orders/' || v_order.id || '#dispute',v_key)
    ON CONFLICT (user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  END IF;

  RETURN QUERY SELECT v_dispute.id,v_dispute.dispute_code,v_dispute.status,v_dispute.under_review_at;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_mark_dispute_under_review_atomic(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_mark_dispute_under_review_atomic(uuid,text) TO authenticated;

-- Extend the installed F08E guard without changing its explanation validation.
DO $review_guard$
DECLARE
  body text := replace(pg_get_functiondef('public.guard_dispute_resolution_explanation()'::regprocedure),E'\r\n',E'\n');
  old text := E'  IF NEW.status = ''resolved'' THEN\n';
BEGIN
  IF position('DISPUTE_REVIEW_REQUIRED' IN body) = 0 THEN
    IF length(body)-length(replace(body,old,'')) <> length(old) THEN
      RAISE EXCEPTION 'F08E_R_UNEXPECTED_DISPUTE_GUARD';
    END IF;
    body := replace(body,old,replace($guard$  IF NEW.status = 'under_review' AND (TG_OP = 'INSERT' OR OLD.status <> 'under_review') THEN
    IF TG_OP <> 'UPDATE' OR OLD.status <> 'open' OR NOT public.is_active_admin()
      OR NEW.under_review_at IS NULL OR NEW.under_review_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'INVALID_DISPUTE_REVIEW_START' USING ERRCODE='42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'under_review' AND NEW.status = 'open' THEN
    RAISE EXCEPTION 'DISPUTE_REVIEW_CANNOT_REOPEN' USING ERRCODE='42501';
  END IF;
  IF NEW.status = 'resolved' THEN
    IF TG_OP <> 'UPDATE' OR OLD.status <> 'under_review' THEN
      RAISE EXCEPTION 'DISPUTE_REVIEW_REQUIRED';
    END IF;
$guard$,E'\r\n',E'\n'));
    EXECUTE body;
  END IF;
END;
$review_guard$;

COMMIT;
