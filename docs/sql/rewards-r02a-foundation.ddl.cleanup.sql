-- Buy-U Website (duwwlcpdidrxkixvflag). Run on a fresh connection after the DDL verifier exits.
-- Each result column below must be true. This file only reads catalogs.
BEGIN READ ONLY;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';
SET LOCAL idle_in_transaction_session_timeout = '10s';
SET LOCAL transaction_timeout = '15s';

SELECT
  pg_catalog.to_regnamespace('buyu_rewards') IS NULL AS no_rewards_schema,
  NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.profiles'::regclass
      AND attname = 'reward_subject_id' AND NOT attisdropped
  ) AS no_profile_subject_column,
  NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = 'public.profiles'::regclass
      AND conname IN ('profiles_reward_subject_id_key', 'profiles_reward_member_subject_key')
  ) AND pg_catalog.to_regclass('public.profiles_reward_subject_id_key') IS NULL
    AND pg_catalog.to_regclass('public.profiles_reward_member_subject_key') IS NULL AS no_rewards_profile_keys,
  NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'public.profiles'::regclass
      AND tgname = 'rewards_guard_profile_subject'
  ) AS no_rewards_profile_trigger,
  NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_stat_activity a
    JOIN pg_catalog.pg_locks l ON l.pid = a.pid
    WHERE a.application_name = 'buyu-r02a-ddl-verifier'
      AND l.relation IN ('public.profiles'::regclass, 'public.checkout_sessions'::regclass, 'public.admin_audit_logs'::regclass)
  ) AS no_verifier_relation_locks;

ROLLBACK;
