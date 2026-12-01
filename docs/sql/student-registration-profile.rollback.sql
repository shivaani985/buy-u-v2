-- Restore the pre-migration signup handler. Preserve all existing profile values.
BEGIN;

SET LOCAL lock_timeout = '5s';
LOCK TABLE auth.users IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.profiles IN SHARE MODE;

DROP TRIGGER trg_claim_student_matric_on_email_confirmation ON auth.users;
DROP FUNCTION public.claim_student_matric_on_email_confirmation();
DROP INDEX public.profiles_student_matric_number_uidx;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_email text := lower(trim(coalesce(new.email, '')));
  v_role text;
  v_full_name text := trim(coalesce(new.raw_user_meta_data->>'full_name', 'UMS Member'));
  v_display_name text := nullif(trim(coalesce(new.raw_user_meta_data->>'display_name', '')), '');
  v_matric text := nullif(upper(trim(coalesce(new.raw_user_meta_data->>'matric_number', ''))), '');
  v_is_admin boolean := coalesce((new.raw_app_meta_data->>'is_admin')::boolean, false);
begin
  if v_email like '%@iluv.ums.edu.my' then
    v_role := 'student';
  elsif v_email like '%@ums.edu.my' then
    v_role := 'staff';
  elsif v_is_admin then
    v_role := 'staff';
  else
    raise exception 'Registration requires an exact @iluv.ums.edu.my (student) or @ums.edu.my (staff) email address.';
  end if;

  if char_length(v_full_name) < 2 then
    v_full_name := 'UMS Member';
  end if;

  insert into public.profiles (id, email, university_role, full_name, display_name, matric_number)
  values (new.id, v_email, v_role, v_full_name, v_display_name, v_matric)
  on conflict (id) do nothing;

  if v_is_admin then
    insert into public.admin_users (user_id, active)
    values (new.id, true)
    on conflict (user_id) do nothing;
  end if;

  return new;
end;
$function$;

COMMIT;
