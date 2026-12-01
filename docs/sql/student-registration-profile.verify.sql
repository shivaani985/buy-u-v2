-- Rollback-only. Run as project owner against a staging clone of the pre-migration schema.
BEGIN;

CREATE TEMP TABLE student_registration_fixture (
  legacy uuid NOT NULL,
  missing uuid NOT NULL,
  nonce text NOT NULL,
  legacy_snapshot jsonb,
  missing_snapshot jsonb
) ON COMMIT DROP;

INSERT INTO student_registration_fixture (legacy, missing, nonce)
VALUES (gen_random_uuid(), gen_random_uuid(), substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));

INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data)
SELECT legacy, 'reg-legacy-' || nonce || '@iluv.ums.edu.my', now(),
       jsonb_build_object('matric_number', 'L' || upper(nonce)), '{}'::jsonb
FROM student_registration_fixture
UNION ALL
SELECT missing, 'reg-missing-' || nonce || '@iluv.ums.edu.my', now(), '{}'::jsonb, '{}'::jsonb
FROM student_registration_fixture;

UPDATE public.profiles p
SET faculty = 'Historical faculty', matric_number = E' \tL' || lower(f.nonce) || E'\r\n '
FROM student_registration_fixture f WHERE p.id = f.legacy;

UPDATE student_registration_fixture f
SET legacy_snapshot = (SELECT to_jsonb(p) FROM public.profiles p WHERE p.id = f.legacy),
    missing_snapshot = (SELECT to_jsonb(p) FROM public.profiles p WHERE p.id = f.missing);

-- BEGIN EMBEDDED MIGRATION BODY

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

-- END EMBEDDED MIGRATION BODY

DO $verify$
DECLARE
  f student_registration_fixture%ROWTYPE;
  pending_first uuid := gen_random_uuid();
  pending_second uuid := gen_random_uuid();
  clean_student uuid := gen_random_uuid();
  staff uuid := gen_random_uuid();
  admin uuid := gen_random_uuid();
  invalid_id uuid;
  test_case record;
  claimed text;
  clean_matric text;
  manual_matric text;
  affected integer;
BEGIN
  SELECT * INTO STRICT f FROM student_registration_fixture;
  claimed := 'P' || upper(f.nonce);
  clean_matric := 'C' || upper(f.nonce);
  manual_matric := 'M' || upper(f.nonce);

  IF (SELECT to_jsonb(p) FROM public.profiles p WHERE id = f.legacy) IS DISTINCT FROM f.legacy_snapshot
    OR (SELECT to_jsonb(p) FROM public.profiles p WHERE id = f.missing) IS DISTINCT FROM f.missing_snapshot THEN
    RAISE EXCEPTION 'Migration changed an existing profile';
  END IF;

  FOR test_case IN
    SELECT * FROM (VALUES
      ('missing-faculty', jsonb_build_object('matric_number', clean_matric), '23514', 'INVALID_STUDENT_FACULTY'),
      ('bad-faculty', jsonb_build_object('faculty', 'FKJ', 'matric_number', clean_matric), '23514', 'INVALID_STUDENT_FACULTY'),
      ('missing-matric', jsonb_build_object('faculty', 'FKI'), '23514', 'INVALID_STUDENT_MATRIC'),
      ('bad-matric', jsonb_build_object('faculty', 'FKI', 'matric_number', 'A/B12'), '23514', 'INVALID_STUDENT_MATRIC'),
      ('legacy-duplicate', jsonb_build_object('faculty', 'FKI', 'matric_number', 'l' || f.nonce), '23505', 'STUDENT_MATRIC_UNAVAILABLE')
    ) AS cases(label, meta, expected_state, expected_message)
  LOOP
    invalid_id := gen_random_uuid();
    BEGIN
      INSERT INTO auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
      VALUES (invalid_id, 'reg-' || test_case.label || '-' || f.nonce || '@iluv.ums.edu.my',
              test_case.meta, '{}'::jsonb);
      RAISE EXCEPTION 'Invalid signup succeeded: %', test_case.label;
    EXCEPTION WHEN check_violation OR unique_violation THEN
      IF SQLSTATE <> test_case.expected_state OR SQLERRM <> test_case.expected_message THEN
        RAISE;
      END IF;
    END;
    IF EXISTS (SELECT 1 FROM auth.users WHERE id = invalid_id)
       OR EXISTS (SELECT 1 FROM public.profiles WHERE id = invalid_id) THEN
      RAISE EXCEPTION 'Failed signup left a record';
    END IF;
  END LOOP;

  INSERT INTO auth.users (id, email, raw_user_meta_data, raw_app_meta_data)
  VALUES
    (pending_first, 'reg-first-' || f.nonce || '@iluv.ums.edu.my',
      jsonb_build_object('faculty', 'FKI', 'matric_number', lower(claimed)), '{}'::jsonb),
    (pending_second, 'reg-second-' || f.nonce || '@iluv.ums.edu.my',
      jsonb_build_object('faculty', 'FKAL', 'matric_number', E'\t ' || lower(claimed) || E'\n'), '{}'::jsonb),
    (clean_student, 'reg-clean-' || f.nonce || '@iluv.ums.edu.my',
      jsonb_build_object('faculty', 'FKI', 'matric_number', clean_matric), '{}'::jsonb),
    (staff, 'reg-staff-' || f.nonce || '@ums.edu.my', '{}'::jsonb, '{}'::jsonb),
    (admin, 'reg-admin-' || f.nonce || '@example.test', '{}'::jsonb, '{"is_admin":true}'::jsonb);

  IF (SELECT count(*) FROM public.profiles
      WHERE id IN (pending_first, pending_second, clean_student) AND matric_number IS NULL) <> 3 THEN
    RAISE EXCEPTION 'A pending signup claimed a matric number';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = staff AND university_role = 'staff'
                 AND faculty IS NULL AND matric_number IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = admin AND active) THEN
    RAISE EXCEPTION 'Staff or admin provisioning changed';
  END IF;

  UPDATE auth.users SET email_confirmed_at = now() WHERE id IN (pending_second, clean_student);
  UPDATE auth.users SET email_confirmed_at = now() WHERE id = pending_first;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = pending_second AND faculty = 'FKAL' AND matric_number = claimed)
    OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = clean_student AND faculty = 'FKI' AND matric_number = clean_matric)
    OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = pending_first AND faculty = 'FKI' AND matric_number IS NULL)
    OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = pending_first AND email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Email confirmation or duplicate-claim recovery failed';
  END IF;

  BEGIN
    UPDATE public.profiles SET matric_number = E'\t ' || lower(claimed) || E'\n'
    WHERE id = f.missing AND university_role = 'student' AND status = 'active' AND matric_number IS NULL;
    RAISE EXCEPTION 'Profile completion accepted a duplicate matric';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  UPDATE public.profiles SET matric_number = manual_matric
  WHERE id = f.missing AND university_role = 'student' AND status = 'active' AND matric_number IS NULL;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Existing missing matric could not be completed'; END IF;
  UPDATE public.profiles SET matric_number = clean_matric
  WHERE id = f.missing AND university_role = 'student' AND status = 'active' AND matric_number IS NULL;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Existing matric was overwritten'; END IF;

  UPDATE public.profiles SET matric_number = 'R' || upper(f.nonce)
  WHERE id = pending_first AND university_role = 'student' AND status = 'active' AND matric_number IS NULL;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'Conflicting signup could not complete identity'; END IF;

  PERFORM set_config('request.jwt.claim.sub', clean_student::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', clean_student, 'role', 'authenticated')::text, true);
  PERFORM set_config('student_registration.test_owner', clean_student::text, true);
  PERFORM set_config('student_registration.test_other', pending_second::text, true);
END;
$verify$;

SET LOCAL ROLE authenticated;
DO $verify_profile_rls$
DECLARE
  owner_id uuid := current_setting('student_registration.test_owner')::uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = owner_id AND matric_number IS NOT NULL)
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = current_setting('student_registration.test_other')::uuid) THEN
    RAISE EXCEPTION 'Profile SELECT privacy changed';
  END IF;
  BEGIN
    UPDATE public.profiles SET matric_number = 'NO-REASSIGN' WHERE id = owner_id;
    RAISE EXCEPTION 'Authenticated role changed a locked matric';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$verify_profile_rls$;
RESET ROLE;

ROLLBACK;
