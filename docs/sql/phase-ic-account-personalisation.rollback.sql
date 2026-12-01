BEGIN;

DROP FUNCTION IF EXISTS public.get_member_recommendations(uuid[]);
DROP FUNCTION IF EXISTS public.save_member_category_interests(text[]);
-- Keep the bucket and its deny policy to preserve existing photos privately.
-- Remove the bucket via the Storage API if independently confirmed empty and
-- no longer needed. Existing interests and profile references are retained.
COMMIT;
