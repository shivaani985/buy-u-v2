-- =============================================================================
-- Buy-U Phase AD07 / AD07-B — Admin Reports Workflow, Integrity & Notifications
-- =============================================================================
-- Preserves existing schema data, standalone moderation behavior, financial
-- records, and historical reports while enforcing:
--   1. Separate member-facing decision_reason vs. private internal admin_notes.
--   2. Strict notification insertion helper (no silent swallow of DB errors).
--   3. Target-owner submission notifications (listing, free_notice, user, review)
--      without leaking reporter identity or duplicating admin notifications.
--   4. Exact AD07 decision notifications (dismiss, takedown, warn, suspend,
--      hide_review) with zero duplicate generic moderation notifications.
--   5. Locked target-state validation + atomic execution in
--      admin_resolve_report_action_atomic() and direct-bypass prevention on
--      legacy admin_moderate_report_atomic().
-- =============================================================================

BEGIN;

-- 1. Separate member-facing decision_reason from confidential internal admin_notes
ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS decision_reason text;

-- 2. Strict internal notification helper (deduplicates via ON CONFLICT, never silently swallows errors)
CREATE OR REPLACE FUNCTION public.ad07_insert_notification_strict(
  p_user_id uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_href text,
  p_dedupe_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, pg_temp
AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.notifications (user_id, kind, title, body, href, dedupe_key)
  VALUES (p_user_id, p_kind, p_title, p_body, p_href, p_dedupe_key)
  ON CONFLICT DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.ad07_insert_notification_strict(uuid, text, text, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- 3. Notify reported target owner on report submission (listing, free_notice, user, review)
--    Admin notifications remain handled by existing trg_phase_ab_notify_admins_report_submitted.
CREATE OR REPLACE FUNCTION public.ad07_notify_target_report_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, pg_temp
AS $$
DECLARE
  v_recipient uuid;
  v_title text;
  v_body text;
  v_href text;
  v_target_name text;
BEGIN
  IF NEW.target_kind = 'listing' THEN
    SELECT l.seller_id, l.title INTO v_recipient, v_target_name
    FROM public.listings l
    WHERE l.id = NEW.target_id;
    IF v_recipient IS NULL THEN RETURN NEW; END IF;
    v_title := 'Your listing has been reported';
    v_body := 'Your listing "' || COALESCE(NULLIF(trim(v_target_name), ''), 'your listing') ||
      '" has been reported for a potential violation of Buy-U''s community guidelines. Our administrator will review the report and notify you of the outcome.';
    v_href := '/seller/listings';
  ELSIF NEW.target_kind = 'free_notice' THEN
    SELECT f.contributor_id, f.title INTO v_recipient, v_target_name
    FROM public.free_notices f
    WHERE f.id = NEW.target_id;
    IF v_recipient IS NULL THEN RETURN NEW; END IF;
    v_title := 'Your Free Items post has been reported';
    v_body := 'Your Free Items post "' || COALESCE(NULLIF(trim(v_target_name), ''), 'your post') ||
      '" has been reported for a potential violation of Buy-U''s community guidelines. Our administrator will review the report and notify you of the outcome.';
    v_href := '/free-items';
  ELSIF NEW.target_kind = 'user' THEN
    v_recipient := NEW.target_id;
    v_title := 'Your account has been reported';
    v_body := 'Your seller profile has been reported for a potential violation of Buy-U''s community guidelines. Our administrator will review the report and notify you of the outcome.';
    v_href := '/account';
  ELSIF NEW.target_kind = 'review' THEN
    SELECT rv.buyer_id, l.title INTO v_recipient, v_target_name
    FROM public.reviews rv
    LEFT JOIN public.listings l ON l.id = rv.listing_id
    WHERE rv.id = NEW.target_id;
    IF v_recipient IS NULL THEN RETURN NEW; END IF;
    v_title := 'Your review has been reported';
    v_body := 'Your review on "' || COALESCE(NULLIF(trim(v_target_name), ''), 'a Buy-U listing') ||
      '" has been reported for a potential violation of Buy-U''s community guidelines. Our administrator will review the report and notify you of the outcome.';
    v_href := '/orders';
  ELSE
    -- Preserve historical/message report compatibility without leaking reporter identity
    RETURN NEW;
  END IF;

  IF v_recipient = NEW.reporter_id THEN
    RETURN NEW;
  END IF;

  PERFORM public.ad07_insert_notification_strict(
    v_recipient,
    'report_received',
    v_title,
    v_body,
    v_href,
    'ad07-report-owner-submitted-' || NEW.id::text
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.ad07_notify_target_report_submitted()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_ad07_notify_owner_report_submitted ON public.reports;
CREATE TRIGGER trg_ad07_notify_owner_report_submitted
  AFTER INSERT ON public.reports
  FOR EACH ROW
  EXECUTE FUNCTION public.ad07_notify_target_report_submitted();

-- 4. Preserve standalone admin_moderate_user_atomic while suppressing duplicate
--    generic notifications when invoked inside AD07 report resolution.
CREATE OR REPLACE FUNCTION public.admin_moderate_user_atomic(
  p_target_user_id uuid,
  p_action text,
  p_reason text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_prof public.profiles;
  v_act text := lower(trim(COALESCE(p_action, '')));
  v_reason text := trim(COALESCE(p_reason, ''));
  v_next_status text;
  v_audit_id bigint;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'MODERATION_REASON_REQUIRED';
  END IF;

  -- Protect all administrator accounts (including self) from ordinary member moderation
  IF p_target_user_id = v_uid
     OR EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id = p_target_user_id) THEN
    RAISE EXCEPTION 'CANNOT_MODERATE_ADMIN_ACCOUNT' USING ERRCODE = '42501';
  END IF;

  SELECT p.* INTO v_prof FROM public.profiles p WHERE p.id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  IF v_act = 'warn' THEN
    IF v_prof.status = 'closed' THEN
      RAISE EXCEPTION 'CANNOT_MODIFY_CLOSED_ACCOUNT';
    END IF;
    v_next_status := v_prof.status;
  ELSIF v_act IN ('restrict', 'suspend') THEN
    IF v_prof.status = 'closed' THEN
      RAISE EXCEPTION 'CANNOT_MODIFY_CLOSED_ACCOUNT';
    END IF;
    v_act := 'suspend';
    v_next_status := 'suspended';
  ELSIF v_act = 'restore' THEN
    IF v_prof.status = 'closed' THEN
      RAISE EXCEPTION 'CANNOT_MODIFY_CLOSED_ACCOUNT';
    END IF;
    v_next_status := 'active';
  ELSE
    RAISE EXCEPTION 'INVALID_USER_MODERATION_ACTION';
  END IF;

  UPDATE public.profiles
  SET status = v_next_status,
      restriction_reason = CASE WHEN v_next_status = 'active' THEN NULL ELSE v_reason END,
      updated_at = v_now
  WHERE id = v_prof.id;

  v_audit_id := public.log_admin_audit_internal(
    v_uid, 'user_' || v_act, 'user', v_prof.id, v_reason,
    jsonb_build_object('previous_status', v_prof.status, 'new_status', v_next_status)
  );

  -- Standalone moderation emits generic notice; AD07 report resolution emits report-specific notice
  IF current_setting('app.ad07_report_resolution', true) IS DISTINCT FROM 'on' THEN
    PERFORM public.safe_insert_notification(
      v_prof.id,
      'account_' || v_act,
      CASE v_act
        WHEN 'warn' THEN 'Account warning from Buy-U Moderation'
        WHEN 'suspend' THEN 'Account suspended'
        ELSE 'Account restored to active'
      END,
      v_reason,
      '/account',
      'mod-user-' || v_prof.id::text || '-' || v_audit_id::text
    );
  END IF;

  RETURN v_next_status;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_moderate_user_atomic(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_moderate_user_atomic(uuid, text, text) TO authenticated;

-- 5. Lock legacy admin_moderate_report_atomic to internal AD07 resolution only
--    and write member-facing decision_reason without exposing private admin_notes.
CREATE OR REPLACE FUNCTION public.admin_moderate_report_atomic(
  p_report_id uuid,
  p_status text,
  p_outcome text,
  p_reason text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rep public.reports;
  v_st text := lower(trim(COALESCE(p_status, '')));
  v_reason text := trim(COALESCE(p_reason, ''));
  v_now timestamptz := clock_timestamp();
BEGIN
  IF current_setting('app.ad07_report_resolution', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'USE_AD07_ATOMIC_REPORT_ACTION' USING ERRCODE = '42501';
  END IF;
  IF v_uid IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  IF v_st NOT IN ('resolved', 'dismissed') THEN
    RAISE EXCEPTION 'INVALID_REPORT_STATUS';
  END IF;
  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'MODERATION_REASON_REQUIRED';
  END IF;

  SELECT r.* INTO v_rep FROM public.reports r WHERE r.id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'REPORT_NOT_FOUND'; END IF;

  IF v_rep.status IN ('resolved', 'dismissed') THEN
    RAISE EXCEPTION 'REPORT_ALREADY_FINALIZED';
  END IF;

  UPDATE public.reports
  SET status = v_st,
      outcome = NULLIF(trim(COALESCE(p_outcome, '')), ''),
      decision_reason = v_reason,
      resolved_by = v_uid,
      resolved_at = v_now,
      updated_at = v_now
  WHERE id = v_rep.id;

  PERFORM public.log_admin_audit_internal(
    v_uid, 'report_' || v_st, 'report', v_rep.id, v_reason,
    jsonb_build_object(
      'report_code', v_rep.report_code,
      'previous_status', v_rep.status,
      'new_status', v_st,
      'outcome', p_outcome
    )
  );

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_moderate_report_atomic(uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;

-- 6. Update phase_ib_notify_moderation() for AD07 wording, strict delivery,
--    private admin_notes isolation, review coverage, and zero duplicate notices.
CREATE OR REPLACE FUNCTION public.phase_ib_notify_moderation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, pg_temp
AS $$
DECLARE
  v_recipient uuid;
  v_kind text;
  v_label text;
  v_href text;
  v_hidden boolean;
  v_body text;
  v_target_owner uuid;
  v_target_name text;
  v_owner_href text;
  v_reason_text text;
  v_outcome text;
BEGIN
  -- Suppress duplicate generic hide notice when resolved via AD07 atomic report resolution
  IF TG_TABLE_NAME IN ('listings', 'free_notices', 'reviews')
     AND current_setting('app.ad07_report_resolution', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'reports' THEN
    v_outcome := lower(trim(COALESCE(NEW.outcome, '')));
    -- Strictly read member-facing decision_reason ONLY (never private admin_notes)
    v_reason_text := left(trim(COALESCE(NEW.decision_reason, '')), 300);

    IF NEW.target_kind = 'listing' THEN
      SELECT l.seller_id, l.title INTO v_target_owner, v_target_name
      FROM public.listings l WHERE l.id = NEW.target_id;
      v_target_name := COALESCE(NULLIF(trim(v_target_name), ''), 'the reported listing');
      v_owner_href := '/seller/listings';
    ELSIF NEW.target_kind = 'free_notice' THEN
      SELECT f.contributor_id, f.title INTO v_target_owner, v_target_name
      FROM public.free_notices f WHERE f.id = NEW.target_id;
      v_target_name := COALESCE(NULLIF(trim(v_target_name), ''), 'the reported Free Items post');
      v_owner_href := '/free-items';
    ELSIF NEW.target_kind = 'user' THEN
      SELECT p.id, COALESCE(NULLIF(trim(p.display_name), ''), NULLIF(trim(p.full_name), ''), 'the reported seller')
      INTO v_target_owner, v_target_name
      FROM public.profiles p WHERE p.id = NEW.target_id;
      v_target_name := COALESCE(v_target_name, 'the reported seller');
      v_owner_href := '/account';
    ELSIF NEW.target_kind = 'review' THEN
      SELECT rv.buyer_id, l.title INTO v_target_owner, v_target_name
      FROM public.reviews rv
      LEFT JOIN public.listings l ON l.id = rv.listing_id
      WHERE rv.id = NEW.target_id;
      v_target_name := COALESCE(NULLIF(trim(v_target_name), ''), 'the reported review');
      v_owner_href := '/orders';
    ELSE
      v_target_name := 'the reported item';
      v_owner_href := '/notifications';
    END IF;

    IF NEW.status = 'dismissed' THEN
      PERFORM public.ad07_insert_notification_strict(
        NEW.reporter_id,
        'report_decided',
        'Your report has been reviewed',
        'After reviewing your report concerning "' || v_target_name ||
          '", we found insufficient evidence of a community guideline violation. Your report has been dismissed. Thank you for helping maintain a safe campus marketplace.',
        '/notifications',
        'ad07-report-dismiss-reporter-' || NEW.id::text
      );

      IF v_target_owner IS NOT NULL AND v_target_owner <> NEW.reporter_id THEN
        PERFORM public.ad07_insert_notification_strict(
          v_target_owner,
          'report_dismissed',
          'Report dismissed',
          CASE NEW.target_kind
            WHEN 'listing' THEN
              'After reviewing the report concerning your listing "' || v_target_name ||
              '", we found insufficient evidence of a violation of Buy-U''s community guidelines. No action has been taken against your listing.'
            WHEN 'free_notice' THEN
              'After reviewing the report concerning your Free Items post "' || v_target_name ||
              '", we found insufficient evidence of a violation of Buy-U''s community guidelines. No action has been taken against your post.'
            WHEN 'review' THEN
              'After reviewing the report concerning your review on "' || v_target_name ||
              '", we found insufficient evidence of a violation of Buy-U''s community guidelines. No action has been taken against your review.'
            ELSE
              'After reviewing the report concerning your account, we found insufficient evidence of a violation of Buy-U''s community guidelines. No action has been taken against your account.'
          END,
          v_owner_href,
          'ad07-report-dismiss-owner-' || NEW.id::text
        );
      END IF;
      RETURN NEW;
    END IF;

    IF NEW.status = 'resolved' THEN
      PERFORM public.ad07_insert_notification_strict(
        NEW.reporter_id,
        'report_decided',
        'Action taken on your report',
        CASE v_outcome
          WHEN 'listing_taken_down' THEN
            'After reviewing your report concerning "' || v_target_name ||
            '", we confirmed a violation of Buy-U''s community guidelines and have taken down the listing. Thank you for helping maintain a safe campus marketplace.'
          WHEN 'free_item_taken_down' THEN
            'After reviewing your report concerning "' || v_target_name ||
            '", we confirmed a violation of Buy-U''s community guidelines and have taken down the Free Items post. Thank you for helping maintain a safe campus marketplace.'
          WHEN 'seller_warned' THEN
            'After reviewing your report concerning "' || v_target_name ||
            '", we confirmed a violation of Buy-U''s community guidelines and issued an official warning to the seller. Thank you for helping maintain a safe campus marketplace.'
          WHEN 'seller_suspended' THEN
            'After reviewing your report concerning "' || v_target_name ||
            '", we confirmed a violation of Buy-U''s community guidelines and suspended the reported seller account. Thank you for helping maintain a safe campus marketplace.'
          WHEN 'review_hidden' THEN
            'After reviewing your report concerning the review on "' || v_target_name ||
            '", we confirmed a violation of Buy-U''s community guidelines and have hidden the review. Thank you for helping maintain a safe campus marketplace.'
          ELSE
            'Moderators have finished reviewing report ' || NEW.report_code || ' and taken appropriate action. Thank you for helping maintain a safe campus marketplace.'
        END,
        '/notifications',
        'ad07-report-resolved-reporter-' || NEW.id::text
      );

      IF v_target_owner IS NOT NULL AND v_target_owner <> NEW.reporter_id THEN
        IF v_outcome = 'listing_taken_down' THEN
          PERFORM public.ad07_insert_notification_strict(
            v_target_owner,
            'listing_moderated',
            'Your listing has been taken down',
            'After reviewing the report concerning your listing "' || v_target_name ||
              '", we determined that it violates Buy-U''s community guidelines. Your listing has been removed from public view.' ||
              CASE WHEN v_reason_text <> '' THEN E'\n\nReason: ' || v_reason_text ELSE '' END,
            v_owner_href,
            'ad07-report-resolved-owner-' || NEW.id::text
          );
        ELSIF v_outcome = 'free_item_taken_down' THEN
          PERFORM public.ad07_insert_notification_strict(
            v_target_owner,
            'free_notice_moderated',
            'Your Free Items post has been taken down',
            'After reviewing the report concerning your Free Items post "' || v_target_name ||
              '", we determined that it violates Buy-U''s community guidelines. Your post has been removed from public view.' ||
              CASE WHEN v_reason_text <> '' THEN E'\n\nReason: ' || v_reason_text ELSE '' END,
            v_owner_href,
            'ad07-report-resolved-owner-' || NEW.id::text
          );
        ELSIF v_outcome = 'seller_warned' THEN
          PERFORM public.ad07_insert_notification_strict(
            v_target_owner,
            'account_warn',
            'Official warning on your account',
            'After reviewing a report concerning your account, we determined a violation of Buy-U''s community guidelines and issued an official warning.' ||
              CASE WHEN v_reason_text <> '' THEN E'\n\nReason: ' || v_reason_text ELSE '' END,
            v_owner_href,
            'ad07-report-resolved-owner-' || NEW.id::text
          );
        ELSIF v_outcome = 'seller_suspended' THEN
          PERFORM public.ad07_insert_notification_strict(
            v_target_owner,
            'account_suspend',
            'Your account has been suspended',
            'After reviewing a report concerning your account, we determined a violation of Buy-U''s community guidelines and suspended your account.' ||
              CASE WHEN v_reason_text <> '' THEN E'\n\nReason: ' || v_reason_text ELSE '' END,
            v_owner_href,
            'ad07-report-resolved-owner-' || NEW.id::text
          );
        ELSIF v_outcome = 'review_hidden' THEN
          PERFORM public.ad07_insert_notification_strict(
            v_target_owner,
            'review_moderated',
            'Your review has been hidden',
            'After reviewing a report concerning your review on "' || v_target_name ||
              '", we determined that it violates Buy-U''s community guidelines and removed it from public view.' ||
              CASE WHEN v_reason_text <> '' THEN E'\n\nReason: ' || v_reason_text ELSE '' END,
            v_owner_href,
            'ad07-report-resolved-owner-' || NEW.id::text
          );
        END IF;
      END IF;
      RETURN NEW;
    END IF;

    RETURN NEW;
  END IF;

  -- Preserve standalone listing, free_notice, and review moderation notices
  BEGIN
    CASE TG_TABLE_NAME
      WHEN 'listings' THEN
        v_recipient := NEW.seller_id;
        v_kind := 'listing_moderated';
        v_label := 'Your listing';
        v_href := '/seller/listings';
        v_hidden := NEW.status = 'hidden';
        IF v_hidden AND NEW.moderation_reason IS NOT NULL THEN
          v_body := left(NEW.moderation_reason, 300);
        END IF;
      WHEN 'free_notices' THEN
        v_recipient := NEW.contributor_id;
        v_kind := 'free_notice_moderated';
        v_label := 'Your Free Items post';
        v_href := '/free-items';
        v_hidden := NEW.status = 'hidden';
      WHEN 'reviews' THEN
        v_recipient := NEW.buyer_id;
        v_kind := 'review_moderated';
        v_label := 'Your review';
        v_href := '/orders';
        v_hidden := NEW.hidden;
      ELSE
        RETURN NEW;
    END CASE;

    PERFORM public.safe_insert_notification(
      v_recipient,
      v_kind,
      v_label || CASE WHEN v_hidden THEN ' was hidden' ELSE ' was restored' END,
      COALESCE(v_body, 'The moderation decision has been recorded.'),
      v_href,
      'ib-moderation-' || TG_TABLE_NAME || '-' || NEW.id::text || '-' || gen_random_uuid()::text
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Standalone moderation notification failed (SQLSTATE %)', SQLSTATE;
  END;

  RETURN NEW;
END;
$$;

-- 7. Atomic target-specific report resolution RPC with target locking & state validation
CREATE OR REPLACE FUNCTION public.admin_resolve_report_action_atomic(
  p_report_id uuid,
  p_action text,
  p_reason text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rep public.reports;
  v_act text := lower(trim(COALESCE(p_action, '')));
  v_reason text := trim(COALESCE(p_reason, ''));
  v_prev_flag text := COALESCE(current_setting('app.ad07_report_resolution', true), '');
  v_result boolean := false;
  v_listing_status text;
  v_notice_status text;
  v_review_hidden boolean;
  v_user_status text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'MODERATION_REASON_REQUIRED';
  END IF;

  SELECT r.* INTO v_rep FROM public.reports r WHERE r.id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'REPORT_NOT_FOUND'; END IF;
  IF v_rep.status IN ('resolved', 'dismissed') THEN
    RAISE EXCEPTION 'REPORT_ALREADY_FINALIZED';
  END IF;

  PERFORM set_config('app.ad07_report_resolution', 'on', true);
  BEGIN
    IF v_act = 'dismiss' THEN
      v_result := public.admin_moderate_report_atomic(v_rep.id, 'dismissed', 'no_violation', v_reason);

    ELSIF v_act = 'take_down_listing' AND v_rep.target_kind = 'listing' THEN
      SELECT l.status INTO v_listing_status
      FROM public.listings l
      WHERE l.id = v_rep.target_id
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'TARGET_NOT_FOUND';
      END IF;
      IF lower(COALESCE(v_listing_status, '')) IN ('hidden', 'removed', 'deleted') THEN
        RAISE EXCEPTION 'TARGET_ALREADY_MODERATED';
      END IF;
      PERFORM public.admin_moderate_listing_atomic(v_rep.target_id, true, v_reason);
      v_result := public.admin_moderate_report_atomic(v_rep.id, 'resolved', 'listing_taken_down', v_reason);

    ELSIF v_act = 'take_down_free_item' AND v_rep.target_kind = 'free_notice' THEN
      SELECT f.status INTO v_notice_status
      FROM public.free_notices f
      WHERE f.id = v_rep.target_id
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'TARGET_NOT_FOUND';
      END IF;
      IF lower(COALESCE(v_notice_status, '')) IN ('hidden', 'removed', 'closed') THEN
        RAISE EXCEPTION 'TARGET_ALREADY_MODERATED';
      END IF;
      PERFORM public.admin_moderate_free_notice_atomic(v_rep.target_id, true, v_reason);
      v_result := public.admin_moderate_report_atomic(v_rep.id, 'resolved', 'free_item_taken_down', v_reason);

    ELSIF v_act = 'warn_seller' AND v_rep.target_kind = 'user' THEN
      SELECT p.status INTO v_user_status
      FROM public.profiles p
      WHERE p.id = v_rep.target_id
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'TARGET_NOT_FOUND';
      END IF;
      PERFORM public.admin_moderate_user_atomic(v_rep.target_id, 'warn', v_reason);
      v_result := public.admin_moderate_report_atomic(v_rep.id, 'resolved', 'seller_warned', v_reason);

    ELSIF v_act = 'suspend_seller' AND v_rep.target_kind = 'user' THEN
      SELECT p.status INTO v_user_status
      FROM public.profiles p
      WHERE p.id = v_rep.target_id
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'TARGET_NOT_FOUND';
      END IF;
      IF lower(COALESCE(v_user_status, '')) = 'suspended' THEN
        RAISE EXCEPTION 'TARGET_ALREADY_MODERATED';
      END IF;
      PERFORM public.admin_moderate_user_atomic(v_rep.target_id, 'suspend', v_reason);
      v_result := public.admin_moderate_report_atomic(v_rep.id, 'resolved', 'seller_suspended', v_reason);

    ELSIF v_act = 'hide_review' AND v_rep.target_kind = 'review' THEN
      SELECT rv.hidden INTO v_review_hidden
      FROM public.reviews rv
      WHERE rv.id = v_rep.target_id
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'TARGET_NOT_FOUND';
      END IF;
      IF v_review_hidden IS TRUE THEN
        RAISE EXCEPTION 'TARGET_ALREADY_MODERATED';
      END IF;
      PERFORM public.admin_moderate_review_atomic(v_rep.target_id, true, v_reason);
      v_result := public.admin_moderate_report_atomic(v_rep.id, 'resolved', 'review_hidden', v_reason);

    ELSE
      RAISE EXCEPTION 'INVALID_REPORT_ACTION';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.ad07_report_resolution', v_prev_flag, true);
    RAISE;
  END;

  PERFORM set_config('app.ad07_report_resolution', v_prev_flag, true);
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_resolve_report_action_atomic(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_resolve_report_action_atomic(uuid, text, text) TO authenticated;

COMMIT;
