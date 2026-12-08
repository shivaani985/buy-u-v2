-- Buy-U Website (duwwlcpdidrxkixvflag). Run in a fresh session after an approved installation.
BEGIN READ ONLY;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';
SET LOCAL search_path = public, extensions;

DO $post_install$
DECLARE
  rewards_schema oid := 'buyu_rewards'::regnamespace;
  profile_table regclass := 'public.profiles'::regclass;
  drift text;
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = profile_table AND a.attname = 'reward_subject_id'
        AND a.atttypid = 'uuid'::regtype AND a.attnotnull AND NOT a.atthasdef AND NOT a.attisdropped
    ) OR EXISTS (SELECT 1 FROM public.profiles WHERE reward_subject_id IS NULL)
    OR (SELECT count(*) FROM pg_catalog.pg_constraint c
        WHERE c.conrelid = profile_table AND c.contype = 'u' AND c.convalidated
          AND c.conname IN ('profiles_reward_subject_id_key', 'profiles_reward_member_subject_key')) <> 2
    OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger t
      WHERE t.tgrelid = profile_table AND t.tgname = 'rewards_guard_profile_subject' AND t.tgenabled = 'O'
        AND t.tgfoid = 'buyu_rewards.guard_profile_subject()'::regprocedure
    ) THEN
    RAISE EXCEPTION 'R02A profile backfill, identity constraints, or trigger check failed';
  END IF;

  IF (SELECT count(*) FROM pg_catalog.pg_class WHERE relnamespace = rewards_schema AND relkind IN ('r','p')) <> 3
    OR (SELECT count(*) FROM pg_catalog.pg_class WHERE relnamespace = rewards_schema AND relkind = 'r' AND relrowsecurity
      AND relname IN ('reward_point_ledger', 'reward_user_vouchers', 'reward_voucher_campaigns')) <> 3
    OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
      WHERE c.relnamespace = rewards_schema
    ) OR EXISTS (
      SELECT 1 FROM (VALUES ('anon'), ('authenticated'), ('service_role')) roles(name)
      WHERE pg_catalog.has_schema_privilege(roles.name, rewards_schema, 'USAGE,CREATE')
    ) OR pg_catalog.has_column_privilege('authenticated', profile_table, 'reward_subject_id', 'UPDATE')
    OR NOT pg_catalog.has_table_privilege('authenticated', profile_table, 'SELECT')
    OR NOT pg_catalog.has_column_privilege('authenticated', profile_table, 'display_name', 'UPDATE')
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_point_ledger)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_user_vouchers)
    OR EXISTS (SELECT 1 FROM buyu_rewards.reward_voucher_campaigns) THEN
    RAISE EXCEPTION 'R02A empty private RLS foundation check failed';
  END IF;

  IF pg_catalog.to_regclass('buyu_rewards.initial_points_activation') IS NOT NULL
    OR (SELECT count(*) FROM buyu_rewards.policy()) <> 1
    OR NOT EXISTS (SELECT 1 FROM buyu_rewards.policy()
      WHERE rule_version = 1 AND points_capture IS FALSE AND coupon_issuance IS FALSE
        AND discounted_checkout IS FALSE AND points_cutoff IS NULL) THEN
    RAISE EXCEPTION 'R02A policy is not fully disabled';
  END IF;

  SELECT string_agg(expected.name, ', ' ORDER BY expected.name) INTO drift
  FROM (VALUES
    ('admin_resolve_order_dispute_atomic', '204babbccd6e234bf5f9c259a95c2faf'),
    ('claim_student_matric_on_email_confirmation', '4095bf2a030927174c6d16a1a3f45fb9'),
    ('confirm_buyer_order_receipt_atomic', '4503a88531a4ec0a0bc060b9119ffb6c'),
    ('confirm_checkout_payment_atomic', 'ce5f0b18f2e7687a27b9415199578af7'),
    ('create_cart_checkout_atomic', '7472ff93f37e4743d1608f6037f6a979'),
    ('create_offer_checkout_atomic', '870dfec356bc211ba55d59a8faef6ddf'),
    ('finalize_order_refund_atomic', 'a1c444a23a6967c48dd5d9eb48dc6f86'),
    ('guard_profile_sensitive_columns', '8f15cbab8a8c70cefefe876b45fb91ca'),
    ('guard_profile_system_fields_trigger', 'a7b34a7849125cdffb98b91b1ac1a8d9'),
    ('handle_new_auth_user', 'fa97f44e3437adf62dbfed8ca2971da7'),
    ('is_order_payment_verified', '3b7471ee4722a46f1870d5de1c3709f0'),
    ('phase_ib_notify_late_payment', 'e51bccd1559cec5233a2e6ff92d9a217'),
    ('set_updated_at', '8de7ae383447503e8949149bfb3f0efb'),
    ('verify_order_pickup_pin_atomic', '3fc4e9fa53368a55b5be80965399284c')
  ) expected(name, fingerprint)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = expected.name
      AND md5(pg_catalog.pg_get_functiondef(p.oid)) = expected.fingerprint
  );
  IF drift IS NOT NULL THEN
    RAISE EXCEPTION 'Existing RPC or trigger function changed from the reviewed baseline: %', drift;
  END IF;
END
$post_install$;

SELECT 'R02A installed with empty private tables and all three controls off' AS result;
SELECT rule_version, points_capture, coupon_issuance, discounted_checkout, points_cutoff
FROM buyu_rewards.policy();

ROLLBACK;
