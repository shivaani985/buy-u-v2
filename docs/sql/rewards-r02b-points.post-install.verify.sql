-- Read-only verification of committed R02B on Buy-U Website.
BEGIN READ ONLY;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '8s';
SET LOCAL transaction_timeout = '12s';
SET LOCAL search_path = public, extensions;

DO $clean$
DECLARE
  drift text;
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_proc WHERE pronamespace = 'buyu_rewards'::regnamespace) <> 10
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.profiles'::regclass
      AND attname = 'reward_subject_id' AND atttypid = 'uuid'::regtype AND attnotnull AND NOT attisdropped)
    OR (SELECT count(*) FROM pg_catalog.pg_class WHERE relnamespace = 'buyu_rewards'::regnamespace
         AND relkind = 'r' AND relrowsecurity
         AND relname IN ('reward_point_ledger','reward_voucher_campaigns','reward_user_vouchers')) <> 3
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'public.profiles'::regclass
      AND tgname = 'rewards_guard_profile_subject' AND tgenabled = 'O')
    OR EXISTS (SELECT 1 FROM (VALUES ('anon'),('authenticated'),('service_role')) r(role_name)
      WHERE pg_catalog.has_schema_privilege(r.role_name,'buyu_rewards','USAGE,CREATE')) THEN
    RAISE EXCEPTION 'R02B post-install requires the private R02A foundation and five points functions';
  END IF;
  IF EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_voucher_campaigns)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers)
    OR pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.policy()
      WHERE rule_version = 1 AND points_capture IS FALSE AND coupon_issuance IS FALSE
        AND discounted_checkout IS FALSE AND points_cutoff IS NULL) THEN
    RAISE EXCEPTION 'R02B baseline is not empty and fully disabled';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_stat_activity a JOIN pg_catalog.pg_locks l ON l.pid = a.pid
    WHERE a.application_name = 'buyu-r02b-ddl-verifier' AND a.pid <> pg_backend_pid() AND l.granted
  ) THEN RAISE EXCEPTION 'R02B rehearsal locks remain'; END IF;

  SELECT string_agg(e.name, ', ' ORDER BY e.name) INTO drift
  FROM (VALUES
    ('buyu_rewards','guard_activation','73822ca05e49d9b08504702e7ee6718f'),
    ('buyu_rewards','guard_ledger','9b054f2c88b4edf3f9d0b089e57ae0b9'),
    ('buyu_rewards','guard_profile_subject','5ceb1f312b960dfa7676c4b53db5485b'),
    ('buyu_rewards','guard_voucher','ba00e27616dfd0c24426dc2f0843704d'),
    ('buyu_rewards','policy','a46e7759284facd99906cbe7b9a9f667'),
    ('public','admin_resolve_order_dispute_atomic','204babbccd6e234bf5f9c259a95c2faf'),
    ('public','claim_student_matric_on_email_confirmation','4095bf2a030927174c6d16a1a3f45fb9'),
    ('public','confirm_buyer_order_receipt_atomic','4503a88531a4ec0a0bc060b9119ffb6c'),
    ('public','confirm_checkout_payment_atomic','ce5f0b18f2e7687a27b9415199578af7'),
    ('public','create_cart_checkout_atomic','7472ff93f37e4743d1608f6037f6a979'),
    ('public','create_offer_checkout_atomic','870dfec356bc211ba55d59a8faef6ddf'),
    ('public','finalize_order_refund_atomic','a1c444a23a6967c48dd5d9eb48dc6f86'),
    ('public','guard_profile_sensitive_columns','8f15cbab8a8c70cefefe876b45fb91ca'),
    ('public','guard_profile_system_fields_trigger','a7b34a7849125cdffb98b91b1ac1a8d9'),
    ('public','handle_new_auth_user','fa97f44e3437adf62dbfed8ca2971da7'),
    ('public','is_order_payment_verified','3b7471ee4722a46f1870d5de1c3709f0'),
    ('public','phase_ib_notify_late_payment','e51bccd1559cec5233a2e6ff92d9a217'),
    ('public','set_updated_at','8de7ae383447503e8949149bfb3f0efb'),
    ('public','verify_order_pickup_pin_atomic','3fc4e9fa53368a55b5be80965399284c')
  ) e(schema_name,name,fingerprint)
  WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = e.schema_name AND p.proname = e.name AND p.prokind = 'f'
      AND md5(pg_catalog.pg_get_functiondef(p.oid)) = e.fingerprint);
  IF drift IS NOT NULL THEN RAISE EXCEPTION 'R02B function baseline differs: %', drift; END IF;
END
$clean$;

-- Compare existing objects against the pinned pre-install catalog fingerprint.
DO $catalog$
DECLARE
  fingerprint text;
BEGIN
WITH tracked AS (
  SELECT c.oid, c.relname, c.relnamespace, c.relacl, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_catalog.pg_class c
  WHERE c.oid IN ('auth.users'::regclass,'public.profiles'::regclass,'public.checkout_sessions'::regclass,
    'public.orders'::regclass,'public.order_items'::regclass,'public.payments'::regclass,
    'public.payment_transaction_registry'::regclass,'public.order_disputes'::regclass,
    'public.order_refunds'::regclass,'public.financial_adjustments'::regclass,'public.admin_audit_logs'::regclass)
    OR c.relnamespace = 'buyu_rewards'::regnamespace AND c.relkind = 'r'
), entries AS (
  SELECT jsonb_build_array('relation', t.oid::regclass::text, t.relacl::text, t.relrowsecurity, t.relforcerowsecurity)::text AS entry FROM tracked t
  UNION ALL
  SELECT jsonb_build_array('column', t.oid::regclass::text, a.attname, a.atttypid, a.atttypmod,
    a.attnotnull, a.attgenerated, a.attacl::text, pg_catalog.pg_get_expr(d.adbin,d.adrelid))::text
  FROM tracked t JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attnum > 0 AND NOT a.attisdropped
  UNION ALL
  SELECT jsonb_build_array('constraint', t.oid::regclass::text, c.conname, c.convalidated, pg_catalog.pg_get_constraintdef(c.oid))::text
  FROM tracked t JOIN pg_catalog.pg_constraint c ON c.conrelid = t.oid
  UNION ALL
  SELECT jsonb_build_array('index', t.oid::regclass::text, pg_catalog.pg_get_indexdef(i.indexrelid), i.indisvalid)::text
  FROM tracked t JOIN pg_catalog.pg_index i ON i.indrelid = t.oid
  UNION ALL
  SELECT jsonb_build_array('trigger', t.oid::regclass::text, g.tgenabled, pg_catalog.pg_get_triggerdef(g.oid))::text
  FROM tracked t JOIN pg_catalog.pg_trigger g ON g.tgrelid = t.oid WHERE NOT g.tgisinternal
  UNION ALL
  SELECT jsonb_build_array('policy', t.oid::regclass::text, p.polname, p.polcmd, p.polroles,
    pg_catalog.pg_get_expr(p.polqual,p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid), p.polpermissive)::text
  FROM tracked t JOIN pg_catalog.pg_policy p ON p.polrelid = t.oid
  UNION ALL
  SELECT jsonb_build_array('function', p.oid::regprocedure::text, p.proacl::text,
    pg_catalog.pg_get_functiondef(p.oid))::text
  FROM pg_catalog.pg_proc p WHERE p.prokind = 'f'
    AND (p.pronamespace = 'buyu_rewards'::regnamespace AND p.proname NOT IN
      ('point_rules','point_candidates','reconcile_member_points','reconcile_points_page','point_balance') OR p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('admin_resolve_order_dispute_atomic','claim_student_matric_on_email_confirmation','confirm_buyer_order_receipt_atomic','confirm_checkout_payment_atomic','create_cart_checkout_atomic','create_offer_checkout_atomic','finalize_order_refund_atomic','guard_profile_sensitive_columns','guard_profile_system_fields_trigger','handle_new_auth_user','is_order_payment_verified','phase_ib_notify_late_payment','set_updated_at','verify_order_pickup_pin_atomic'))
  UNION ALL
  SELECT jsonb_build_array('rewards_schema', n.nspacl::text, n.nspowner)::text
  FROM pg_catalog.pg_namespace n WHERE n.oid = 'buyu_rewards'::regnamespace
)
SELECT md5(string_agg(entry, E'\n' ORDER BY entry COLLATE "C")) INTO fingerprint FROM entries;
  IF fingerprint IS DISTINCT FROM 'ebd68ed9328071a7ef225157bef702c3' THEN
    RAISE EXCEPTION 'R02B tracked catalog drift: %', fingerprint;
  END IF;
END
$catalog$;

SELECT 'R02B_BASELINE|ebd68ed9328071a7ef225157bef702c3';


DO $verifier$
DECLARE
  mismatches text;
BEGIN
  SELECT string_agg(e.signature, ', ') INTO mismatches
  FROM (VALUES
    ('buyu_rewards.point_rules()', 'sql', 'i', 0,
      'TABLE(version integer, verification_points integer, buyer_points integer, seller_points integer, minimum_merchandise_sen integer, buyer_daily_awards integer, seller_daily_awards integer)'),
    ('buyu_rewards.point_candidates(uuid,boolean,timestamptz,timestamptz,boolean)', 'sql', 's', 1,
      'TABLE(event_type text, source_type text, source_id uuid, qualified_at timestamp with time zone, points integer)'),
    ('buyu_rewards.reconcile_member_points(uuid)', 'plpgsql', 'v', 0, 'text'),
    ('buyu_rewards.reconcile_points_page(uuid,integer)', 'plpgsql', 'v', 2,
      'TABLE(member_id uuid, outcome text, error_code text)'),
    ('buyu_rewards.point_balance(uuid)', 'sql', 's', 0, 'numeric')
  ) e(signature, language, volatility, defaults, result)
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(e.signature)
  LEFT JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE p.oid IS NULL OR p.prokind <> 'f' OR p.prosecdef
    OR l.lanname IS DISTINCT FROM e.language OR p.provolatile::text IS DISTINCT FROM e.volatility
    OR p.pronargdefaults IS DISTINCT FROM e.defaults OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']
    OR pg_catalog.pg_get_function_result(p.oid) IS DISTINCT FROM e.result
    OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f',p.proowner))) a
      WHERE a.grantee <> p.proowner)
    OR EXISTS (SELECT 1 FROM (VALUES ('anon'),('authenticated'),('service_role')) r(role_name)
      WHERE pg_catalog.has_function_privilege(r.role_name,p.oid,'EXECUTE'));
  IF mismatches IS NOT NULL
    OR (SELECT count(*) FROM pg_catalog.pg_proc WHERE pronamespace = 'buyu_rewards'::regnamespace) <> 10 THEN
    RAISE EXCEPTION 'R02B function signature or private invoker privileges differ: %', mismatches;
  END IF;

  IF (SELECT count(*) FROM buyu_rewards.point_rules()) <> 1 OR NOT EXISTS (
    SELECT 1 FROM buyu_rewards.point_rules()
    WHERE (version,verification_points,buyer_points,seller_points,minimum_merchandise_sen,buyer_daily_awards,seller_daily_awards)
      = (1,20,20,25,500,5,10)
  ) THEN RAISE EXCEPTION 'R02B rule constants differ'; END IF;
  IF buyu_rewards.reconcile_member_points(NULL::uuid) IS DISTINCT FROM 'disabled'
    OR EXISTS (SELECT 1 FROM buyu_rewards.reconcile_points_page(NULL,1))
    OR buyu_rewards.point_balance(NULL::uuid) IS DISTINCT FROM 0::numeric
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_voucher_campaigns)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers)
    OR pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.policy()
      WHERE rule_version = 1 AND points_capture IS FALSE AND coupon_issuance IS FALSE
        AND discounted_checkout IS FALSE AND points_cutoff IS NULL) THEN
    RAISE EXCEPTION 'R02B disabled-state assertions failed';
  END IF;
END
$verifier$;

SELECT 'R02B_POST_INSTALL_PASS';
ROLLBACK;
