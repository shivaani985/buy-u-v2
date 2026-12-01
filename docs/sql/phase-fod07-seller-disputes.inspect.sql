-- Read-only hosted verification after approved deployment.
BEGIN READ ONLY;

SELECT p.oid::regprocedure AS signature, p.prosecdef AS security_definer, p.proacl AS access,
       md5(replace(pg_get_functiondef(p.oid), E'\r\n', E'\n')) AS definition_md5
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (
  'open_order_dispute_atomic', 'submit_seller_dispute_response_atomic',
  'admin_resolve_order_dispute_atomic', 'admin_mark_dispute_under_review_atomic',
  'finalize_order_refund_atomic', 'reveal_order_completion_pin', 'verify_order_pickup_pin_atomic',
  'create_seller_withdrawal_atomic', 'set_order_protection_deadline_trigger', 'submit_verified_review_atomic'
)
ORDER BY p.oid::regprocedure::text;

SELECT policyname, cmd, roles FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'order_disputes';

SELECT reporter_role, status, resolution_type, settlement_policy_applied, count(*)
FROM public.order_disputes GROUP BY reporter_role, status, resolution_type, settlement_policy_applied ORDER BY 1, 2, 3, 4;

SELECT d.resolution_type, count(*) AS policy_decisions,
       count(*) FILTER (WHERE o.dispute_settled_at IS DISTINCT FROM
         (CASE WHEN d.resolution_type = 'release_to_seller' THEN d.resolved_at
           WHEN r.status = 'succeeded' THEN r.completed_at END)) AS inconsistent_settlements,
       count(*) FILTER (WHERE d.admin_completion_authorized AND o.dispute_settled_at IS NOT NULL
         AND (o.completed_method IS DISTINCT FROM 'admin_resolve' OR o.pickup_pin IS NOT NULL
          OR o.completed_at IS DISTINCT FROM o.dispute_settled_at
          OR d.admin_fulfilment_verified IS DISTINCT FROM (o.admin_fulfilment_verified_at IS NOT NULL))) AS inconsistent_admin_completions
FROM public.order_disputes d
JOIN public.orders o ON o.id = d.order_id
LEFT JOIN public.order_refunds r ON r.dispute_id = d.id
WHERE d.settlement_policy_applied AND d.status = 'resolved'
GROUP BY d.resolution_type;

ROLLBACK;
