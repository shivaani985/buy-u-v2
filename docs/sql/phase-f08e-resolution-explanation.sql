BEGIN;

ALTER TABLE public.order_disputes ADD COLUMN IF NOT EXISTS resolution_explanation text;
GRANT SELECT (resolution_explanation) ON public.order_disputes TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_dispute_resolution_explanation()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'resolved' THEN
    IF NEW.status <> 'resolved' OR NEW.resolution_explanation IS DISTINCT FROM OLD.resolution_explanation THEN
      RAISE EXCEPTION 'DISPUTE_EXPLANATION_IMMUTABLE' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'resolved' THEN
    IF NOT public.is_active_admin() THEN
      RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE='42501';
    END IF;
    NEW.resolution_explanation := btrim(NEW.resolution_explanation,
      U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
    IF NOT COALESCE(char_length(NEW.resolution_explanation) BETWEEN 20 AND 2000,false) THEN
      RAISE EXCEPTION 'INVALID_RESOLUTION_EXPLANATION';
    END IF;
  ELSIF NEW.resolution_explanation IS NOT NULL THEN
    RAISE EXCEPTION 'INVALID_RESOLUTION_EXPLANATION';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_dispute_resolution_explanation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_dispute_resolution_explanation ON public.order_disputes;
CREATE TRIGGER trg_guard_dispute_resolution_explanation
BEFORE INSERT OR UPDATE OF status,resolution_explanation ON public.order_disputes
FOR EACH ROW EXECUTE FUNCTION public.guard_dispute_resolution_explanation();

-- Use the existing notification table, unique key and participant Realtime policy.
CREATE OR REPLACE FUNCTION public.notify_dispute_decision(
  p_order public.orders,p_event_id uuid,p_resolution text,p_amount_sen integer,p_completed boolean,p_return_required boolean
) RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_label text := CASE WHEN p_resolution='full_refund' THEN 'Full' ELSE 'Partial' END;
  v_amount text := 'RM ' || to_char(p_amount_sen / 100.0,'FM999999990.00');
  v_order text := 'order #' || p_order.order_code;
  v_title text;
  v_kind text;
  v_buyer text;
  v_seller text;
  v_key text;
BEGIN
  IF p_resolution = 'release_to_seller' THEN
    v_kind := 'dispute_resolved';
    v_title := 'Refund Request Declined';
    v_buyer := 'Your refund request for ' || v_order || ' was declined after review. View the admin explanation in your order details.';
    v_seller := 'The refund request for ' || v_order || ' was declined. Your earnings follow the applicable settlement schedule. View the admin explanation.';
  ELSIF p_completed THEN
    v_kind := 'refund_succeeded';
    v_title := v_label || ' Refund Completed';
    v_buyer := 'Your simulated ' || lower(v_label) || ' refund of ' || v_amount || ' for ' || v_order || ' is complete.';
    v_seller := 'The ' || lower(v_label) || ' simulated refund for ' || v_order || ' is complete. Your earnings have been adjusted.';
  ELSE
    v_kind := 'refund_approved';
    v_title := v_label || ' Refund Approved';
    v_buyer := 'A ' || lower(v_label) || ' refund of ' || v_amount || ' was approved for ' || v_order || '.' ||
      CASE WHEN p_return_required THEN ' A physical return is required.' ELSE '' END || ' View the admin explanation and refund status.';
    v_seller := v_buyer;
  END IF;
  v_key := CASE WHEN p_completed THEN 'refund-succeeded-' ELSE 'dispute-decision-' END || p_event_id;
  INSERT INTO public.notifications(user_id,kind,title,body,href,dedupe_key)
  VALUES (p_order.buyer_id,v_kind,v_title,v_buyer,'/orders/' || p_order.id || '#dispute',v_key),
    (p_order.seller_id,v_kind,CASE WHEN p_resolution='release_to_seller' THEN 'Dispute Resolved in Your Favour' ELSE v_title END,
      v_seller,'/seller/orders/' || p_order.id || '#dispute',v_key)
  ON CONFLICT (user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_dispute_decision(public.orders,uuid,text,integer,boolean,boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION pg_temp.f08e_replace(body text, old text, new text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  body := replace(body,E'\r\n',E'\n'); old := replace(old,E'\r\n',E'\n'); new := replace(new,E'\r\n',E'\n');
  IF length(body)-length(replace(body,old,'')) <> length(old) THEN
    RAISE EXCEPTION 'F08E_UNEXPECTED_DEFINITION: %',old;
  END IF;
  RETURN replace(body,old,new);
END;
$$;

DO $resolution$
DECLARE body text;
BEGIN
  IF to_regprocedure('public.admin_resolve_order_dispute_atomic(uuid,text,integer,text,boolean,text)') IS NOT NULL THEN
    body := pg_get_functiondef('public.admin_resolve_order_dispute_atomic(uuid,text,integer,text,boolean,text)'::regprocedure);
    body := pg_temp.f08e_replace(body,'p_resolution_type text, p_refund_amount_sen',
      'p_resolution_type text, p_resolution_explanation text, p_refund_amount_sen');
    body := pg_temp.f08e_replace(body,'resolved_at timestamp with time zone)',
      'resolved_at timestamp with time zone, resolution_explanation text)');
    body := pg_temp.f08e_replace(body,'      resolution_type = v_res_type,',
      E'      resolution_type = v_res_type,\n      resolution_explanation = p_resolution_explanation,');
    body := pg_temp.f08e_replace(body,$old$    PERFORM public.safe_insert_notification(
      v_order.buyer_id,
      CASE WHEN v_return_req THEN 'return_required' ELSE 'refund_approved' END,
      CASE WHEN v_return_req
        THEN 'Return required for #' || v_order.order_code
        ELSE 'Refund approved for #' || v_order.order_code END,
      'Approved simulated refund: RM ' || to_char(v_refund_sen / 100.0, 'FM999990.00'),
      '/orders',
      'refund-approved-' || v_dispute.id::text
    );
  END IF;

  RETURN QUERY SELECT$old$,$new$  END IF;

  PERFORM public.notify_dispute_decision(v_order,v_dispute.id,v_dispute.resolution_type,
    v_dispute.refund_amount_sen,false,v_return_req);
  RETURN QUERY SELECT$new$);
    body := pg_temp.f08e_replace(body,'    v_next_order_status, v_dispute.resolved_at;',
      '    v_next_order_status, v_dispute.resolved_at, v_dispute.resolution_explanation;');
    EXECUTE body;
    DROP FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,integer,text,boolean,text);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname='admin_resolve_order_dispute_atomic'
      AND p.oid <> 'public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,text)'::regprocedure) THEN
    RAISE EXCEPTION 'F08E_UNEXPECTED_RESOLUTION_OVERLOAD';
  END IF;
END;
$resolution$;
REVOKE ALL ON FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,text) TO authenticated;

DO $completion$
DECLARE body text := pg_get_functiondef('public.finalize_order_refund_atomic(uuid,uuid,text,text,text)'::regprocedure);
BEGIN
  IF position('notify_dispute_decision' IN body) = 0 THEN
    body := pg_temp.f08e_replace(body,$old$  PERFORM public.safe_insert_notification(
    v_order.buyer_id,
    'refund_succeeded',
    'Simulated refund completed for #' || v_order.order_code,
    'Ref ' || v_clean_ref || ' · RM ' || to_char(v_refund.refund_amount_sen / 100.0, 'FM999990.00'),
    '/orders',
    'refund-succeeded-' || v_refund.id::text
  );$old$,$new$  PERFORM public.notify_dispute_decision(v_order,v_refund.id,v_refund.refund_type,
    v_refund.refund_amount_sen,true,false);$new$);
    EXECUTE body;
  END IF;
END;
$completion$;

COMMIT;
