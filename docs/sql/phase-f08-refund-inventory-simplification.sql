BEGIN;

-- Keep existing financial and return checks. Match each installed fragment exactly.
CREATE OR REPLACE FUNCTION pg_temp.f08_replace(body text, old text, new text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  body := replace(body, E'\r\n', E'\n');
  old := replace(old, E'\r\n', E'\n');
  new := replace(new, E'\r\n', E'\n');
  IF length(body) - length(replace(body, old, '')) <> length(old) THEN
    RAISE EXCEPTION 'F08_UNEXPECTED_FUNCTION_DEFINITION: %', old;
  END IF;
  RETURN replace(body, old, new);
END;
$$;

DO $refund$
DECLARE body text;
BEGIN
  body := pg_get_functiondef('public.admin_resolve_order_dispute_atomic(uuid,text,integer,text,boolean,text)'::regprocedure);
  IF position('pending_decision' IN body) > 0 THEN
    body := pg_temp.f08_replace(body,$old$      CASE
        WHEN v_is_service_order THEN 'not_applicable'
        WHEN v_res_type = 'full_refund' THEN 'pending_decision'
        ELSE 'not_applicable'
      END,$old$,$new$      'not_applicable',$new$);
    body := pg_temp.f08_replace(body,'service orders never support physical returns or restocking',
      'service orders never support physical returns');
    EXECUTE body;
  END IF;

  body := pg_get_functiondef('public.admin_configure_refund_return_atomic(uuid,boolean,text)'::regprocedure);
  IF position('restock_plan' IN body) > 0 THEN
    body := pg_temp.f08_replace(body,$old$      restock_status = CASE WHEN r.restock_status = 'approved_pending_refund' THEN 'pending_decision' ELSE r.restock_status END,
      restock_plan = CASE WHEN r.restock_status = 'approved_pending_refund' THEN NULL ELSE r.restock_plan END,
$old$,'');
    EXECUTE body;
  END IF;

  body := pg_get_functiondef('public.finalize_order_refund_atomic(uuid,uuid,text,text,text)'::regprocedure);
  IF position('execute_approved_refund_restock_internal' IN body) > 0 THEN
    body := pg_temp.f08_replace(body,$old$  -- Execute pre-approved restock atomically on refund success (exceptions logged, never block refund!)
  IF v_refund.restock_status = 'approved_pending_refund' THEN
    PERFORM public.execute_approved_refund_restock_internal(
      v_refund.id,
      COALESCE(v_refund.restock_approved_by, v_refund.initiated_by)
    );
  END IF;
$old$,'');
    EXECUTE body;
  END IF;
END;
$refund$;

-- Drop both entry points without CASCADE. Historical logs and plans remain readable as before.
DROP FUNCTION IF EXISTS public.admin_approve_refund_restock_atomic(uuid,boolean,jsonb);
DROP FUNCTION IF EXISTS public.execute_approved_refund_restock_internal(uuid,uuid);

ALTER TABLE public.order_refunds DROP CONSTRAINT order_refunds_restock_status_check;
UPDATE public.order_refunds
SET restock_status = CASE restock_status
  WHEN 'pending_decision' THEN 'retired_pending_decision'
  WHEN 'approved_pending_refund' THEN 'retired_approved_plan'
END
WHERE restock_status IN ('pending_decision', 'approved_pending_refund');
ALTER TABLE public.order_refunds ADD CONSTRAINT order_refunds_restock_status_check
CHECK (restock_status IN ('not_applicable', 'retired_pending_decision', 'retired_approved_plan',
  'approved_restocked', 'declined', 'inventory_exception'));

COMMIT;
