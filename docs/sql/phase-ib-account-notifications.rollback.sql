-- Use only to revert Phase I-B on the same baseline from which it was prepared.
-- Keep delivered notifications and read state. Restore the prior app before retiring the DB changes.
BEGIN;

DO $schedule$
DECLARE v_job bigint;
BEGIN
  IF to_regprocedure('cron.alter_job(bigint,text,text,text,text,boolean)') IS NULL THEN RETURN; END IF;
  SELECT jobid INTO v_job FROM cron.job WHERE jobname='buyu_release_expired_cart_orders'
    AND command LIKE 'SELECT public.release_expired_cart_orders(); SELECT public.phase_ib_notify_normal_release(%';
  IF FOUND THEN
    PERFORM cron.alter_job(v_job, command => 'SELECT public.release_expired_cart_orders();');
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE command LIKE '%phase_ib_notify_normal_release%') THEN
    RAISE EXCEPTION 'Remove the manually scheduled Phase I-B release call before rollback';
  END IF;
END;
$schedule$;
DROP TRIGGER IF EXISTS trg_phase_ib_order_notification ON public.orders;
DROP TRIGGER IF EXISTS trg_phase_ib_checkout_payment_review ON public.checkout_sessions;
DROP TRIGGER IF EXISTS trg_phase_ib_legacy_payment_review ON public.payments;
DROP TRIGGER IF EXISTS trg_phase_ib_listing_moderation ON public.listings;
DROP TRIGGER IF EXISTS trg_phase_ib_notice_moderation ON public.free_notices;
DROP TRIGGER IF EXISTS trg_phase_ib_review_moderation ON public.reviews;
DROP TRIGGER IF EXISTS trg_phase_ib_report_decision ON public.reports;
DROP TRIGGER IF EXISTS trg_phase_ib_dispute_response ON public.order_disputes;
DROP TRIGGER IF EXISTS trg_phase_ib_refund_hold ON public.order_refunds;
DROP TRIGGER IF EXISTS trg_phase_ib_payout_hold ON public.payout_requests;
DROP FUNCTION IF EXISTS public.phase_ib_notify_order_transition(), public.phase_ib_notify_late_payment(),
  public.phase_ib_notify_moderation(), public.phase_ib_notify_dispute_response(), public.phase_ib_notify_financial_hold(),
  public.phase_ib_notify_admins(text,text,text,text,text), public.phase_ib_notify_normal_release(timestamptz);

CREATE OR REPLACE FUNCTION public.submit_report_atomic(p_target_kind text, p_target_id uuid, p_reason text, p_explanation text)
 RETURNS TABLE(out_id uuid, out_report_code text, out_status text, out_created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_kind text := lower(trim(COALESCE(p_target_kind, '')));
  v_reason text := trim(COALESCE(p_reason, ''));
  v_expl text := trim(COALESCE(p_explanation, ''));
  v_now timestamptz := clock_timestamp();
  v_code text;
  v_priority text;
  v_row public.reports;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'UNAUTHORIZED' USING ERRCODE = '42501';
  END IF;

  IF v_kind NOT IN ('listing', 'user', 'review', 'message', 'free_notice') OR p_target_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_REPORT_TARGET';
  END IF;

  IF v_reason NOT IN (
    'Misleading listing',
    'Prohibited item',
    'Scam or suspicious activity',
    'Harassment',
    'Inappropriate content',
    'Spam',
    'Impersonation',
    'Other policy violation'
  ) THEN
    RAISE EXCEPTION 'INVALID_REPORT_REASON';
  END IF;

  IF length(v_expl) < 10 OR length(v_expl) > 1500 THEN
    RAISE EXCEPTION 'INVALID_REPORT_DETAILS';
  END IF;

  -- Target visibility & participant authorization checks (neutral REPORT_TARGET_NOT_FOUND prevents probing private drafts/messages!)
  IF v_kind = 'user' THEN
    IF p_target_id = v_uid THEN RAISE EXCEPTION 'CANNOT_REPORT_SELF'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_target_id) THEN
      RAISE EXCEPTION 'REPORT_TARGET_NOT_FOUND';
    END IF;
  ELSIF v_kind = 'listing' THEN
    -- Published listings OR legitimate historical participant (orders/services/offers); unrelated private drafts cannot be probed!
    IF NOT EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = p_target_id
        AND (
          l.status = 'published'
          OR EXISTS (
            SELECT 1 FROM public.order_items oi
            JOIN public.orders o ON o.id = oi.order_id
            WHERE oi.listing_id = l.id AND (o.buyer_id = v_uid OR o.seller_id = v_uid)
          )
          OR EXISTS (
            SELECT 1 FROM public.service_requests sr
            WHERE sr.listing_id = l.id AND (sr.buyer_id = v_uid OR sr.seller_id = v_uid)
          )
          OR EXISTS (
            SELECT 1 FROM public.offers ofr
            WHERE ofr.listing_id = l.id AND (ofr.buyer_id = v_uid OR ofr.seller_id = v_uid)
          )
        )
    ) THEN
      RAISE EXCEPTION 'REPORT_TARGET_NOT_FOUND';
    END IF;
  ELSIF v_kind = 'free_notice' THEN
    -- Active notices OR legitimate historical claim participant
    IF NOT EXISTS (
      SELECT 1 FROM public.free_notices fn
      WHERE fn.id = p_target_id
        AND (
          (fn.status = 'active' AND fn.expires_at > v_now AND fn.pickup_location IS NOT NULL)
          OR EXISTS (
            SELECT 1 FROM public.free_notice_claims fc
            WHERE fc.notice_id = fn.id AND (fc.donor_id = v_uid OR fc.recipient_id = v_uid)
          )
        )
    ) THEN
      RAISE EXCEPTION 'REPORT_TARGET_NOT_FOUND';
    END IF;
  ELSIF v_kind = 'review' THEN
    -- Publicly visible review OR authorized participant (buyer/seller)
    IF NOT EXISTS (
      SELECT 1 FROM public.reviews r
      WHERE r.id = p_target_id
        AND (r.hidden = false OR r.buyer_id = v_uid OR r.seller_id = v_uid)
    ) THEN
      RAISE EXCEPTION 'REPORT_TARGET_NOT_FOUND';
    END IF;
  ELSIF v_kind = 'message' THEN
    -- Conversation participant only; neutral error avoids probing unrelated private message UUIDs
    IF NOT EXISTS (
      SELECT 1 FROM public.messages m
      JOIN public.conversations c ON c.id = m.conversation_id
      WHERE m.id = p_target_id AND (c.member_a = v_uid OR c.member_b = v_uid)
    ) THEN
      RAISE EXCEPTION 'REPORT_TARGET_NOT_FOUND';
    END IF;
  END IF;

  v_priority := CASE
    WHEN lower(v_reason) IN ('scam or suspicious activity', 'prohibited item', 'harassment') THEN 'high'
    ELSE 'normal'
  END;

  v_code := 'RPT-'
    || to_char(v_now AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYMM')
    || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO public.reports (
    report_code, reporter_id, target_kind, target_id, reason, explanation,
    priority, status, created_at, updated_at
  ) VALUES (
    v_code, v_uid, v_kind, p_target_id, v_reason, v_expl,
    v_priority, 'submitted', v_now, v_now
  )
  RETURNING * INTO v_row;

  UPDATE public.profiles SET last_active_at = v_now WHERE id = v_uid;

  RETURN QUERY SELECT v_row.id, v_row.report_code, v_row.status, v_row.created_at;
END;
$function$;

CREATE OR REPLACE FUNCTION public.safe_insert_member_notification(p_user_id uuid, p_kind text, p_pref_group text, p_title text, p_body text, p_href text, p_dedupe_key text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_prefs jsonb;
  v_enabled boolean := true;
BEGIN
  IF p_user_id IS NULL THEN RETURN; END IF;
  IF p_pref_group IS NOT NULL THEN
    SELECT p.notification_prefs INTO v_prefs FROM public.profiles p WHERE p.id = p_user_id;
    IF v_prefs IS NOT NULL
       AND jsonb_typeof(v_prefs) = 'object'
       AND jsonb_typeof(v_prefs->p_pref_group) = 'boolean' THEN
      v_enabled := (v_prefs->>p_pref_group)::boolean;
    END IF;
    IF NOT v_enabled THEN
      RETURN;
    END IF;
  END IF;
  BEGIN
    PERFORM public.safe_insert_notification(p_user_id, p_kind, p_title, p_body, p_href, p_dedupe_key);
  EXCEPTION WHEN OTHERS THEN
    RETURN;
  END;
END;
$function$;

-- Restore the original chat sender label.
DO $chat_name$
DECLARE
  v_definition text := pg_get_functiondef('public.send_contextual_message(uuid,uuid,text,text[],text,uuid,uuid,uuid)'::regprocedure);
  v_before text := $old$COALESCE(NULLIF(btrim(display_name),''),'UMS Member')$old$;
  v_after text := $new$COALESCE(NULLIF(btrim(display_name),''),NULLIF(btrim(full_name),''),'UMS Member')$new$;
BEGIN
  IF (length(v_definition) - length(replace(v_definition,v_before,''))) <> length(v_before) THEN
    RAISE EXCEPTION 'Phase I-B unexpected chat sender projection';
  END IF;
  EXECUTE replace(v_definition,v_before,v_after);
END;
$chat_name$;

-- Restore the installed FOD07-H notice behaviour without changing its grants.
DO $dispute_notice$
DECLARE
  v_definition text := replace(pg_get_functiondef('public.notify_dispute_decision(public.orders,uuid,text,integer,boolean)'::regprocedure), E'\r\n', E'\n');
  v_before text := 'ON CONFLICT (user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;';
  v_after text := v_before || E'\nEXCEPTION WHEN OTHERS THEN\n  RAISE WARNING ''Phase I-B dispute decision notification failed (SQLSTATE %)'', SQLSTATE;';
BEGIN
  IF (length(v_definition) - length(replace(v_definition,v_after,''))) <> length(v_after) THEN
    RAISE EXCEPTION 'Phase I-B unexpected dispute decision notification insert';
  END IF;
  EXECUTE replace(v_definition,v_after,v_before);
END;
$dispute_notice$;

COMMIT;
