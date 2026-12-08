-- psql include. Caller supplies r06_installed ('true' or 'false') inside a bounded transaction.
SET LOCAL search_path = public, extensions;
SELECT set_config('buyu_verify.r06_installed', :'r06_installed', true);

DO $r06_catalog$
DECLARE
  installed boolean := current_setting('buyu_verify.r06_installed')::boolean;
  v_drift text;
  v_bad text;
  v_r06_priv_tables integer;
BEGIN
  -- 1. R02A-R05 private boundary & all three global Rewards controls OFF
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
    RAISE EXCEPTION 'R06 requires private R02A-R05 foundation with all three global controls disabled';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_stat_activity a JOIN pg_catalog.pg_locks l ON l.pid = a.pid
    WHERE a.application_name IN ('buyu-r02b-ddl-verifier','buyu-r03-ddl-verifier','buyu-r04-r05-ddl-verifier','buyu-r06-ddl-verifier')
      AND a.pid <> pg_backend_pid() AND l.granted
  ) THEN
    RAISE EXCEPTION 'Lingering Rewards DDL verifier locks detected';
  END IF;

  -- 2. Unaffected R02A-R05 prerequisite functions must remain byte-exact
  SELECT string_agg(e.signature, ', ' ORDER BY e.signature) INTO v_drift
  FROM (VALUES
    ('buyu_rewards.policy()', 'a46e7759284facd99906cbe7b9a9f667'),
    ('buyu_rewards.point_rules()', 'd6512a678e158e6d6639aad4aca31291'),
    ('buyu_rewards.point_balance(uuid)', '3378f336fbff69b62c75576769b561c7'),
    ('buyu_rewards.guard_voucher()', 'be1da99ebb80ea01176f9c603b5b18db'),
    ('buyu_rewards.guard_subsidy_recovery()', 'f564fe4c28721781dab06035af4b954e'),
    ('buyu_rewards.guard_late_payment_resolution()', '197e7ff95df4b2794af1680e1a81dc7a'),
    ('buyu_rewards.calculate_coupon_refund_split(integer,integer,integer)', '1439f424504503330b297823378a44ac'),
    ('public.issue_confirmed_reward_coupon(uuid,uuid,jsonb)', '833f9daae4b5ccbed7595939ea9c3cce'),
    ('public.admin_reward_audit(integer)', 'dbfe9088447a60dc6fcc09e708f9c2c8'),
    ('public.admin_reward_subsidy_report()', '7366ad548d2be07aec937ebdd1090eea'),
    ('public.admin_issue_replacement_reward_coupon(uuid,uuid,text)', '4624a966fdd3c2d5f3e07c16a5425e94'),
    ('public.admin_resolve_late_payment_coupon_atomic(uuid,text,text,jsonb)', '657adfca36a762dc0d646e15be1dda6a'),
    ('public.record_late_payment_resolution_evidence_atomic(uuid,text,text,integer,text,timestamptz,jsonb)', '1e5bf02fb5bf20682ffdcc7d14e77c6b'),
    ('public.release_reserved_coupon_after_nonpayment_atomic(uuid,text,text,timestamptz,jsonb)', '2eab1f7b430f39a0a2c5d707f6e408d9'),
    ('public.create_cart_checkout_atomic(text,jsonb,uuid[],uuid)', '8c951129110dbf40587fdd9532348cc0'),
    ('public.create_offer_checkout_atomic(uuid,text,uuid)', '61e39379f7a054c3d2521a8e8363cae1'),
    ('public.confirm_checkout_payment_atomic(uuid,text,text,integer,jsonb)', 'f033875250582ec01a725d97c89c1dfa'),
    ('public.admin_resolve_order_dispute_atomic(uuid,text,text,integer,text,boolean,boolean)', '0b8f4ab01350dcfca2be1a35a868f7ce'),
    ('public.record_provider_attempt_outcome_atomic(uuid,text,text,text)', 'a936713f251b902cd37f059e61b2feb7'),
    ('public.finalize_order_refund_atomic(uuid,uuid,text,text,text)', 'ae3ee04aa687afa4e532f93527e35f05')
  ) e(signature, body_hash)
  WHERE to_regprocedure(e.signature) IS NULL
     OR md5(pg_catalog.pg_get_functiondef(to_regprocedure(e.signature))) IS DISTINCT FROM e.body_hash;

  IF v_drift IS NOT NULL THEN
    RAISE EXCEPTION 'Unaffected R02A-R05 prerequisite function drift: %', v_drift;
  END IF;

  IF NOT installed THEN
    -- 3A. Exact pre-R06 fingerprints of the 5 functions R06 updates
    SELECT string_agg(e.signature, ', ' ORDER BY e.signature) INTO v_drift
    FROM (VALUES
      ('buyu_rewards.guard_activation()', '73822ca05e49d9b08504702e7ee6718f'),
      ('buyu_rewards.reserve_and_allocate_checkout_voucher(uuid,uuid,uuid)', '9d3bd9887d935d972ada0731156ea71a'),
      ('public.get_checkout_reward_coupons(uuid[],uuid)', '20817961985d0aa0bda2b17b6b67cecc'),
      ('public.get_my_rewards(integer,integer,integer)', '8b0859793f176526abde584bd3924b5c'),
      ('public.issue_reward_coupon(uuid,uuid)', '3654abc950f00f4f104828f851e3d45e')
    ) e(signature, body_hash)
    WHERE to_regprocedure(e.signature) IS NULL
       OR md5(pg_catalog.pg_get_functiondef(to_regprocedure(e.signature))) IS DISTINCT FROM e.body_hash;

    IF v_drift IS NOT NULL THEN
      RAISE EXCEPTION 'Pre-R06 function fingerprint mismatch: %', v_drift;
    END IF;

    -- 3B. Confirm R06 objects are completely absent
    IF to_regclass('buyu_rewards.sandbox_verification_campaigns') IS NOT NULL
      OR to_regclass('buyu_rewards.sandbox_verification_allowlist') IS NOT NULL
      OR to_regclass('buyu_rewards.sandbox_verification_evidence') IS NOT NULL
      OR to_regclass('buyu_rewards.worker_checkpoints') IS NOT NULL
      OR to_regprocedure('public.run_rewards_points_worker_batch(integer)') IS NOT NULL
      OR to_regprocedure('public.run_rewards_coupon_expiry_batch(integer)') IS NOT NULL
      OR to_regprocedure('public.get_rewards_unresolved_reservations_batch(integer,integer)') IS NOT NULL
      OR to_regprocedure('public.get_rewards_ops_health()') IS NOT NULL
      OR to_regprocedure('public.admin_get_late_payment_reviews()') IS NOT NULL
      OR to_regprocedure('buyu_rewards.record_sandbox_verification(uuid,uuid,uuid,uuid,text)') IS NOT NULL THEN
      RAISE EXCEPTION 'Pre-R06 baseline is not clean';
    END IF;
    RETURN;
  END IF;

  -- 4A. Exact post-R06 function fingerprints (LF-normalized), ownership (postgres), SECURITY DEFINER, and grants
  SELECT string_agg(e.signature, ', ' ORDER BY e.signature) INTO v_drift
  FROM (VALUES
    ('buyu_rewards.guard_activation()', 'b38810da731793cb5ae123bae0110e2f', false, 'private'),
    ('buyu_rewards.record_sandbox_verification(uuid,uuid,uuid,uuid,text)', '666434feeb5e000afbc731995d5f0c79', false, 'private'),
    ('buyu_rewards.register_sandbox_campaign()', 'd6f97fb7fe35d71c323812f776024db6', false, 'private'),
    ('buyu_rewards.reserve_and_allocate_checkout_voucher(uuid,uuid,uuid)', '680a48523c95ed5e18d4706c9ab8f91b', false, 'private'),
    ('buyu_rewards.sandbox_campaign(uuid)', 'cccac514fda934833bd1914a917ae226', false, 'private'),
    ('buyu_rewards.sandbox_verification_allowed(uuid,uuid)', '00cddf781add536b3ba6a570b5845540', false, 'private'),
    ('buyu_rewards.sandbox_verification_member_active(uuid)', '61a544cb76a214d6e8c1a22e87bc31a0', false, 'private'),
    ('public.admin_get_late_payment_reviews()', '6591a31d33b8eecb45eba50cdfbdc611', true, 'auth_only'),
    ('public.get_checkout_reward_coupons(uuid[],uuid)', '0c35730845a488629f4dac8fbf84b7ad', true, 'auth_only'),
    ('public.get_my_rewards(integer,integer,integer)', '74816493a1dbf2614b00de22810d168b', true, 'auth_only'),
    ('public.issue_reward_coupon(uuid,uuid)', 'afa37df94ca5f16d3a5bbed87c7b2a59', true, 'auth_only'),
    ('public.get_rewards_ops_health()', '7a574c5ccfac153100917008a3ccb4e9', true, 'service_only'),
    ('public.get_rewards_unresolved_reservations_batch(integer,integer)', 'a7fc56957661ae42fa9e84136e56aefe', true, 'service_only'),
    ('public.run_rewards_coupon_expiry_batch(integer)', 'a504538a66965f8a72f7191b04d1982c', true, 'service_only'),
    ('public.run_rewards_points_worker_batch(integer)', 'db524a133bd18cc1875f744d9d96878f', true, 'service_only')
  ) e(signature, lf_hash, want_secdef, grant_mode)
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(e.signature)
  WHERE p.oid IS NULL
    OR md5(replace(pg_catalog.pg_get_functiondef(p.oid), E'\r', '')) IS DISTINCT FROM e.lf_hash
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
    OR (e.grant_mode = 'service_only' AND (
      NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
      OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
    ));

  IF v_drift IS NOT NULL THEN
    RAISE EXCEPTION 'Post-R06 function fingerprint, ownership, or grant mismatch: %', v_drift;
  END IF;

  -- 4B. All 4 R06 private RLS-enabled tables with zero API/service_role grants
  SELECT count(*) INTO v_r06_priv_tables
  FROM pg_catalog.pg_class c
  WHERE c.relnamespace = 'buyu_rewards'::regnamespace
    AND c.relkind = 'r' AND c.relrowsecurity
    AND c.relname IN (
      'sandbox_verification_campaigns', 'sandbox_verification_allowlist',
      'sandbox_verification_evidence', 'worker_checkpoints'
    )
    AND NOT has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege('service_role', c.oid, 'SELECT,INSERT,UPDATE,DELETE');

  IF v_r06_priv_tables <> 4 THEN
    RAISE EXCEPTION 'Expected 4 private RLS-enabled R06 tables, found %', v_r06_priv_tables;
  END IF;

  -- 4C. Exact R06 CHECK constraint definitions
  SELECT string_agg(e.tbl || '.' || e.conname, ', ' ORDER BY e.tbl, e.conname) INTO v_bad
  FROM (VALUES
    ('buyu_rewards.sandbox_verification_allowlist', 'sandbox_verification_allowlist_check', 'CHECK (((expires_at > created_at) AND (expires_at <= (created_at + ''04:00:00''::interval))))'),
    ('buyu_rewards.sandbox_verification_allowlist', 'sandbox_verification_allowlist_reason_check', 'CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))'),
    ('buyu_rewards.sandbox_verification_campaigns', 'sandbox_verification_campaigns_budget_ceiling_sen_check', 'CHECK ((budget_ceiling_sen > 0))'),
    ('buyu_rewards.sandbox_verification_evidence', 'sandbox_verification_evidence_review_reference_check', 'CHECK (((length(btrim(review_reference)) >= 1) AND (length(btrim(review_reference)) <= 500)))'),
    ('buyu_rewards.sandbox_verification_evidence', 'sandbox_verification_evidence_singleton_check', 'CHECK (singleton)'),
    ('buyu_rewards.worker_checkpoints', 'worker_checkpoints_error_count_check', 'CHECK ((error_count >= 0))'),
    ('buyu_rewards.worker_checkpoints', 'worker_checkpoints_processed_count_check', 'CHECK ((processed_count >= 0))'),
    ('buyu_rewards.worker_checkpoints', 'worker_checkpoints_worker_name_check', 'CHECK ((worker_name = ANY (ARRAY[''points_reconciliation''::text, ''coupon_expiry''::text, ''reservation_reconciliation''::text])))')
  ) e(tbl, conname, expected_def)
  LEFT JOIN pg_catalog.pg_constraint c
    ON c.conrelid = e.tbl::regclass AND c.conname = e.conname AND c.contype = 'c'
  WHERE c.oid IS NULL OR pg_catalog.pg_get_constraintdef(c.oid) IS DISTINCT FROM e.expected_def;

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Post-R06 constraint definition mismatch: %', v_bad;
  END IF;
END
$r06_catalog$;

SELECT CASE WHEN current_setting('buyu_verify.r06_installed')::boolean THEN 'R06_INSTALLED_PASS'
  ELSE 'R06_ABSENT_PASS' END;
