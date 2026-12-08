-- psql include. Caller supplies r04_r05_installed ('true' or 'false') inside a bounded transaction.
SET LOCAL search_path = public, extensions;
SELECT set_config('buyu_verify.r04_r05_installed', :'r04_r05_installed', true);

DO $r04_r05_catalog$
DECLARE
  installed boolean := current_setting('buyu_verify.r04_r05_installed')::boolean;
  v_drift text;
  v_bad text;
  v_r04_r05_priv_tables integer;
BEGIN
  -- 1. R02A/R02B/R03 private boundary & all three Rewards controls OFF
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.profiles'::regclass
      AND attname = 'reward_subject_id' AND atttypid = 'uuid'::regtype AND attnotnull AND NOT attisdropped)
    OR EXISTS (SELECT 1 FROM (VALUES ('anon'),('authenticated'),('service_role')) r(role_name)
      WHERE pg_catalog.has_schema_privilege(r.role_name,'buyu_rewards','USAGE,CREATE'))
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
      WHERE c.relnamespace = 'buyu_rewards'::regnamespace AND c.relkind = 'r'
        AND (NOT c.relrowsecurity
          OR has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
          OR has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
          OR has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))
    )
    OR pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.policy()
      WHERE rule_version = 1 AND points_capture IS FALSE AND coupon_issuance IS FALSE
        AND discounted_checkout IS FALSE AND points_cutoff IS NULL) THEN
    RAISE EXCEPTION 'R04/R05 requires private R02A-R03 foundation with all three controls disabled';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_stat_activity a JOIN pg_catalog.pg_locks l ON l.pid = a.pid
    WHERE a.application_name IN ('buyu-r02b-ddl-verifier','buyu-r03-ddl-verifier','buyu-r04-r05-ddl-verifier')
      AND a.pid <> pg_backend_pid() AND l.granted
  ) THEN
    RAISE EXCEPTION 'Lingering Rewards DDL verifier locks detected';
  END IF;

  -- 2. Unaffected application & Rewards baseline functions must remain untouched
  SELECT string_agg(e.signature, ', ' ORDER BY e.signature) INTO v_drift
  FROM (VALUES
    ('buyu_rewards.guard_activation()', '73822ca05e49d9b08504702e7ee6718f'),
    ('buyu_rewards.guard_ledger()', '9b054f2c88b4edf3f9d0b089e57ae0b9'),
    ('buyu_rewards.guard_profile_subject()', '5ceb1f312b960dfa7676c4b53db5485b'),
    ('buyu_rewards.policy()', 'a46e7759284facd99906cbe7b9a9f667'),
    ('buyu_rewards.point_rules()', 'd6512a678e158e6d6639aad4aca31291'),
    ('buyu_rewards.point_balance(uuid)', '3378f336fbff69b62c75576769b561c7'),
    ('public.is_active_admin()', '60e63c94aee96041e9f7ee9b92547f51'),
    ('public.log_admin_audit_internal(uuid,text,text,uuid,text,jsonb)', 'b7813f3bc4c4804e14bc0cb47fe74031'),
    ('public.is_order_payment_verified(uuid)', '3b7471ee4722a46f1870d5de1c3709f0'),
    ('public.verify_order_pickup_pin_atomic(uuid,text)', '3fc4e9fa53368a55b5be80965399284c'),
    ('public.confirm_buyer_order_receipt_atomic(uuid)', '4503a88531a4ec0a0bc060b9119ffb6c'),
    ('public.handle_new_auth_user()', 'fa97f44e3437adf62dbfed8ca2971da7')
  ) e(signature, body_hash)
  WHERE md5(pg_catalog.pg_get_functiondef(to_regprocedure(e.signature))) IS DISTINCT FROM e.body_hash;

  IF v_drift IS NOT NULL THEN
    RAISE EXCEPTION 'Unaffected baseline function drift: %', v_drift;
  END IF;

  -- 3. Preservation of unaffected core financial CHECK constraints in both states
  SELECT string_agg(e.tbl || '.' || e.conname, ', ' ORDER BY e.tbl, e.conname) INTO v_bad
  FROM (VALUES
    ('public.checkout_sessions', 'checkout_sessions_combined_subtotal_sen_check', 'CHECK ((combined_subtotal_sen >= 200))'),
    ('public.checkout_sessions', 'checkout_sessions_fpx_fee_sen_check', 'CHECK ((fpx_fee_sen = 100))'),
    ('public.checkout_sessions', 'checkout_sessions_source_check', 'CHECK ((source = ANY (ARRAY[''cart''::text, ''offer''::text])))'),
    ('public.checkout_sessions', 'checkout_sessions_status_check', 'CHECK ((status = ANY (ARRAY[''pending_payment''::text, ''paid''::text, ''expired''::text, ''cancelled''::text])))'),
    ('public.orders', 'orders_check', 'CHECK ((total_paid_sen = (subtotal_sen + fpx_fee_sen)))'),
    ('public.orders', 'orders_check1', 'CHECK (((commission_sen >= 0) AND (commission_sen <= subtotal_sen)))'),
    ('public.orders', 'orders_check2', 'CHECK ((seller_net_sen = (subtotal_sen - commission_sen)))'),
    ('public.orders', 'orders_check3', 'CHECK ((buyer_id <> seller_id))'),
    ('public.order_refunds', 'order_refunds_accounting_check', 'CHECK ((refund_amount_sen = (commission_reversal_sen + seller_deduction_sen)))'),
    ('public.order_refunds', 'order_refunds_refund_amount_sen_check', 'CHECK ((refund_amount_sen > 0))'),
    ('public.financial_adjustments', 'financial_adjustments_amount_sen_check', 'CHECK ((amount_sen >= 0))')
  ) e(tbl, conname, expected_def)
  LEFT JOIN pg_catalog.pg_constraint c
    ON c.conrelid = e.tbl::regclass AND c.conname = e.conname AND c.contype = 'c'
  WHERE c.oid IS NULL OR pg_catalog.pg_get_constraintdef(c.oid) IS DISTINCT FROM e.expected_def;

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Unaffected financial constraint drift: %', v_bad;
  END IF;

  IF NOT installed THEN
    -- 4A. Exact pre-R05 function fingerprints (LF-normalized so baseline and post-rollback match identically)
    SELECT string_agg(e.signature, ', ' ORDER BY e.signature) INTO v_drift
    FROM (VALUES
      ('buyu_rewards.guard_voucher()', 'ba00e27616dfd0c24426dc2f0843704d'),
      ('buyu_rewards.point_candidates(uuid,boolean,timestamptz,timestamptz,boolean)', '7507577a0c516ab6f5d56d2c9fc46cbc'),
      ('buyu_rewards.reconcile_member_points(uuid)', '21c34c9d0f7ba7e64576287aedcd93af'),
      ('buyu_rewards.reconcile_points_page(uuid,integer)', '66ad2d1f05761c7b9ec0cee4e6494319'),
      ('public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,boolean)', '4b59b341e86cd7b350eb28e3bdf65dba'),
      ('public.confirm_checkout_payment_atomic(uuid,text,text,integer,jsonb)', 'ce5f0b18f2e7687a27b9415199578af7'),
      ('public.create_cart_checkout_atomic(text,jsonb,uuid[])', '7472ff93f37e4743d1608f6037f6a979'),
      ('public.create_offer_checkout_atomic(uuid,text)', '92d861d11ac30df51eae4bce5cb8ca37'),
      ('public.finalize_order_refund_atomic(uuid,uuid,text,text,text)', 'e925eb50b9b520e8d2cb88db11f81071'),
      ('public.record_provider_attempt_outcome_atomic(uuid,text,text,text)', '86de46183b416f556499c5d6bb556c78')
    ) e(signature, lf_hash)
    WHERE to_regprocedure(e.signature) IS NULL
       OR md5(replace(pg_catalog.pg_get_functiondef(to_regprocedure(e.signature)), E'\r', '')) IS DISTINCT FROM e.lf_hash;

    IF v_drift IS NOT NULL THEN
      RAISE EXCEPTION 'Pre-R05 function fingerprint mismatch: %', v_drift;
    END IF;

    -- 4B. Exact pre-R05 affected constraint definitions & absence of R04/R05 objects
    SELECT string_agg(e.tbl || '.' || e.conname, ', ' ORDER BY e.tbl, e.conname) INTO v_bad
    FROM (VALUES
      ('public.checkout_sessions', 'checkout_sessions_check', 'CHECK ((total_paid_sen = (combined_subtotal_sen + fpx_fee_sen)))'),
      ('public.checkout_sessions', 'checkout_sessions_payment_status_check', 'CHECK ((payment_status = ANY (ARRAY[''pending''::text, ''paid''::text, ''failed''::text, ''expired''::text, ''late_payment_review''::text])))'),
      ('public.financial_adjustments', 'financial_adjustments_kind_check', 'CHECK ((kind = ANY (ARRAY[''refund_product''::text, ''commission_reversal''::text, ''seller_earnings_deduction''::text])))')
    ) e(tbl, conname, expected_def)
    LEFT JOIN pg_catalog.pg_constraint c
      ON c.conrelid = e.tbl::regclass AND c.conname = e.conname AND c.contype = 'c'
    WHERE c.oid IS NULL OR pg_catalog.pg_get_constraintdef(c.oid) IS DISTINCT FROM e.expected_def;

    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION 'Pre-R05 constraint definition mismatch: %', v_bad;
    END IF;

    IF to_regprocedure('public.get_my_rewards(integer,integer,integer)') IS NOT NULL
      OR to_regprocedure('public.issue_confirmed_reward_coupon(uuid,uuid,jsonb)') IS NOT NULL
      OR to_regprocedure('public.admin_reward_audit(integer)') IS NOT NULL
      OR to_regprocedure('public.create_cart_checkout_atomic(text,jsonb,uuid[],uuid)') IS NOT NULL
      OR to_regprocedure('public.create_offer_checkout_atomic(uuid,text,uuid)') IS NOT NULL
      OR to_regprocedure('public.record_late_payment_resolution_evidence_atomic(uuid,text,text,integer,text,timestamptz,jsonb)') IS NOT NULL
      OR to_regclass('buyu_rewards.reward_subsidy_recoveries') IS NOT NULL
      OR to_regclass('buyu_rewards.reward_late_payment_resolutions') IS NOT NULL
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.checkout_sessions'::regclass AND attname = 'discount_sen' AND NOT attisdropped) THEN
      RAISE EXCEPTION 'R03 pre-R04/R05 baseline is not clean';
    END IF;
    RETURN;
  END IF;

  -- 5A. Exact post-R05 function fingerprints, ownership (postgres), SECURITY DEFINER, and grants
  SELECT string_agg(e.signature, ', ' ORDER BY e.signature) INTO v_drift
  FROM (VALUES
    ('buyu_rewards.calculate_coupon_refund_split(integer,integer,integer)', '1439f424504503330b297823378a44ac', false, 'private'),
    ('buyu_rewards.guard_late_payment_resolution()', '197e7ff95df4b2794af1680e1a81dc7a', false, 'private'),
    ('buyu_rewards.guard_subsidy_recovery()', 'f564fe4c28721781dab06035af4b954e', false, 'private'),
    ('buyu_rewards.guard_voucher()', 'be1da99ebb80ea01176f9c603b5b18db', false, 'private'),
    ('buyu_rewards.point_candidates(uuid,boolean,timestamptz,timestamptz,boolean)', 'cc7d39c667f3f0d9f779a386cdbc3627', false, 'private'),
    ('buyu_rewards.reconcile_member_points(uuid)', '6b35cf2831276f6f537a598ed566ec17', false, 'private'),
    ('buyu_rewards.reconcile_points_page(uuid,integer)', 'afb7aedbff3f73212ef1f70911fff260', false, 'private'),
    ('buyu_rewards.reserve_and_allocate_checkout_voucher(uuid,uuid,uuid)', '9d3bd9887d935d972ada0731156ea71a', false, 'private'),
    ('public.get_my_rewards(integer,integer,integer)', '8b0859793f176526abde584bd3924b5c', true, 'auth_only'),
    ('public.issue_confirmed_reward_coupon(uuid,uuid,jsonb)', '833f9daae4b5ccbed7595939ea9c3cce', true, 'auth_only'),
    ('public.admin_reward_audit(integer)', 'dbfe9088447a60dc6fcc09e708f9c2c8', true, 'auth_only'),
    ('public.get_checkout_reward_coupons(uuid[],uuid)', '20817961985d0aa0bda2b17b6b67cecc', true, 'auth_only'),
    ('public.admin_reward_subsidy_report()', '7366ad548d2be07aec937ebdd1090eea', true, 'auth_only'),
    ('public.admin_issue_replacement_reward_coupon(uuid,uuid,text)', '4624a966fdd3c2d5f3e07c16a5425e94', true, 'auth_only'),
    ('public.admin_resolve_late_payment_coupon_atomic(uuid,text,text,jsonb)', '657adfca36a762dc0d646e15be1dda6a', true, 'auth_only'),
    ('public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,boolean)', '0b8f4ab01350dcfca2be1a35a868f7ce', true, 'auth_only'),
    ('public.create_cart_checkout_atomic(text,jsonb,uuid[],uuid)', '8c951129110dbf40587fdd9532348cc0', true, 'auth'),
    ('public.create_offer_checkout_atomic(uuid,text,uuid)', '61e39379f7a054c3d2521a8e8363cae1', true, 'auth'),
    ('public.confirm_checkout_payment_atomic(uuid,text,text,integer,jsonb)', 'f033875250582ec01a725d97c89c1dfa', true, 'service_only'),
    ('public.record_provider_attempt_outcome_atomic(uuid,text,text,text)', 'a936713f251b902cd37f059e61b2feb7', true, 'service_only'),
    ('public.finalize_order_refund_atomic(uuid,uuid,text,text,text)', 'ae3ee04aa687afa4e532f93527e35f05', true, 'service_only'),
    ('public.release_reserved_coupon_after_nonpayment_atomic(uuid,text,text,timestamptz,jsonb)', '2eab1f7b430f39a0a2c5d707f6e408d9', true, 'service_only'),
    ('public.record_late_payment_resolution_evidence_atomic(uuid,text,text,integer,text,timestamptz,jsonb)', '1e5bf02fb5bf20682ffdcc7d14e77c6b', true, 'service_only')
  ) e(signature, body_hash, want_secdef, grant_mode)
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(e.signature)
  WHERE p.oid IS NULL
    OR md5(pg_catalog.pg_get_functiondef(p.oid)) IS DISTINCT FROM e.body_hash
    OR pg_catalog.pg_get_userbyid(p.proowner) <> 'postgres'
    OR p.prosecdef IS DISTINCT FROM e.want_secdef
    OR has_function_privilege('anon', p.oid, 'EXECUTE')
    OR (e.grant_mode = 'private' AND (
      has_function_privilege('authenticated', p.oid, 'EXECUTE')
      OR has_function_privilege('service_role', p.oid, 'EXECUTE')
    ))
    OR (e.grant_mode = 'auth_only' AND (
      NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
      OR has_function_privilege('service_role', p.oid, 'EXECUTE')
    ))
    OR (e.grant_mode = 'auth' AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'))
    OR (e.grant_mode = 'service_only' AND (
      NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
    ));

  IF v_drift IS NOT NULL THEN
    RAISE EXCEPTION 'Post-R05 function fingerprint, ownership, or grant mismatch: %', v_drift;
  END IF;

  -- 5B. Old pre-R05 checkout overloads must be replaced
  IF to_regprocedure('public.create_cart_checkout_atomic(text,jsonb,uuid[])') IS NOT NULL
    OR to_regprocedure('public.create_offer_checkout_atomic(uuid,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'Legacy pre-R05 checkout overloads still exist';
  END IF;

  -- 5C. R05 private RLS-enabled tables (4 tables, zero API/service_role grants)
  SELECT count(*) INTO v_r04_r05_priv_tables
  FROM pg_catalog.pg_class c
  WHERE c.relnamespace = 'buyu_rewards'::regnamespace
    AND c.relkind = 'r' AND c.relrowsecurity
    AND c.relname IN (
      'reward_subsidy_recoveries', 'reward_voucher_replacements',
      'reward_coupon_nonpayment_evidence', 'reward_late_payment_resolutions'
    )
    AND NOT has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE');

  IF v_r04_r05_priv_tables <> 4 THEN
    RAISE EXCEPTION 'Expected 4 private RLS-enabled R05 tables, found %', v_r04_r05_priv_tables;
  END IF;

  -- 5D. Exact post-R05 affected CHECK constraint definitions
  SELECT string_agg(e.tbl || '.' || e.conname, ', ' ORDER BY e.tbl, e.conname) INTO v_bad
  FROM (VALUES
    ('public.checkout_sessions', 'checkout_sessions_discount_sen_check', 'CHECK (((discount_sen >= 0) AND (discount_sen <= combined_subtotal_sen)))'),
    ('public.checkout_sessions', 'checkout_sessions_total_paid_check', 'CHECK ((total_paid_sen = ((combined_subtotal_sen - discount_sen) + fpx_fee_sen)))'),
    ('public.checkout_sessions', 'checkout_sessions_payment_status_check', 'CHECK ((payment_status = ANY (ARRAY[''pending''::text, ''paid''::text, ''failed''::text, ''expired''::text, ''late_payment_review''::text, ''late_payment_refunded''::text])))'),
    ('public.orders', 'orders_discount_sen_check', 'CHECK (((discount_sen >= 0) AND (discount_sen <= subtotal_sen)))'),
    ('public.order_items', 'order_items_listing_kind_check', 'CHECK (((listing_kind IS NULL) OR (listing_kind = ANY (ARRAY[''pre_loved''::text, ''business''::text, ''service''::text]))))'),
    ('public.order_items', 'order_items_discount_sen_check', 'CHECK (((discount_sen >= 0) AND (discount_sen <= (unit_sen * quantity))))'),
    ('public.order_refunds', 'order_refunds_funding_split_check', 'CHECK (((buyer_refund_sen >= 0) AND (subsidy_recovery_sen >= 0) AND ((buyer_refund_sen + subsidy_recovery_sen) = refund_amount_sen)))'),
    ('public.financial_adjustments', 'financial_adjustments_kind_check', 'CHECK ((kind = ANY (ARRAY[''refund_product''::text, ''commission_reversal''::text, ''seller_earnings_deduction''::text, ''subsidy_recovery''::text])))')
  ) e(tbl, conname, expected_def)
  LEFT JOIN pg_catalog.pg_constraint c
    ON c.conrelid = e.tbl::regclass AND c.conname = e.conname AND c.contype = 'c'
  WHERE c.oid IS NULL OR pg_catalog.pg_get_constraintdef(c.oid) IS DISTINCT FROM e.expected_def;

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Post-R05 constraint definition mismatch: %', v_bad;
  END IF;

  -- 5E. Financial data invariants across existing & new tables
  IF EXISTS (
      SELECT 1 FROM public.checkout_sessions
      WHERE discount_sen < 0 OR discount_sen > combined_subtotal_sen
         OR total_paid_sen <> combined_subtotal_sen - discount_sen + fpx_fee_sen
    )
    OR EXISTS (SELECT 1 FROM public.orders WHERE discount_sen < 0 OR discount_sen > subtotal_sen)
    OR EXISTS (
      SELECT 1 FROM public.order_refunds
      WHERE buyer_refund_sen < 0 OR subsidy_recovery_sen < 0
         OR buyer_refund_sen + subsidy_recovery_sen <> refund_amount_sen
    ) THEN
    RAISE EXCEPTION 'Post-R05 financial data invariant violation detected';
  END IF;
END
$r04_r05_catalog$;

SELECT CASE WHEN current_setting('buyu_verify.r04_r05_installed')::boolean THEN 'R04_R05_INSTALLED_PASS'
  ELSE 'R04_R05_ABSENT_PASS' END;
