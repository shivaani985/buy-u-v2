BEGIN;
-- Narrow member discovery. Authorized storefront and participant enrichments stay server-scoped.
REVOKE ALL PRIVILEGES ON public.public_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, display_name, avatar_url) ON public.public_profiles TO authenticated;
DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.public_profiles', 'SELECT')
     OR has_any_column_privilege('anon', 'public.public_profiles', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.public_profiles', 'SELECT')
     OR EXISTS (
       SELECT 1 FROM pg_attribute
       WHERE attrelid = 'public.public_profiles'::regclass AND attnum > 0 AND NOT attisdropped
         AND has_column_privilege('authenticated', attrelid, attnum, 'SELECT')
             IS DISTINCT FROM (attname IN ('id', 'display_name', 'avatar_url'))
     ) THEN
    RAISE EXCEPTION 'Profile projection privileges do not match the reviewed contract';
  END IF;
END
$$;
NOTIFY pgrst, 'reload schema';
COMMIT;
