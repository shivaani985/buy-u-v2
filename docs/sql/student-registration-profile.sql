-- Proposed migration. Apply only after owner approval, before releasing the app change.
BEGIN;

SET LOCAL lock_timeout = '5s';
LOCK TABLE auth.users IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.profiles IN SHARE MODE;

DO $preflight$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.profiles p JOIN auth.users u ON u.id = p.id
    WHERE p.university_role = 'student' AND u.email_confirmed_at IS NULL
      AND p.matric_number IS NOT NULL
      AND regexp_replace(p.matric_number, '^[[:space:]]+|[[:space:]]+$', '', 'g') <> ''
  ) THEN
    RAISE EXCEPTION 'Unconfirmed student profiles already hold matric numbers; review before applying';
  END IF;
END;
$preflight$;

-- Legacy values stay untouched. Any conflicting student rows make the migration fail.
CREATE UNIQUE INDEX profiles_student_matric_number_uidx
  ON public.profiles ((nullif(upper(regexp_replace(matric_number, '^[[:space:]]+|[[:space:]]+$', '', 'g')), '')))
  WHERE university_role = 'student' AND matric_number IS NOT NULL;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_email text := lower(trim(coalesce(new.email, '')));
  v_role text;
  v_full_name text := trim(coalesce(new.raw_user_meta_data->>'full_name', 'UMS Member'));
  v_display_name text := nullif(trim(coalesce(new.raw_user_meta_data->>'display_name', '')), '');
  v_matric text := nullif(upper(trim(coalesce(new.raw_user_meta_data->>'matric_number', ''))), '');
  v_faculty text;
  v_is_admin boolean := coalesce((new.raw_app_meta_data->>'is_admin')::boolean, false);
BEGIN
  IF v_email LIKE '%@iluv.ums.edu.my' THEN
    v_role := 'student';
  ELSIF v_email LIKE '%@ums.edu.my' THEN
    v_role := 'staff';
  ELSIF v_is_admin THEN
    v_role := 'staff';
  ELSE
    RAISE EXCEPTION 'Registration requires an exact @iluv.ums.edu.my (student) or @ums.edu.my (staff) email address.';
  END IF;

  IF v_role = 'student' AND NOT v_is_admin THEN
    v_faculty := new.raw_user_meta_data->>'faculty';
    v_matric := nullif(upper(regexp_replace(new.raw_user_meta_data->>'matric_number', '^[[:space:]]+|[[:space:]]+$', '', 'g')), '');
    IF v_faculty IS NULL OR v_faculty NOT IN ('FKI', 'FKAL') THEN
      RAISE EXCEPTION 'INVALID_STUDENT_FACULTY' USING ERRCODE = '23514';
    END IF;
    IF v_matric IS NULL OR v_matric !~ '^[A-Z0-9-]{4,20}$' THEN
      RAISE EXCEPTION 'INVALID_STUDENT_MATRIC' USING ERRCODE = '23514';
    END IF;
    IF new.email_confirmed_at IS NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.profiles
        WHERE university_role = 'student' AND matric_number IS NOT NULL
          AND nullif(upper(regexp_replace(matric_number, '^[[:space:]]+|[[:space:]]+$', '', 'g')), '') = v_matric
      ) THEN
        RAISE EXCEPTION 'STUDENT_MATRIC_UNAVAILABLE' USING ERRCODE = '23505';
      END IF;
      -- The declared number stays in Auth signup metadata until email confirmation.
      v_matric := NULL;
    END IF;
  END IF;

  IF char_length(v_full_name) < 2 THEN
    v_full_name := 'UMS Member';
  END IF;

  INSERT INTO public.profiles (id, email, university_role, full_name, display_name, matric_number, faculty)
  VALUES (new.id, v_email, v_role, v_full_name, v_display_name, v_matric, v_faculty)
  ON CONFLICT (id) DO NOTHING;

  IF v_is_admin THEN
    INSERT INTO public.admin_users (user_id, active)
    VALUES (new.id, true)
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  RETURN new;
END;
$function$;

CREATE FUNCTION public.claim_student_matric_on_email_confirmation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_faculty text := new.raw_user_meta_data->>'faculty';
  v_matric text := nullif(upper(regexp_replace(new.raw_user_meta_data->>'matric_number', '^[[:space:]]+|[[:space:]]+$', '', 'g')), '');
  v_constraint text;
BEGIN
  IF lower(btrim(coalesce(new.email, ''))) NOT LIKE '%@iluv.ums.edu.my'
    OR v_faculty IS NULL OR v_faculty NOT IN ('FKI', 'FKAL')
    OR v_matric IS NULL OR v_matric !~ '^[A-Z0-9-]{4,20}$' THEN
    RETURN new;
  END IF;

  UPDATE public.profiles
  SET matric_number = v_matric
  WHERE id = new.id AND university_role = 'student' AND faculty = v_faculty AND matric_number IS NULL;
  RETURN new;
EXCEPTION WHEN unique_violation THEN
  GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
  IF v_constraint IS DISTINCT FROM 'profiles_student_matric_number_uidx' THEN
    RAISE;
  END IF;
  -- Let email verification finish; the member can use the existing one-time form.
  RETURN new;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_student_matric_on_email_confirmation() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_claim_student_matric_on_email_confirmation
AFTER UPDATE OF email_confirmed_at ON auth.users
FOR EACH ROW
WHEN (old.email_confirmed_at IS NULL AND new.email_confirmed_at IS NOT NULL)
EXECUTE FUNCTION public.claim_student_matric_on_email_confirmation();

COMMIT;
