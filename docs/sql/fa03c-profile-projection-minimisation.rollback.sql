BEGIN;
-- Approved rollback only: restores the original authenticated projection.
REVOKE SELECT (id, display_name, avatar_url) ON public.public_profiles FROM authenticated;
GRANT ALL PRIVILEGES
  ON public.public_profiles TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
