-- =============================================================================
-- Buy-U Phase AD07 / AD07-C — Functional Rollback Verifier (Zero Persistent Data)
-- =============================================================================
-- Embeds the exact migration body and runs deterministic end-to-end assertions
-- inside a single transaction ending in ROLLBACK.
-- =============================================================================

BEGIN;

-- BEGIN EMBEDDED MIGRATION BODY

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

-- END EMBEDDED MIGRATION BODY

-- Temporary helper trigger function used solely to prove atomic rollback after
-- target moderation inside this rolled-back transaction.
CREATE OR REPLACE FUNCTION public._ad07_verify_induce_finalization_failure()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.report_code = 'RPT-AD07-ROLLBACK' AND NEW.status IN ('resolved', 'dismissed') THEN
    RAISE EXCEPTION 'SYNTHETIC_FINALIZATION_FAILURE';
  END IF;
  RETURN NEW;
END;
$$;

-- =============================================================================
-- Functional End-to-End Verification Suite (All Rolled Back Cleanly)
-- =============================================================================
DO $verify$
DECLARE
  v_admin uuid;
  v_active_admin_count integer;
  v_seller uuid;
  v_reporter uuid;
  v_cat text;
  v_area text;
  v_listing_id uuid;
  v_listing_rollback_id uuid;
  v_listing_hidden_id uuid;
  v_free_id uuid;
  v_review_id uuid;
  v_review_owner uuid;
  v_order_count_before bigint;
  v_order_count_after bigint;
  v_audit_before bigint;
  v_audit_after bigint;
  v_before_cnt integer;
  v_after_cnt integer;
  v_admin_before integer;
  v_admin_after integer;
  v_rep_id uuid;
  v_rep_id_2 uuid;
  v_rep_rollback uuid;
  v_cnt integer;
  v_notif record;
  v_listing_status text;
  v_free_status text;
  v_seller_status text;
  v_review_hidden boolean;
  v_rep_status text;
  v_guc_after text;
  v_secret_note text := 'CONFIDENTIAL_INTERNAL_ADMIN_NOTE_DO_NOT_LEAK';
BEGIN
  -- 1. Privilege & bypass checks
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_ad07_notify_owner_report_submitted'
      AND tgrelid = 'public.reports'::regclass
  ) THEN
    RAISE EXCEPTION 'FAIL: Missing trg_ad07_notify_owner_report_submitted trigger';
  END IF;

  IF has_function_privilege('authenticated', 'public.ad07_notify_target_report_submitted()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.ad07_insert_notification_strict(uuid, text, text, text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: Internal AD07 helper/trigger functions must not be executable by authenticated';
  END IF;

  IF has_function_privilege('authenticated', 'public.admin_moderate_report_atomic(uuid, text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: Legacy admin_moderate_report_atomic must be revoked from authenticated';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.admin_resolve_report_action_atomic(uuid, text, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_resolve_report_action_atomic(uuid, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: admin_resolve_report_action_atomic privilege mismatch';
  END IF;

  -- Explicitly select active administrator
  SELECT au.user_id INTO v_admin
  FROM public.admin_users au
  JOIN public.profiles p ON p.id = au.user_id
  WHERE au.active = true AND p.status = 'active'
  ORDER BY au.user_id
  LIMIT 1;

  SELECT count(*)::integer INTO v_active_admin_count
  FROM public.admin_users au
  JOIN public.profiles p ON p.id = au.user_id
  WHERE au.active = true AND p.status = 'active';

  -- Deterministically select an eligible unhidden review, an active non-admin
  -- student seller, and a distinct active non-admin reporter together so
  -- v_reporter differs from both v_seller and v_review_owner.
  SELECT rv.id, rv.buyer_id, p_seller.id, p_rep.id
  INTO v_review_id, v_review_owner, v_seller, v_reporter
  FROM public.reviews rv
  JOIN public.profiles p_seller
    ON p_seller.university_role = 'student'
   AND p_seller.status = 'active'
   AND p_seller.id <> COALESCE(v_admin, '00000000-0000-0000-0000-000000000000'::uuid)
   AND NOT EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id = p_seller.id)
  JOIN public.profiles p_rep
    ON p_rep.status = 'active'
   AND p_rep.id <> COALESCE(v_admin, '00000000-0000-0000-0000-000000000000'::uuid)
   AND p_rep.id <> p_seller.id
   AND p_rep.id <> rv.buyer_id
   AND NOT EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id = p_rep.id)
  WHERE rv.hidden = false
  ORDER BY rv.created_at DESC, rv.id, p_seller.id, p_rep.id
  LIMIT 1;

  IF v_admin IS NULL OR v_seller IS NULL OR v_reporter IS NULL OR v_review_id IS NULL OR v_review_owner IS NULL THEN
    RAISE EXCEPTION 'FAIL: Required active admin, student seller, unhidden review, and distinct non-admin reporter combination not found';
  END IF;

  IF v_reporter = v_seller OR v_reporter = v_review_owner OR v_seller = v_admin OR v_reporter = v_admin THEN
    RAISE EXCEPTION 'FAIL: Actor distinctness precondition violated';
  END IF;

  -- Explicitly select active product category and active collection area
  SELECT id INTO v_cat FROM public.categories WHERE active = true AND kind = 'product' ORDER BY sort_order, id LIMIT 1;
  SELECT id INTO v_area FROM public.collection_areas WHERE active = true ORDER BY name, id LIMIT 1;
  IF v_cat IS NULL OR v_area IS NULL THEN
    RAISE EXCEPTION 'FAIL: Required active product category or collection area not found';
  END IF;

  SELECT count(*) INTO v_order_count_before FROM public.orders;

  -- Create rolled-back synthetic targets satisfying all hosted constraints
  INSERT INTO public.listings (seller_id, kind, title, description, category_id, collection_area_id, condition, price_sen, quantity, status)
  VALUES (v_seller, 'pre_loved', 'AD07 Synthetic Milo', 'Synthetic test listing description', v_cat, v_area, 'Good', 500, 1, 'published')
  RETURNING id INTO v_listing_id;

  INSERT INTO public.listings (seller_id, kind, title, description, category_id, collection_area_id, condition, price_sen, quantity, status)
  VALUES (v_seller, 'pre_loved', 'AD07 Rollback Target', 'Synthetic rollback listing description', v_cat, v_area, 'Good', 500, 1, 'published')
  RETURNING id INTO v_listing_rollback_id;

  INSERT INTO public.listings (seller_id, kind, title, description, category_id, collection_area_id, condition, price_sen, quantity, status)
  VALUES (v_seller, 'pre_loved', 'AD07 Already Hidden', 'Synthetic hidden listing description', v_cat, v_area, 'Good', 500, 1, 'hidden')
  RETURNING id INTO v_listing_hidden_id;

  INSERT INTO public.free_notices (contributor_id, title, description, pickup_location, image_paths, status, expires_at)
  VALUES (
    v_seller,
    'AD07 Synthetic Free Book',
    'Synthetic free notice description',
    'Library Lobby',
    ARRAY[v_seller::text || '/ad07-synthetic.webp'],
    'active',
    clock_timestamp() + interval '2 days'
  )
  RETURNING id INTO v_free_id;

  -- 2. Submission notifications (exact admin count + exact 1 owner notice, no privacy leak)
  PERFORM set_config('request.jwt.claim.sub', v_reporter::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_reporter::text, 'role', 'authenticated')::text, true);

  SELECT count(*)::integer INTO v_admin_before FROM public.notifications WHERE kind = 'report_submitted';

  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status, admin_notes)
  VALUES ('RPT-AD07-LST', v_reporter, 'listing', v_listing_id, 'Misleading listing', 'Synthetic private complaint text', 'normal', 'submitted', v_secret_note)
  RETURNING id INTO v_rep_id;

  SELECT count(*)::integer INTO v_admin_after FROM public.notifications WHERE kind = 'report_submitted';
  IF v_admin_after - v_admin_before <> v_active_admin_count THEN
    RAISE EXCEPTION 'FAIL: Expected % admin submission notifications, got %', v_active_admin_count, (v_admin_after - v_admin_before);
  END IF;

  SELECT count(*)::integer INTO v_cnt FROM public.notifications
  WHERE user_id = v_seller AND dedupe_key = 'ad07-report-owner-submitted-' || v_rep_id::text;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FAIL: Expected 1 submission notification for listing owner, got %', v_cnt;
  END IF;

  SELECT title, body INTO v_notif FROM public.notifications
  WHERE user_id = v_seller AND dedupe_key = 'ad07-report-owner-submitted-' || v_rep_id::text;
  IF v_notif.title <> 'Your listing has been reported'
     OR v_notif.body ILIKE '%' || v_secret_note || '%'
     OR v_notif.body ILIKE '%Synthetic private complaint%' THEN
    RAISE EXCEPTION 'FAIL: Listing submission notification wording or privacy violation';
  END IF;

  -- Non-admin cannot resolve report
  BEGIN
    PERFORM public.admin_resolve_report_action_atomic(v_rep_id, 'dismiss', 'Unauthorized attempt');
    RAISE EXCEPTION 'FAIL: Non-admin was allowed to resolve report';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%FORBIDDEN_ADMIN_ONLY%' THEN
      RAISE EXCEPTION 'FAIL: Unexpected non-admin error: %', SQLERRM;
    END IF;
  END;

  -- Switch to active admin context
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);

  -- 3. Direct bypass of legacy admin_moderate_report_atomic must fail
  BEGIN
    PERFORM public.admin_moderate_report_atomic(v_rep_id, 'dismissed', 'no_violation', 'Bypass attempt');
    RAISE EXCEPTION 'FAIL: Direct legacy admin_moderate_report_atomic call succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%USE_AD07_ATOMIC_REPORT_ACTION%' THEN
      RAISE EXCEPTION 'FAIL: Unexpected bypass guard error: %', SQLERRM;
    END IF;
  END;

  -- 4. Listing Takedown (deterministic before/after counts, exact wording, GUC restored)
  SELECT count(*) INTO v_audit_before FROM public.admin_audit_logs;
  SELECT count(*)::integer INTO v_before_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'listing_moderated';

  PERFORM public.admin_resolve_report_action_atomic(v_rep_id, 'take_down_listing', 'Counterfeit product listing');

  SELECT count(*) INTO v_audit_after FROM public.admin_audit_logs;
  SELECT count(*)::integer INTO v_after_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'listing_moderated';
  v_guc_after := COALESCE(current_setting('app.ad07_report_resolution', true), '');

  IF v_guc_after <> '' THEN
    RAISE EXCEPTION 'FAIL: app.ad07_report_resolution was not restored after return (value: %)', v_guc_after;
  END IF;
  SELECT status INTO v_listing_status FROM public.listings WHERE id = v_listing_id;
  IF v_listing_status <> 'hidden' THEN
    RAISE EXCEPTION 'FAIL: Listing was not hidden after take_down_listing';
  END IF;
  IF v_audit_after < v_audit_before + 2 THEN
    RAISE EXCEPTION 'FAIL: Expected audit logs for both listing moderation and report resolution';
  END IF;
  IF v_after_cnt - v_before_cnt <> 1 THEN
    RAISE EXCEPTION 'FAIL: Expected exactly +1 listing_moderated notification to owner, got +%', (v_after_cnt - v_before_cnt);
  END IF;

  SELECT title, body INTO v_notif FROM public.notifications
  WHERE user_id = v_seller AND dedupe_key = 'ad07-report-resolved-owner-' || v_rep_id::text;
  IF v_notif.title <> 'Your listing has been taken down'
     OR v_notif.body NOT LIKE '%Counterfeit product listing%'
     OR v_notif.body LIKE '%' || v_secret_note || '%' THEN
    RAISE EXCEPTION 'FAIL: Listing takedown owner notice mismatch or private admin_notes leak';
  END IF;

  SELECT count(*)::integer INTO v_cnt FROM public.notifications
  WHERE user_id = v_reporter AND dedupe_key = 'ad07-report-resolved-reporter-' || v_rep_id::text;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FAIL: Expected 1 reporter notice on listing takedown, got %', v_cnt;
  END IF;

  -- 5. Proof of true atomic rollback when finalization fails AFTER target moderation
  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status)
  VALUES ('RPT-AD07-ROLLBACK', v_reporter, 'listing', v_listing_rollback_id, 'Prohibited item', 'Atomic rollback test', 'high', 'submitted')
  RETURNING id INTO v_rep_rollback;

  CREATE TRIGGER trg_ad07_verify_fail_finalize
    BEFORE UPDATE ON public.reports
    FOR EACH ROW
    EXECUTE FUNCTION public._ad07_verify_induce_finalization_failure();

  SELECT count(*)::integer INTO v_before_cnt FROM public.notifications;
  BEGIN
    PERFORM public.admin_resolve_report_action_atomic(v_rep_rollback, 'take_down_listing', 'Must roll back listing hide');
    RAISE EXCEPTION 'FAIL: Expected controlled finalization failure did not fire';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%SYNTHETIC_FINALIZATION_FAILURE%' THEN
      RAISE EXCEPTION 'FAIL: Unexpected rollback test error: %', SQLERRM;
    END IF;
  END;
  DROP TRIGGER IF EXISTS trg_ad07_verify_fail_finalize ON public.reports;

  SELECT count(*)::integer INTO v_after_cnt FROM public.notifications;
  SELECT status INTO v_listing_status FROM public.listings WHERE id = v_listing_rollback_id;
  SELECT status INTO v_rep_status FROM public.reports WHERE id = v_rep_rollback;
  v_guc_after := COALESCE(current_setting('app.ad07_report_resolution', true), '');

  IF v_listing_status <> 'published' OR v_rep_status <> 'submitted' OR v_after_cnt <> v_before_cnt OR v_guc_after <> '' THEN
    RAISE EXCEPTION 'FAIL: Atomic rollback proof failed (listing=%, report=%, notif_delta=%, guc=%)',
      v_listing_status, v_rep_status, (v_after_cnt - v_before_cnt), v_guc_after;
  END IF;

  -- 6. Repeated / conflicting decision must fail cleanly
  BEGIN
    PERFORM public.admin_resolve_report_action_atomic(v_rep_id, 'dismiss', 'Conflicting dismiss');
    RAISE EXCEPTION 'FAIL: Repeated decision on finalized report succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%REPORT_ALREADY_FINALIZED%' THEN
      RAISE EXCEPTION 'FAIL: Unexpected repeated decision error: %', SQLERRM;
    END IF;
  END;

  -- 7. Already-hidden target rejects takedown atomically & dismiss succeeds
  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status)
  VALUES ('RPT-AD07-HID', v_reporter, 'listing', v_listing_hidden_id, 'Prohibited item', 'Already hidden target check', 'high', 'submitted')
  RETURNING id INTO v_rep_id_2;

  BEGIN
    PERFORM public.admin_resolve_report_action_atomic(v_rep_id_2, 'take_down_listing', 'Should reject already hidden');
    RAISE EXCEPTION 'FAIL: Takedown succeeded on already-hidden listing';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%TARGET_ALREADY_MODERATED%' THEN
      RAISE EXCEPTION 'FAIL: Unexpected already-hidden error: %', SQLERRM;
    END IF;
  END;

  PERFORM public.admin_resolve_report_action_atomic(v_rep_id_2, 'dismiss', 'Listing already removed previously');
  SELECT count(*)::integer INTO v_cnt FROM public.notifications
  WHERE dedupe_key IN ('ad07-report-dismiss-reporter-' || v_rep_id_2::text, 'ad07-report-dismiss-owner-' || v_rep_id_2::text);
  IF v_cnt <> 2 THEN
    RAISE EXCEPTION 'FAIL: Expected 2 dismiss notifications (reporter + owner), got %', v_cnt;
  END IF;

  -- 8. Missing target rejects takedown atomically
  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status)
  VALUES ('RPT-AD07-MISS', v_reporter, 'listing', gen_random_uuid(), 'Spam', 'Missing target check', 'normal', 'submitted')
  RETURNING id INTO v_rep_id_2;

  BEGIN
    PERFORM public.admin_resolve_report_action_atomic(v_rep_id_2, 'take_down_listing', 'Missing target test');
    RAISE EXCEPTION 'FAIL: Takedown succeeded on missing listing';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%TARGET_NOT_FOUND%' THEN
      RAISE EXCEPTION 'FAIL: Unexpected missing-target error: %', SQLERRM;
    END IF;
  END;

  -- 9. Free Item submission + takedown + historical under_review compatibility
  SELECT count(*)::integer INTO v_before_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'free_notice_moderated';
  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status)
  VALUES ('RPT-AD07-FREE', v_reporter, 'free_notice', v_free_id, 'Spam', 'Free item spam test', 'normal', 'under_review')
  RETURNING id INTO v_rep_id_2;

  SELECT count(*)::integer INTO v_cnt FROM public.notifications
  WHERE user_id = v_seller AND dedupe_key = 'ad07-report-owner-submitted-' || v_rep_id_2::text;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FAIL: Expected 1 submission notification for Free Item owner, got %', v_cnt;
  END IF;

  PERFORM public.admin_resolve_report_action_atomic(v_rep_id_2, 'take_down_free_item', 'Commercial spam in Free Items');
  SELECT status INTO v_free_status FROM public.free_notices WHERE id = v_free_id;
  SELECT count(*)::integer INTO v_after_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'free_notice_moderated';
  IF v_free_status <> 'hidden' OR (v_after_cnt - v_before_cnt) <> 1 THEN
    RAISE EXCEPTION 'FAIL: Free Item takedown or notification count mismatch (status=%, delta=%)', v_free_status, (v_after_cnt - v_before_cnt);
  END IF;

  -- 10. Seller warning & suspension (deterministic delta = +1, zero duplicate generic notices)
  SELECT count(*)::integer INTO v_before_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'account_warn';
  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status)
  VALUES ('RPT-AD07-WARN', v_reporter, 'user', v_seller, 'Harassment', 'Seller warning test', 'high', 'submitted')
  RETURNING id INTO v_rep_id_2;

  PERFORM public.admin_resolve_report_action_atomic(v_rep_id_2, 'warn_seller', 'First warning for rude chat messages');
  SELECT status INTO v_seller_status FROM public.profiles WHERE id = v_seller;
  SELECT count(*)::integer INTO v_after_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'account_warn';
  IF v_seller_status <> 'active' OR (v_after_cnt - v_before_cnt) <> 1 THEN
    RAISE EXCEPTION 'FAIL: Seller warning status or notification count mismatch (status=%, delta=%)', v_seller_status, (v_after_cnt - v_before_cnt);
  END IF;

  SELECT count(*)::integer INTO v_before_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'account_suspend';
  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status)
  VALUES ('RPT-AD07-SUSP', v_reporter, 'user', v_seller, 'Scam or suspicious activity', 'Seller suspend test', 'high', 'submitted')
  RETURNING id INTO v_rep_id_2;

  PERFORM public.admin_resolve_report_action_atomic(v_rep_id_2, 'suspend_seller', 'Repeated scam attempts verified');
  SELECT status INTO v_seller_status FROM public.profiles WHERE id = v_seller;
  SELECT count(*)::integer INTO v_after_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'account_suspend';
  IF v_seller_status <> 'suspended' OR (v_after_cnt - v_before_cnt) <> 1 THEN
    RAISE EXCEPTION 'FAIL: Seller suspension status or notification count mismatch (status=%, delta=%)', v_seller_status, (v_after_cnt - v_before_cnt);
  END IF;

  -- Already-suspended seller rejects second suspend_seller
  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status)
  VALUES ('RPT-AD07-SUSP2', v_reporter, 'user', v_seller, 'Harassment', 'Second suspend test', 'high', 'submitted')
  RETURNING id INTO v_rep_id_2;
  BEGIN
    PERFORM public.admin_resolve_report_action_atomic(v_rep_id_2, 'suspend_seller', 'Already suspended check');
    RAISE EXCEPTION 'FAIL: Second suspend_seller succeeded on already-suspended account';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%TARGET_ALREADY_MODERATED%' THEN
      RAISE EXCEPTION 'FAIL: Unexpected already-suspended error: %', SQLERRM;
    END IF;
  END;

  -- 11. Admin-target protection check
  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status)
  VALUES ('RPT-AD07-ADM', v_reporter, 'user', v_admin, 'Harassment', 'Admin protection test', 'high', 'submitted')
  RETURNING id INTO v_rep_id_2;
  BEGIN
    PERFORM public.admin_resolve_report_action_atomic(v_rep_id_2, 'suspend_seller', 'Must block admin moderation');
    RAISE EXCEPTION 'FAIL: Admin account moderation was not blocked';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%CANNOT_MODERATE_ADMIN_ACCOUNT%' THEN
      RAISE EXCEPTION 'FAIL: Unexpected admin-protection error: %', SQLERRM;
    END IF;
  END;

  -- 12. Legacy review submission + moderation + accurate already-hidden dismiss wording
  SELECT count(*)::integer INTO v_before_cnt FROM public.notifications WHERE user_id = v_review_owner AND kind = 'review_moderated';
  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status)
  VALUES ('RPT-AD07-REV', v_reporter, 'review', v_review_id, 'Inappropriate content', 'Review moderation test', 'normal', 'submitted')
  RETURNING id INTO v_rep_id_2;

  SELECT count(*)::integer INTO v_cnt FROM public.notifications
  WHERE user_id = v_review_owner AND dedupe_key = 'ad07-report-owner-submitted-' || v_rep_id_2::text;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FAIL: Expected 1 submission notification for reviewer, got %', v_cnt;
  END IF;

  PERFORM public.admin_resolve_report_action_atomic(v_rep_id_2, 'hide_review', 'Abusive language in review');
  SELECT hidden INTO v_review_hidden FROM public.reviews WHERE id = v_review_id;
  SELECT count(*)::integer INTO v_after_cnt FROM public.notifications WHERE user_id = v_review_owner AND kind = 'review_moderated';
  IF v_review_hidden IS NOT TRUE OR (v_after_cnt - v_before_cnt) <> 1 THEN
    RAISE EXCEPTION 'FAIL: Review hide or notification count mismatch (hidden=%, delta=%)', v_review_hidden, (v_after_cnt - v_before_cnt);
  END IF;

  -- Dismissing a report on an already-hidden review uses accurate neutral wording
  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status)
  VALUES ('RPT-AD07-REVDIS', v_reporter, 'review', v_review_id, 'Spam', 'Dismiss already-hidden review', 'normal', 'submitted')
  RETURNING id INTO v_rep_id_2;
  PERFORM public.admin_resolve_report_action_atomic(v_rep_id_2, 'dismiss', 'Already reviewed previously');
  SELECT body INTO v_notif FROM public.notifications
  WHERE user_id = v_review_owner AND dedupe_key = 'ad07-report-dismiss-owner-' || v_rep_id_2::text;
  IF v_notif.body LIKE '%remains visible%' THEN
    RAISE EXCEPTION 'FAIL: Misleading remains-visible wording used for already-hidden review dismissal';
  END IF;

  -- 13. Historical message report dismissal compatibility
  INSERT INTO public.reports (report_code, reporter_id, target_kind, target_id, reason, explanation, priority, status)
  VALUES ('RPT-AD07-MSG', v_reporter, 'message', gen_random_uuid(), 'Spam', 'Legacy message report check', 'normal', 'submitted')
  RETURNING id INTO v_rep_id_2;
  PERFORM public.admin_resolve_report_action_atomic(v_rep_id_2, 'dismiss', 'No violation in message');

  -- 14. Standalone moderation in the SAME transaction right after AD07 resolution still fires!
  SELECT count(*)::integer INTO v_before_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'account_restore';
  PERFORM public.admin_moderate_user_atomic(v_seller, 'restore', 'Standalone restore verification');
  SELECT count(*)::integer INTO v_after_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'account_restore';
  IF v_after_cnt - v_before_cnt <> 1 THEN
    RAISE EXCEPTION 'FAIL: Standalone admin_moderate_user_atomic notification suppressed (delta=%)', (v_after_cnt - v_before_cnt);
  END IF;

  SELECT count(*)::integer INTO v_before_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'listing_moderated';
  PERFORM public.admin_moderate_listing_atomic(v_listing_id, false, 'Standalone listing restore verification');
  SELECT count(*)::integer INTO v_after_cnt FROM public.notifications WHERE user_id = v_seller AND kind = 'listing_moderated';
  IF v_after_cnt - v_before_cnt <> 1 THEN
    RAISE EXCEPTION 'FAIL: Standalone admin_moderate_listing_atomic notification suppressed (delta=%)', (v_after_cnt - v_before_cnt);
  END IF;

  -- 15. Existing financial / order records preserved
  SELECT count(*) INTO v_order_count_after FROM public.orders;
  IF v_order_count_after <> v_order_count_before THEN
    RAISE EXCEPTION 'FAIL: Order record count changed during moderation';
  END IF;
END;
$verify$;

ROLLBACK;
