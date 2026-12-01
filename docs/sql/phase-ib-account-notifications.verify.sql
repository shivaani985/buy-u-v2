BEGIN;
-- BEGIN EMBEDDED MIGRATION BODY

-- Keep the callable signature and grants for legacy callers. The preference flag is inert.
CREATE OR REPLACE FUNCTION public.safe_insert_member_notification(
  p_user_id uuid, p_kind text, p_pref_group text, p_title text, p_body text, p_href text, p_dedupe_key text
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
  SELECT public.safe_insert_notification(
    p_user_id, p_kind, p_title, p_body,
    CASE WHEN p_kind = 'review_received' THEN '/seller/reviews' ELSE p_href END,
    p_dedupe_key
  );
$$;

-- Allowlist owner/participant scope with an indistinguishable failure for missing and private targets.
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
    IF p_target_id = v_uid OR NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = p_target_id AND (
        (p.university_role = 'student' AND p.status = 'active'
          AND (EXISTS (SELECT 1 FROM public.storefronts s WHERE s.seller_id = p.id)
            OR EXISTS (SELECT 1 FROM public.listings l WHERE l.seller_id = p.id AND l.status = 'published')))
        OR EXISTS (SELECT 1 FROM public.orders o WHERE
          (o.buyer_id = v_uid AND o.seller_id = p.id) OR (o.seller_id = v_uid AND o.buyer_id = p.id))
        OR EXISTS (SELECT 1 FROM public.conversations c WHERE
          (c.member_a = v_uid AND c.member_b = p.id) OR (c.member_b = v_uid AND c.member_a = p.id))
        OR EXISTS (SELECT 1 FROM public.service_requests sr WHERE
          (sr.buyer_id = v_uid AND sr.seller_id = p.id) OR (sr.seller_id = v_uid AND sr.buyer_id = p.id))
        OR EXISTS (SELECT 1 FROM public.offers ofr WHERE
          (ofr.buyer_id = v_uid AND ofr.seller_id = p.id) OR (ofr.seller_id = v_uid AND ofr.buyer_id = p.id))
      )
    ) THEN
      RAISE EXCEPTION 'REPORT_TARGET_NOT_FOUND';
    END IF;
  ELSIF v_kind = 'listing' THEN
    -- Published listings OR legitimate historical participant (orders/services/offers); unrelated private drafts cannot be probed!
    IF NOT EXISTS (
      SELECT 1 FROM public.listings l
      WHERE l.id = p_target_id AND l.seller_id <> v_uid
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
      WHERE fn.id = p_target_id AND fn.contributor_id <> v_uid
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
      WHERE r.id = p_target_id AND r.buyer_id <> v_uid
        AND (r.hidden = false OR r.buyer_id = v_uid OR r.seller_id = v_uid)
    ) THEN
      RAISE EXCEPTION 'REPORT_TARGET_NOT_FOUND';
    END IF;
  ELSIF v_kind = 'message' THEN
    -- Conversation participant only; neutral error avoids probing unrelated private message UUIDs
    IF NOT EXISTS (
      SELECT 1 FROM public.messages m
      JOIN public.conversations c ON c.id = m.conversation_id
      WHERE m.id = p_target_id AND m.sender_id <> v_uid AND (c.member_a = v_uid OR c.member_b = v_uid)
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

-- Remove the private name fallback from the installed chat sender label only.
DO $chat_name$
DECLARE
  v_definition text := pg_get_functiondef('public.send_contextual_message(uuid,uuid,text,text[],text,uuid,uuid,uuid)'::regprocedure);
  v_before text := $old$COALESCE(NULLIF(btrim(display_name),''),NULLIF(btrim(full_name),''),'UMS Member')$old$;
  v_after text := $new$COALESCE(NULLIF(btrim(display_name),''),'UMS Member')$new$;
BEGIN
  IF (length(v_definition) - length(replace(v_definition,v_before,''))) <> length(v_before) THEN
    RAISE EXCEPTION 'Phase I-B unexpected chat sender projection';
  END IF;
  EXECUTE replace(v_definition,v_before,v_after);
END;
$chat_name$;

-- FOD07-H writes refund/dispute notices directly. Isolate failures from the
-- financial transition while retaining the existing recipients and dedupe key.
DO $dispute_notice$
DECLARE
  v_definition text := pg_get_functiondef('public.notify_dispute_decision(public.orders,uuid,text,integer,boolean)'::regprocedure);
  v_before text := 'ON CONFLICT (user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;';
  v_after text := v_before || E'\nEXCEPTION WHEN OTHERS THEN\n  RAISE WARNING ''Phase I-B dispute decision notification failed (SQLSTATE %)'', SQLSTATE;';
BEGIN
  IF (length(v_definition) - length(replace(v_definition,v_before,''))) <> length(v_before) THEN
    RAISE EXCEPTION 'Phase I-B unexpected dispute decision notification insert';
  END IF;
  EXECUTE replace(v_definition,v_before,v_after);
END;
$dispute_notice$;

CREATE FUNCTION public.phase_ib_notify_order_transition()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
DECLARE
  v_order public.orders;
  v_checkout_code text;
  v_buyer_href text;
BEGIN
  -- The deferred trigger sees final payment/checkout proof even when the order was written first.
  SELECT * INTO v_order FROM public.orders WHERE id = NEW.id;
  IF NOT FOUND OR NOT public.is_order_payment_verified(v_order.id) THEN RETURN NEW; END IF;

  v_buyer_href := '/orders/' || v_order.id::text;
  IF NEW.status = 'paid' AND OLD.status = 'pending_payment'
      AND v_order.status IN ('paid','handed_over','completed','disputed') THEN
    IF v_order.checkout_session_id IS NOT NULL THEN
      SELECT checkout_code INTO v_checkout_code FROM public.checkout_sessions WHERE id = v_order.checkout_session_id;
      PERFORM public.safe_insert_notification(
        v_order.buyer_id,'payment_confirmed','Payment confirmed','Your checkout #' || v_checkout_code || ' is paid.',
        '/orders/checkout/' || v_order.checkout_session_id::text,'ib-checkout-paid-' || v_order.checkout_session_id::text
      );
    ELSE
      PERFORM public.safe_insert_notification(
        v_order.buyer_id,'payment_confirmed','Payment confirmed','Payment for order #' || v_order.order_code || ' is confirmed.',
        v_buyer_href,'ib-payment-paid-' || v_order.id::text
      );
    END IF;
    PERFORM public.safe_insert_notification(
      v_order.seller_id,'new_paid_order','New paid order','Order #' || v_order.order_code || ' is ready for fulfilment.',
      '/seller/orders/' || v_order.id::text,'ib-new-paid-order-' || v_order.id::text
    );
  ELSIF OLD.completed_at IS NULL AND (NEW.status = 'completed' OR NEW.completed_at IS NOT NULL)
      AND v_order.status = 'completed' AND v_order.completed_at IS NOT NULL THEN
    PERFORM public.safe_insert_notification(
      v_order.buyer_id,'order_completed','Order completed',
      'Order #' || v_order.order_code || CASE WHEN v_order.completed_method = 'admin_resolve'
        THEN ' was completed by admin resolution.' ELSE ' was completed.' END,
      v_buyer_href,'ib-order-completed-' || v_order.id::text
    );
    PERFORM public.safe_insert_notification(
      v_order.seller_id,'order_completed','Order completed',
      'Order #' || v_order.order_code || CASE WHEN v_order.completed_method = 'admin_resolve'
        THEN ' was completed by admin resolution.' ELSE ' was completed.' END,
      '/seller/orders/' || v_order.id::text,'ib-order-completed-' || v_order.id::text
    );
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Phase I-B order notification failed (SQLSTATE %)', SQLSTATE;
  RETURN NEW;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_phase_ib_order_notification
AFTER UPDATE OF status, completed_at ON public.orders DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN ((OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('paid','completed'))
  OR (OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL))
EXECUTE FUNCTION public.phase_ib_notify_order_transition();

CREATE FUNCTION public.phase_ib_notify_admins(p_kind text, p_title text, p_body text, p_href text, p_key text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
  SELECT public.safe_insert_notification(au.user_id, p_kind, p_title, p_body, p_href, p_key)
  FROM public.admin_users au
  JOIN public.profiles p ON p.id = au.user_id
  JOIN auth.users u ON u.id = au.user_id
  WHERE au.active AND p.status = 'active' AND u.email_confirmed_at IS NOT NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now()) AND u.deleted_at IS NULL;
$$;

CREATE FUNCTION public.phase_ib_notify_late_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
DECLARE
  v_order public.orders;
  v_buyer uuid;
  v_code text;
  v_href text;
  v_key text;
BEGIN
  IF NEW.verified_at IS NULL OR NEW.transaction_ref IS NULL THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'checkout_sessions' THEN
    v_buyer := NEW.buyer_id;
    v_code := NEW.checkout_code;
    v_href := '/orders/checkout/' || NEW.id::text;
    v_key := 'ib-late-checkout-' || NEW.id::text;
  ELSE
    SELECT * INTO v_order FROM public.orders WHERE id = NEW.order_id AND checkout_session_id IS NULL;
    IF NOT FOUND THEN RETURN NEW; END IF;
    v_buyer := v_order.buyer_id;
    v_code := v_order.order_code;
    v_href := '/orders/' || v_order.id::text;
    v_key := 'ib-late-order-' || v_order.id::text;
  END IF;
  PERFORM public.safe_insert_notification(
    v_buyer,'payment_under_review','Payment under review',
    'Payment for #' || v_code || ' needs review. Please do not pay again.',v_href,v_key
  );
  PERFORM public.phase_ib_notify_admins(
    'payment_under_review','Late payment needs review','Verified late payment for #' || v_code || '.',
    '/admin?finance=payments#financial-management',v_key || '-admin'
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Phase I-B late payment notification failed (SQLSTATE %)', SQLSTATE;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_phase_ib_checkout_payment_review AFTER UPDATE OF payment_status ON public.checkout_sessions
FOR EACH ROW WHEN (OLD.payment_status IS DISTINCT FROM NEW.payment_status AND NEW.payment_status = 'late_payment_review')
EXECUTE FUNCTION public.phase_ib_notify_late_payment();

CREATE TRIGGER trg_phase_ib_legacy_payment_review AFTER UPDATE OF status ON public.payments
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'late_payment_review')
EXECUTE FUNCTION public.phase_ib_notify_late_payment();

CREATE FUNCTION public.phase_ib_notify_moderation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
DECLARE
  v_recipient uuid;
  v_kind text;
  v_label text;
  v_href text;
  v_hidden boolean;
  v_body text;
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
    WHEN 'reports' THEN
      PERFORM public.safe_insert_notification(
        NEW.reporter_id,'report_decided','Community report closed',
        'Moderators have finished reviewing report ' || NEW.report_code || '.',
        '/notifications','ib-report-decision-' || NEW.id::text
      );
      RETURN NEW;
    ELSE
      RETURN NEW;
  END CASE;

  PERFORM public.safe_insert_notification(
    v_recipient,v_kind,v_label || CASE WHEN v_hidden THEN ' was hidden' ELSE ' was restored' END,
    COALESCE(v_body, 'The moderation decision has been recorded.'),v_href,
    'ib-moderation-' || TG_TABLE_NAME || '-' || NEW.id::text || '-' || gen_random_uuid()::text
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Phase I-B moderation notification failed (SQLSTATE %)', SQLSTATE;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_phase_ib_listing_moderation AFTER UPDATE OF status ON public.listings
FOR EACH ROW WHEN ((OLD.status = 'hidden') IS DISTINCT FROM (NEW.status = 'hidden'))
EXECUTE FUNCTION public.phase_ib_notify_moderation();

CREATE TRIGGER trg_phase_ib_notice_moderation AFTER UPDATE OF status ON public.free_notices
FOR EACH ROW WHEN ((OLD.status = 'hidden') IS DISTINCT FROM (NEW.status = 'hidden'))
EXECUTE FUNCTION public.phase_ib_notify_moderation();

CREATE TRIGGER trg_phase_ib_review_moderation AFTER UPDATE OF hidden ON public.reviews
FOR EACH ROW WHEN (OLD.hidden IS DISTINCT FROM NEW.hidden)
EXECUTE FUNCTION public.phase_ib_notify_moderation();

CREATE TRIGGER trg_phase_ib_report_decision AFTER UPDATE OF status ON public.reports
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('resolved','dismissed'))
EXECUTE FUNCTION public.phase_ib_notify_moderation();

CREATE FUNCTION public.phase_ib_notify_dispute_response()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
BEGIN
  PERFORM public.phase_ib_notify_admins(
    'dispute_response','Dispute response received','A participant responded to dispute ' || NEW.dispute_code || '.',
    '/admin?dispute=' || NEW.dispute_code || '#dispute-' || NEW.id::text,'ib-dispute-response-' || NEW.id::text
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Phase I-B dispute response notification failed (SQLSTATE %)', SQLSTATE;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_phase_ib_dispute_response AFTER UPDATE OF seller_responded_at, buyer_responded_at ON public.order_disputes
FOR EACH ROW WHEN ((OLD.seller_responded_at IS NULL AND NEW.seller_responded_at IS NOT NULL)
  OR (OLD.buyer_responded_at IS NULL AND NEW.buyer_responded_at IS NOT NULL))
EXECUTE FUNCTION public.phase_ib_notify_dispute_response();

CREATE FUNCTION public.phase_ib_notify_financial_hold()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'payout_requests' THEN
    PERFORM public.safe_insert_notification(
      NEW.seller_id,'withdrawal_under_review','Withdrawal under review',
      'Withdrawal ' || NEW.withdrawal_code || ' needs review. Please do not submit it again.',
      '/seller/withdrawals','ib-withdrawal-review-' || NEW.id::text
    );
  END IF;
  PERFORM public.phase_ib_notify_admins(
    'financial_review_required','Financial execution needs review',
    CASE WHEN TG_TABLE_NAME = 'payout_requests' THEN 'A withdrawal is held for reconciliation.'
      ELSE 'A refund is held for reconciliation or retry.' END,
    '/admin?finance=' || CASE WHEN TG_TABLE_NAME = 'payout_requests' THEN 'withdrawals' ELSE 'refunds' END ||
      '#financial-management','ib-financial-review-' || TG_TABLE_NAME || '-' || NEW.id::text || '-' || NEW.status
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Phase I-B financial hold notification failed (SQLSTATE %)', SQLSTATE;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_phase_ib_refund_hold AFTER UPDATE OF status ON public.order_refunds
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('reconciliation_required','failed'))
EXECUTE FUNCTION public.phase_ib_notify_financial_hold();

CREATE TRIGGER trg_phase_ib_payout_hold AFTER UPDATE OF status ON public.payout_requests
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'reconciliation_required')
EXECUTE FUNCTION public.phase_ib_notify_financial_hold();

-- Same order-level conditions as withdrawal allocation. Ignore administrative settlement,
-- which already has its own notice. Restrict candidates to protection deadlines after rollout.
CREATE FUNCTION public.phase_ib_notify_normal_release(p_since timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
DECLARE
  v_id uuid;
  v_seller uuid;
  v_code text;
  v_now timestamptz := clock_timestamp();
BEGIN
  FOR v_id,v_seller IN
    SELECT o.id,o.seller_id FROM public.orders o
    WHERE o.status = 'completed' AND o.completed_at IS NOT NULL AND o.dispute_settled_at IS NULL
      AND COALESCE(o.protection_expires_at, o.completed_at + interval '72 hours') BETWEEN p_since AND v_now
      AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = o.seller_id
        AND n.dedupe_key = 'ib-normal-release-' || o.id::text)
    ORDER BY COALESCE(o.protection_expires_at, o.completed_at + interval '72 hours'),o.id
  LOOP
    -- Match the withdrawal path's profile-before-order lock order.
    PERFORM 1 FROM public.profiles p WHERE p.id = v_seller
      AND lower(COALESCE(p.university_role, '')) = 'student'
      AND lower(COALESCE(p.status, '')) = 'active'
    FOR KEY SHARE SKIP LOCKED;
    IF NOT FOUND THEN CONTINUE; END IF;
    SELECT o.order_code INTO v_code FROM public.orders o
    WHERE o.id = v_id AND o.status = 'completed' AND o.dispute_settled_at IS NULL
      AND COALESCE(o.protection_expires_at, o.completed_at + interval '72 hours') BETWEEN p_since AND v_now
      AND public.is_order_payment_verified(o.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.order_disputes d WHERE d.order_id = o.id
          AND (lower(COALESCE(d.status, '')) IN ('open','under_review') OR d.refund_execution_status IN ('pending_execution','failed'))
      )
      AND NOT EXISTS (SELECT 1 FROM public.order_refunds r WHERE r.order_id = o.id
        AND r.status IN ('pending_execution','processing','failed','reconciliation_required'))
      AND o.seller_net_sen > COALESCE((SELECT SUM(f.amount_sen) FROM public.financial_adjustments f
        WHERE f.order_id = o.id AND f.kind = 'seller_earnings_deduction'),0)
        + COALESCE((SELECT SUM(a.allocated_sen) FROM public.payout_allocations a
          WHERE a.order_id = o.id AND a.status IN ('reserved','paid')),0)
    FOR NO KEY UPDATE OF o SKIP LOCKED;
    IF FOUND THEN
      PERFORM public.safe_insert_notification(
        v_seller,'funds_released','Order earnings available',
        'Buyer protection ended for order #' || v_code || '. Check your available earnings.',
        '/seller/withdrawals','ib-normal-release-' || v_id::text
      );
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Phase I-B earnings notifications failed (SQLSTATE %)', SQLSTATE;
END;
$$;

REVOKE ALL ON FUNCTION public.phase_ib_notify_order_transition(),
  public.phase_ib_notify_admins(text,text,text,text,text), public.phase_ib_notify_late_payment(),
  public.phase_ib_notify_moderation(), public.phase_ib_notify_dispute_response(),
  public.phase_ib_notify_financial_hold(), public.phase_ib_notify_normal_release(timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

-- Preserve the job's schedule and existing work. A missing or modified job needs review.
DO $schedule$
DECLARE
  v_job bigint;
  v_cutoff timestamptz := clock_timestamp();
BEGIN
  IF to_regprocedure('cron.alter_job(bigint,text,text,text,text,boolean)') IS NULL THEN
    RAISE NOTICE 'Phase I-B release producer installed. Schedule it on the target database with the rollout cutoff.';
    RETURN;
  END IF;
  SELECT jobid INTO v_job FROM cron.job
  WHERE jobname = 'buyu_release_expired_cart_orders' AND active
    AND trim(command) = 'SELECT public.release_expired_cart_orders();';
  IF NOT FOUND THEN
    RAISE NOTICE 'Existing cart job unavailable or changed. Install the release command manually before acceptance.';
    RETURN;
  END IF;
  PERFORM cron.alter_job(v_job, command => format(
    'SELECT public.release_expired_cart_orders(); SELECT public.phase_ib_notify_normal_release(%L::timestamptz);', v_cutoff
  ));
END;
$schedule$;

-- END EMBEDDED MIGRATION BODY

-- Synthetic fixtures require the current Buy-U schema. All DDL and data roll back.
CREATE FUNCTION pg_temp.phase_ib_reject_notice()
RETURNS trigger LANGUAGE plpgsql AS $failure$
BEGIN
  IF NEW.kind = ANY (string_to_array(current_setting('buyu.phase_ib_failure_kinds', true), ',')) THEN
    RAISE EXCEPTION 'Phase I-B injected notification insert failure for %', NEW.kind;
  END IF;
  RETURN NEW;
END;
$failure$;

CREATE TRIGGER trg_phase_ib_fixture_bad_notice BEFORE INSERT ON public.notifications
FOR EACH ROW EXECUTE FUNCTION pg_temp.phase_ib_reject_notice();

DO $verify$
DECLARE
  v_buyer uuid := gen_random_uuid();
  v_seller uuid := gen_random_uuid();
  v_other_seller uuid := gen_random_uuid();
  v_private uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_checkout uuid := gen_random_uuid();
  v_first uuid := gen_random_uuid();
  v_second uuid := gen_random_uuid();
  v_legacy uuid := gen_random_uuid();
  v_failed uuid := gen_random_uuid();
  v_late uuid := gen_random_uuid();
  v_inactive_order uuid := gen_random_uuid();
  v_listing uuid := gen_random_uuid();
  v_self_listing uuid := gen_random_uuid();
  v_report uuid;
  v_area text;
  v_category text;
  v_nonce text := left(replace(gen_random_uuid()::text,'-',''),10);
  v_target uuid;
  v_other_listing uuid := gen_random_uuid();
  v_notice uuid := gen_random_uuid();
  v_review uuid := gen_random_uuid();
  v_good_cs uuid;
  v_bad_cs uuid;
  v_expired_cs uuid;
  v_good_child uuid;
  v_other_child uuid;
  v_refund_order uuid;
  v_cart_ids uuid[];
  v_pin text;
  v_dispute uuid;
  v_refund uuid;
  v_payout record;
  v_claim record;
  v_success_ref text;
  v_command text;
  v_cron_role text;
  v_expected_free integer;
  v_moderation_reason text := 'Synthetic Phase I-B moderation decision.';
BEGIN
  IF position('NULLIF(btrim(full_name)' IN
      pg_get_functiondef('public.send_contextual_message(uuid,uuid,text,text[],text,uuid,uuid,uuid)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'I-B private full_name fallback remained in send_contextual_message';
  END IF;
  SELECT id INTO STRICT v_area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;
  SELECT id INTO STRICT v_category FROM public.categories WHERE active AND kind = 'product' ORDER BY id LIMIT 1;

  INSERT INTO auth.users (id,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,aud,role,created_at,updated_at)
  SELECT uid, prefix || v_nonce || '@iluv.ums.edu.my','x',now(),'{}','{}','authenticated','authenticated',now(),now()
  FROM (VALUES (v_buyer,'ibb'),(v_seller,'ibs'),(v_other_seller,'ibt'),(v_private,'ibp'),(v_admin,'iba')) AS f(uid,prefix);
  INSERT INTO public.profiles (id,email,full_name,display_name,university_role,status,notification_prefs)
  SELECT uid,prefix || v_nonce || '@iluv.ums.edu.my','Private fixture name',prefix,'student','active',
    '{"inquiries":false,"reviews":false,"community":false}'::jsonb
  FROM (VALUES (v_buyer,'ibb'),(v_seller,'ibs'),(v_other_seller,'ibt'),(v_private,'ibp'),(v_admin,'iba')) AS f(uid,prefix)
  ON CONFLICT (id) DO UPDATE SET status='active', university_role='student', notification_prefs=EXCLUDED.notification_prefs;
  INSERT INTO public.admin_users (user_id,active) VALUES (v_admin,true);

  INSERT INTO public.listings (id,seller_id,title,description,kind,category_id,collection_area_id,price_sen,quantity,
    image_paths,rules_acknowledged,status,published_at)
  SELECT id,seller,'Phase I-B ' || id,'Synthetic campus product for the notification and reporting verifier.',
    'business',v_category,v_area,1000,5,ARRAY[seller::text || '/fixture.jpg'],true,'published',now()
  FROM (VALUES (v_listing,v_seller),(v_self_listing,v_buyer)) AS f(id,seller);

  INSERT INTO public.checkout_sessions
    (id,checkout_code,buyer_id,source,idempotency_key,combined_subtotal_sen,fpx_fee_sen,total_paid_sen,status,payment_deadline)
  VALUES (v_checkout,'IB-CHK-' || v_nonce,v_buyer,'cart',gen_random_uuid()::text,2000,100,2100,'pending_payment',now()+interval '15 minutes');
  INSERT INTO public.orders (id,order_code,buyer_id,seller_id,source,checkout_session_id,subtotal_sen,fpx_fee_sen,total_paid_sen,
    commission_sen,seller_net_sen,status,payment_deadline)
  SELECT id,'IB-' || v_nonce || '-' || suffix,v_buyer,seller,'cart',checkout,1000,
    CASE WHEN checkout IS NULL THEN 100 ELSE 0 END,CASE WHEN checkout IS NULL THEN 1100 ELSE 1000 END,
    20,980,'pending_payment',now()+interval '15 minutes'
  FROM (VALUES (v_first,v_seller,v_checkout,'1'),(v_second,v_other_seller,v_checkout,'2'),
    (v_legacy,v_seller,NULL::uuid,'3'),(v_failed,v_seller,NULL::uuid,'4'),(v_late,v_seller,NULL::uuid,'5')) AS f(id,seller,checkout,suffix);

  -- Checkout finalizes after its child orders. Deferred notices must still see proof.
  UPDATE public.orders SET status='paid',paid_at=now() WHERE id IN (v_first,v_second,v_legacy);
  UPDATE public.checkout_sessions SET status='paid',payment_status='paid',paid_at=now(),verified_at=now(),
    transaction_ref='IB-CHECKOUT-' || v_nonce WHERE id=v_checkout;
  INSERT INTO public.payments (order_id,transaction_ref,amount_sen,status,verified_at)
  VALUES (v_legacy,'IB-PAID-' || v_nonce,1100,'paid',now()),
    (v_failed,'IB-FAILED-' || v_nonce,1100,'failed',NULL),
    (v_late,NULL,1100,'pending',NULL);
  SET CONSTRAINTS trg_phase_ib_order_notification IMMEDIATE;

  IF (SELECT count(*) FROM public.notifications WHERE user_id=v_buyer AND kind='payment_confirmed') <> 2
    OR (SELECT count(*) FROM public.notifications WHERE user_id=v_seller AND kind='new_paid_order') <> 2
    OR (SELECT count(*) FROM public.notifications WHERE user_id=v_other_seller AND kind='new_paid_order'
        AND href='/seller/orders/' || v_second::text) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id=v_buyer AND kind='payment_confirmed'
        AND href='/orders/checkout/' || v_checkout::text) THEN
    RAISE EXCEPTION 'I-B paid group or recipient mismatch';
  END IF;

  UPDATE public.orders SET payment_deadline=clock_timestamp()-interval '1 minute' WHERE id=v_late;
  UPDATE public.payments SET bill_code='IB-LEGACY-' || v_nonce,bill_creation_state='ready' WHERE order_id=v_late;
  SET LOCAL ROLE service_role;
  IF public.confirm_order_payment_atomic(v_late,'IB-LEGACY-' || v_nonce,'IB-LATE-' || v_nonce,1100,'{}')
      IS DISTINCT FROM 'late_payment_reconciliation'
     OR public.confirm_order_payment_atomic(v_late,'IB-LEGACY-' || v_nonce,'IB-LATE-' || v_nonce,1100,'{}')
      IS DISTINCT FROM 'late_payment_reconciliation' THEN
    RAISE EXCEPTION 'I-B legacy late-payment callback or replay';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.payments WHERE order_id=v_late AND status='late_payment_review'
       AND verified_at IS NOT NULL AND transaction_ref='IB-LATE-' || v_nonce) THEN
    RAISE EXCEPTION 'I-B legacy late-payment proof not stored';
  END IF;
  IF (SELECT count(*) FROM public.notifications WHERE user_id=v_buyer AND kind='payment_under_review') <> 1
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id=v_admin AND kind='payment_under_review') THEN
    RAISE EXCEPTION 'I-B verified late payment alert missing or duplicated';
  END IF;

  UPDATE public.orders SET status='paid', paid_at=now() WHERE id=v_failed;
  IF EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key IN ('ib-payment-paid-' || v_failed::text,'ib-new-paid-order-' || v_failed::text)) THEN
    RAISE EXCEPTION 'I-B unverified payment delivered a paid notice';
  END IF;

  -- Exercise both completion sources at the persisted transition boundary.
  UPDATE public.orders SET status='completed',completed_at=now()-interval '4 days',
    protection_expires_at=now()-interval '1 day' WHERE id=v_first;
  UPDATE public.orders SET status='handed_over',handed_over_at=now()-interval '5 days' WHERE id=v_legacy;
  UPDATE public.orders SET status='completed',completed_at=now()-interval '4 days',
    protection_expires_at=now()+interval '1 day' WHERE id=v_legacy;
  UPDATE public.orders SET status='completed' WHERE id=v_first;
  IF (SELECT count(*) FROM public.notifications WHERE user_id IN (v_buyer,v_seller) AND kind='order_completed') <> 4 THEN
    RAISE EXCEPTION 'I-B completion count on both paths';
  END IF;

  PERFORM public.phase_ib_notify_normal_release(now()-interval '15 minutes');
  IF EXISTS (SELECT 1 FROM public.notifications WHERE user_id=v_seller AND kind='funds_released') THEN
    RAISE EXCEPTION 'I-B historical deadline backfilled';
  END IF;
  PERFORM public.phase_ib_notify_normal_release(now()-interval '2 days');
  PERFORM public.phase_ib_notify_normal_release(now()-interval '2 days');
  IF (SELECT count(*) FROM public.notifications WHERE user_id=v_seller AND kind='funds_released') <> 1
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key='ib-normal-release-' || v_first::text) THEN
    RAISE EXCEPTION 'I-B release eligibility or retry count';
  END IF;

  PERFORM public.safe_insert_member_notification(v_seller,'review_received','reviews','Review fixture','Fixture','/seller/analytics','ib-verify-review');
  PERFORM public.safe_insert_member_notification(v_seller,'review_received','reviews','Review fixture','Fixture','/seller/analytics','ib-verify-review');
  IF (SELECT count(*) FROM public.notifications WHERE user_id=v_seller AND dedupe_key='ib-verify-review' AND href='/seller/reviews') <> 1 THEN
    RAISE EXCEPTION 'I-B disabled preferences or review destination';
  END IF;

  INSERT INTO public.notifications (user_id,kind,title,body,read_at,created_at)
  SELECT v_buyer,'new_message','Fixture ' || n,'Fixture',CASE WHEN n > 12 THEN now() END,now()-interval '1 day'-((100-n) * interval '1 second')
  FROM generate_series(1,100) n;
  PERFORM set_config('request.jwt.claim.sub',v_buyer::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  SET LOCAL ROLE authenticated;
  IF (SELECT count(*) FROM public.notifications WHERE user_id=v_buyer AND kind='new_message' AND read_at IS NULL) <> 12
    OR EXISTS (SELECT 1 FROM public.notifications WHERE user_id=v_seller) THEN
    RAISE EXCEPTION 'I-B authoritative old unread total or recipient isolation';
  END IF;
  PERFORM public.mark_notifications_read_atomic(NULL);
  IF EXISTS (SELECT 1 FROM public.notifications WHERE user_id=v_buyer AND read_at IS NULL) THEN
    RAISE EXCEPTION 'I-B Mark All left unread history';
  END IF;
  FOREACH v_target IN ARRAY ARRAY[v_private,gen_random_uuid(),v_buyer] LOOP
    BEGIN
      PERFORM public.submit_report_atomic('user',v_target,'Harassment','A synthetic explanation for this verifier.');
      RAISE EXCEPTION 'I-B private/deleted/self target accepted';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'REPORT_TARGET_NOT_FOUND' THEN RAISE; END IF;
    END;
  END LOOP;
  BEGIN
    PERFORM public.submit_report_atomic('listing',v_self_listing,'Harassment','A synthetic explanation for this verifier.');
    RAISE EXCEPTION 'I-B self listing report was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'REPORT_TARGET_NOT_FOUND' THEN RAISE; END IF;
  END;
  PERFORM public.submit_report_atomic('user',v_seller,'Harassment','A synthetic explanation for this verifier.');
  SELECT out_id INTO STRICT v_report FROM public.submit_report_atomic('listing',v_listing,'Misleading listing','A synthetic explanation for this verifier.');
  RESET ROLE;
  UPDATE public.reports SET status='resolved' WHERE id=v_report;
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id=v_buyer AND dedupe_key='ib-report-decision-' || v_report::text)
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id=v_seller AND read_at IS NULL) THEN
    RAISE EXCEPTION 'I-B report recipient or cross-recipient read isolation';
  END IF;

-- Exercise authenticated cart creation and the service payment callback, not just status writes.
  INSERT INTO public.listings (id,seller_id,title,description,kind,category_id,collection_area_id,
    price_sen,quantity,image_paths,rules_acknowledged,status,published_at)
  VALUES (v_other_listing,v_other_seller,'Second seller fixture','A second eligible listing for one shared checkout.',
    'business',v_category,v_area,1000,5,ARRAY[v_other_seller::text || '/fixture.jpg'],true,'published',now());
  PERFORM set_config('request.jwt.claim.sub',v_buyer::text,true);
  SET LOCAL ROLE authenticated;
  WITH added AS (
    INSERT INTO public.cart_items (user_id,listing_id,quantity)
    VALUES (v_buyer,v_listing,1),(v_buyer,v_other_listing,1) RETURNING id
  ) SELECT array_agg(id) INTO v_cart_ids FROM added;
  SELECT id INTO STRICT v_good_cs FROM public.create_cart_checkout_atomic('ib-good-' || v_nonce,NULL,v_cart_ids);
  RESET ROLE;
  UPDATE public.checkout_sessions SET bill_creation_state='ready',bill_code='IB-GOOD-' || v_nonce
    WHERE id=v_good_cs;
  SET CONSTRAINTS trg_phase_ib_order_notification DEFERRED;
  SET LOCAL ROLE service_role;
  IF public.confirm_checkout_payment_atomic(v_good_cs,'IB-GOOD-' || v_nonce,'IB-GOOD-TX-' || v_nonce,2100,'{}')
      IS DISTINCT FROM 'confirmed_paid'
    OR public.confirm_checkout_payment_atomic(v_good_cs,'IB-GOOD-' || v_nonce,'IB-GOOD-TX-' || v_nonce,2100,'{}')
      IS DISTINCT FROM 'already_paid' THEN
    RAISE EXCEPTION 'I-B checkout callback or replay failed';
  END IF;
  RESET ROLE;
  SET CONSTRAINTS trg_phase_ib_order_notification IMMEDIATE;
  SELECT id,pickup_pin INTO STRICT v_good_child,v_pin FROM public.orders
    WHERE checkout_session_id=v_good_cs AND seller_id=v_seller AND status='paid';
  SELECT id INTO STRICT v_other_child FROM public.orders
    WHERE checkout_session_id=v_good_cs AND seller_id=v_other_seller AND status='paid';
  IF (SELECT count(*) FROM public.notifications WHERE user_id=v_buyer
        AND dedupe_key='ib-checkout-paid-' || v_good_cs::text) <> 1
    OR (SELECT count(*) FROM public.notifications WHERE (user_id,dedupe_key) IN
        ((v_seller,'ib-new-paid-order-' || v_good_child::text),(v_other_seller,'ib-new-paid-order-' || v_other_child::text))) <> 2 THEN
    RAISE EXCEPTION 'I-B callback recipient or checkout dedupe';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',v_seller::text,true);
  SET LOCAL ROLE authenticated;
  IF (SELECT outcome FROM public.verify_order_pickup_pin_atomic(v_good_child,v_pin)) IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'I-B PIN completion RPC did not complete the paid order';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.notifications WHERE user_id IN (v_buyer,v_seller)
       AND dedupe_key='ib-order-completed-' || v_good_child::text) <> 2 THEN
    RAISE EXCEPTION 'I-B PIN RPC completion notification missing';
  END IF;

  -- Reject notification INSERTs while verifying a genuinely payable second checkout.
  PERFORM set_config('request.jwt.claim.sub',v_buyer::text,true);
  SET LOCAL ROLE authenticated;
  WITH added AS (
    INSERT INTO public.cart_items (user_id,listing_id,quantity)
    VALUES (v_buyer,v_listing,1) RETURNING id
  ) SELECT array_agg(id) INTO v_cart_ids FROM added;
  SELECT id INTO STRICT v_bad_cs FROM public.create_cart_checkout_atomic('ib-failure-' || v_nonce,NULL,v_cart_ids);
  RESET ROLE;
  UPDATE public.checkout_sessions SET bill_creation_state='ready',bill_code='IB-FAILURE-' || v_nonce
    WHERE id=v_bad_cs;
  PERFORM set_config('buyu.phase_ib_failure_kinds','payment_confirmed,new_paid_order',true);
  SET CONSTRAINTS trg_phase_ib_order_notification DEFERRED;
  SET LOCAL ROLE service_role;
  IF public.confirm_checkout_payment_atomic(v_bad_cs,'IB-FAILURE-' || v_nonce,'IB-FAILURE-TX-' || v_nonce,1100,'{}')
      IS DISTINCT FROM 'confirmed_paid' THEN
    RAISE EXCEPTION 'I-B notification failure interrupted verified payment';
  END IF;
  RESET ROLE;
  SET CONSTRAINTS trg_phase_ib_order_notification IMMEDIATE;
  SELECT id INTO STRICT v_refund_order FROM public.orders WHERE checkout_session_id=v_bad_cs AND status='paid';
  IF NOT public.is_order_payment_verified(v_refund_order)
    OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key IN
        ('ib-checkout-paid-' || v_bad_cs::text,'ib-new-paid-order-' || v_refund_order::text)) THEN
    RAISE EXCEPTION 'I-B paid state or notification insert failure was not exercised';
  END IF;

  SELECT pickup_pin INTO STRICT v_pin FROM public.orders WHERE id=v_other_child;
  PERFORM set_config('buyu.phase_ib_failure_kinds','order_completed',true);
  PERFORM set_config('request.jwt.claim.sub',v_other_seller::text,true);
  SET LOCAL ROLE authenticated;
  IF (SELECT outcome FROM public.verify_order_pickup_pin_atomic(v_other_child,v_pin)) IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'I-B notification failure interrupted PIN completion';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.orders WHERE id=v_other_child AND status='completed'
      AND completed_at IS NOT NULL AND protection_expires_at IS NOT NULL AND pickup_pin IS NULL)
    OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key='ib-order-completed-' || v_other_child::text) THEN
    RAISE EXCEPTION 'I-B completion state or notification insert failure was not exercised';
  END IF;
  PERFORM set_config('buyu.phase_ib_failure_kinds','',true);

  -- A real expired cart reservation lets the verifier execute the scheduled command as configured.
  PERFORM set_config('request.jwt.claim.sub',v_buyer::text,true);
  SET LOCAL ROLE authenticated;
  WITH added AS (
    INSERT INTO public.cart_items (user_id,listing_id,quantity)
    VALUES (v_buyer,v_listing,1) RETURNING id
  ) SELECT array_agg(id) INTO v_cart_ids FROM added;
  SELECT id INTO STRICT v_expired_cs FROM public.create_cart_checkout_atomic('ib-expiry-' || v_nonce,NULL,v_cart_ids);
  RESET ROLE;
  UPDATE public.checkout_sessions SET created_at=clock_timestamp()-interval '3 minutes',
    payment_deadline=clock_timestamp()-interval '1 minute',bill_creation_state='ready',
    bill_code='IB-EXPIRE-' || v_nonce WHERE id=v_expired_cs;
  SET LOCAL ROLE service_role;
  IF public.confirm_checkout_payment_atomic(v_expired_cs,'IB-EXPIRE-' || v_nonce,'IB-LATE-CHECKOUT-' || v_nonce,1100,'{}')
      IS DISTINCT FROM 'late_payment_reconciliation'
    OR public.confirm_checkout_payment_atomic(v_expired_cs,'IB-EXPIRE-' || v_nonce,'IB-LATE-CHECKOUT-' || v_nonce,1100,'{}')
      IS DISTINCT FROM 'late_payment_reconciliation' THEN
    RAISE EXCEPTION 'I-B checkout late-payment callback or replay';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.checkout_sessions WHERE id=v_expired_cs AND payment_status='late_payment_review'
       AND verified_at IS NOT NULL AND transaction_ref='IB-LATE-CHECKOUT-' || v_nonce AND paid_at IS NULL)
    OR (SELECT count(*) FROM public.notifications WHERE (user_id,dedupe_key) IN
       ((v_buyer,'ib-late-checkout-' || v_expired_cs::text),(v_admin,'ib-late-checkout-' || v_expired_cs::text || '-admin'))) <> 2
    OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key='ib-checkout-paid-' || v_expired_cs::text) THEN
    RAISE EXCEPTION 'I-B checkout late proof or destinations';
  END IF;
  SELECT reserved_quantity-1 INTO STRICT v_expected_free FROM public.listings WHERE id=v_listing;
  IF v_expected_free < 0 THEN RAISE EXCEPTION 'I-B expired checkout had no stock reservation'; END IF;
  UPDATE public.orders SET protection_expires_at=clock_timestamp() WHERE id=v_good_child;

  IF to_regclass('cron.job') IS NOT NULL THEN
    SELECT username,command INTO v_cron_role,v_command FROM cron.job
    WHERE jobname='buyu_release_expired_cart_orders' AND active;
  END IF;
  IF v_command IS NULL THEN
    RAISE NOTICE 'I-B no active cart job on isolated database. Testing its two operations as postgres with a fixture cutoff.';
    v_cron_role := 'postgres';
    v_command := 'SELECT public.release_expired_cart_orders(); SELECT public.phase_ib_notify_normal_release(clock_timestamp()-interval ''1 minute'');';
  ELSIF v_cron_role IS DISTINCT FROM 'postgres' OR v_command NOT LIKE
      'SELECT public.release_expired_cart_orders(); SELECT public.phase_ib_notify_normal_release(%' THEN
    RAISE EXCEPTION 'I-B existing scheduled command/role did not match the installed contract';
  END IF;
  PERFORM set_config('buyu.phase_ib_failure_kinds','funds_released',true);
  EXECUTE format('SET LOCAL ROLE %I',v_cron_role);
  EXECUTE v_command;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.checkout_sessions WHERE id=v_expired_cs AND status='expired'
        AND payment_status='late_payment_review')
    OR (SELECT reserved_quantity FROM public.listings WHERE id=v_listing) IS DISTINCT FROM v_expected_free
    OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key='ib-normal-release-' || v_good_child::text) THEN
    RAISE EXCEPTION 'I-B scheduled expiry interfered with or failed release not exercised';
  END IF;
  PERFORM set_config('buyu.phase_ib_failure_kinds','',true);
  EXECUTE format('SET LOCAL ROLE %I',v_cron_role);
  EXECUTE v_command;
  EXECUTE v_command;
  RESET ROLE;
  IF (SELECT count(*) FROM public.notifications WHERE user_id=v_seller
        AND dedupe_key='ib-normal-release-' || v_good_child::text) <> 1 THEN
    RAISE EXCEPTION 'I-B scheduled release not emitted exactly once as the configured role';
  END IF;

-- Existing moderation RPCs use the same triggers for hide and restore.
  INSERT INTO public.free_notices (
  id, contributor_id, title, description,
  pickup_location, image_paths, published_at, expires_at
)
VALUES (
  v_notice, v_seller, 'Synthetic donation',
  'Synthetic notice for moderation.',
  'Campus collection point',
  ARRAY[v_seller::text || '/fixture.jpg'],
  now(), now() + interval '72 hours'
);
  INSERT INTO public.reviews (id,order_id,listing_id,buyer_id,seller_id,rating,comment,is_anonymous,hidden)
  VALUES (v_review,v_good_child,v_listing,v_buyer,v_seller,5,'Synthetic anonymous review.',true,false);
  PERFORM set_config('request.jwt.claim.sub',v_admin::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM public.admin_moderate_listing_atomic(v_listing,true,v_moderation_reason);
  PERFORM public.admin_moderate_listing_atomic(v_listing,true,v_moderation_reason);
  PERFORM public.admin_moderate_listing_atomic(v_listing,false,v_moderation_reason);
  PERFORM public.admin_moderate_free_notice_atomic(v_notice,true,v_moderation_reason);
  PERFORM public.admin_moderate_free_notice_atomic(v_notice,false,v_moderation_reason);
  PERFORM public.admin_moderate_review_atomic(v_review,true,v_moderation_reason);
  PERFORM public.admin_moderate_review_atomic(v_review,false,v_moderation_reason);
  RESET ROLE;
  IF (SELECT count(*) FROM public.notifications WHERE user_id=v_seller AND kind='listing_moderated' AND href='/seller/listings') <> 2
    OR (SELECT count(*) FROM public.notifications WHERE user_id=v_seller AND kind='free_notice_moderated' AND href='/free-items') <> 2
    OR (SELECT count(*) FROM public.notifications WHERE user_id=v_buyer AND kind='review_moderated' AND href='/orders') <> 2
    OR EXISTS (SELECT 1 FROM public.notifications WHERE user_id=v_seller AND kind='review_moderated') THEN
    RAISE EXCEPTION 'I-B moderation delivery, restore or anonymous reviewer privacy';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',v_buyer::text,true);
  SET LOCAL ROLE authenticated;
  SELECT id INTO STRICT v_dispute FROM public.open_order_dispute_atomic(v_refund_order,'not_received',
    'Synthetic provider lifecycle dispute for the rollback verifier.','{}',NULL);
  PERFORM set_config('request.jwt.claim.sub',v_seller::text,true);
  PERFORM public.submit_seller_dispute_response_atomic(v_dispute,'Synthetic seller response for this dispute.','{}');
  PERFORM public.submit_seller_dispute_response_atomic(v_dispute,'Updated synthetic seller response.','{}');
  PERFORM set_config('request.jwt.claim.sub',v_admin::text,true);
  PERFORM public.admin_mark_dispute_under_review_atomic(v_dispute);
  PERFORM set_config('buyu.phase_ib_failure_kinds','refund_approved',true);
  PERFORM public.admin_resolve_order_dispute_atomic(v_dispute,'full_refund',
    'Synthetic refund decision to verify independent notification delivery.',NULL,NULL,false,false);
  RESET ROLE;
  SELECT id INTO STRICT v_refund FROM public.order_refunds WHERE dispute_id=v_dispute AND status='pending_execution';
  IF (SELECT count(*) FROM public.notifications WHERE user_id=v_admin AND dedupe_key='ib-dispute-response-' || v_dispute::text) <> 1
    OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key='dispute-decision-' || v_dispute::text) THEN
    RAISE EXCEPTION 'I-B response duplicate or failed approval notification was not exercised';
  END IF;
  PERFORM set_config('buyu.phase_ib_failure_kinds','',true);

  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT v_claim FROM public.claim_order_refund_execution_atomic(v_refund,v_admin);
  PERFORM public.record_provider_attempt_outcome_atomic(v_claim.attempt_token,'failed',NULL,'Synthetic definitive failure');
  IF public.finalize_order_refund_atomic(v_refund,v_claim.attempt_token,'failed',NULL,NULL) IS DISTINCT FROM 'failed' THEN
    RAISE EXCEPTION 'I-B definitive refund failure not recorded';
  END IF;
  SELECT * INTO STRICT v_claim FROM public.claim_order_refund_execution_atomic(v_refund,v_admin);
  IF public.finalize_order_refund_atomic(v_refund,v_claim.attempt_token,'reconciliation_required',NULL,'Synthetic provider delay')
    IS DISTINCT FROM 'reconciliation_required' THEN
    RAISE EXCEPTION 'I-B uncertain refund state not recorded';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.notifications WHERE user_id=v_admin AND href='/admin?finance=refunds#financial-management'
       AND dedupe_key IN ('ib-financial-review-order_refunds-' || v_refund::text || '-failed',
                          'ib-financial-review-order_refunds-' || v_refund::text || '-reconciliation_required')) <> 2 THEN
    RAISE EXCEPTION 'I-B refund exception notices or destinations';
  END IF;
  v_success_ref := 'SIM-RFD-IB-' || v_nonce;
  PERFORM set_config('buyu.phase_ib_failure_kinds','refund_succeeded',true);
  SET LOCAL ROLE service_role;
  PERFORM public.record_provider_attempt_outcome_atomic(v_claim.attempt_token,'succeeded',v_success_ref,NULL);
  IF public.finalize_order_refund_atomic(v_refund,v_claim.attempt_token,'succeeded',v_success_ref,NULL) IS DISTINCT FROM 'succeeded'
     OR public.finalize_order_refund_atomic(v_refund,v_claim.attempt_token,'succeeded',v_success_ref,NULL) IS DISTINCT FROM 'already_succeeded' THEN
    RAISE EXCEPTION 'I-B notification failure interrupted verified refund';
  END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.financial_adjustments WHERE refund_id=v_refund) <> 3
    OR NOT EXISTS (SELECT 1 FROM public.orders WHERE id=v_refund_order AND status='refunded')
    OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key='refund-succeeded-' || v_refund::text) THEN
    RAISE EXCEPTION 'I-B refund ledger, order status, or insert failure';
  END IF;
  PERFORM set_config('buyu.phase_ib_failure_kinds','',true);

  -- Minimal release-eligibility exclusions using legitimate RPC lifecycles (no direct dispute/refund inserts):
  -- 1) Active dispute on v_legacy (opened via RPC); 2) Inactive seller (v_private); 3) Reserved & paid payout on v_other_child.
  PERFORM set_config('request.jwt.claim.sub',v_buyer::text,true);
  SET LOCAL ROLE authenticated;
  PERFORM public.open_order_dispute_atomic(v_legacy,'not_received',
    'Synthetic active dispute for release exclusion check.','{}',NULL);
  RESET ROLE;
  UPDATE public.orders SET protection_expires_at=clock_timestamp()-interval '1 minute' WHERE id IN (v_legacy,v_other_child);

  INSERT INTO public.orders (id,order_code,buyer_id,seller_id,source,subtotal_sen,fpx_fee_sen,total_paid_sen,
    commission_sen,seller_net_sen,status,payment_deadline,paid_at,completed_at,protection_expires_at)
  VALUES (v_inactive_order,'IB-' || v_nonce || '-inactive',v_buyer,v_private,'cart',
    1000,100,1100,20,980,'completed',now()-interval '4 days',now()-interval '4 days',
    now()-interval '4 days',clock_timestamp()-interval '1 minute');
  INSERT INTO public.payments (order_id,transaction_ref,amount_sen,status,verified_at)
  VALUES (v_inactive_order,'IB-INACT-' || v_nonce,1100,'paid',now());
  UPDATE public.profiles SET status='suspended' WHERE id=v_private;

  INSERT INTO public.seller_payout_accounts (seller_id,bank_name,account_number,account_holder_name,
    account_number_encrypted,validation_status,is_active)
  VALUES (v_other_seller,'Maybank','00000000','Synthetic seller','v1:fixture','validated',true);

  SET LOCAL ROLE service_role;
  SELECT * INTO STRICT v_payout FROM public.create_seller_withdrawal_atomic(v_other_seller,980,'ib-payout-' || v_nonce);
  RESET ROLE;

  -- A producer failure outside the safe INSERT helper must leave the payout transition intact.
  BEGIN
    EXECUTE $injected$
      CREATE OR REPLACE FUNCTION public.phase_ib_notify_admins(p_kind text, p_title text, p_body text, p_href text, p_key text)
      RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $stub$
      BEGIN
        RAISE EXCEPTION 'Phase I-B injected admin notification producer failure';
      END;
      $stub$
    $injected$;
    SET LOCAL ROLE service_role;
    IF public.finalize_seller_withdrawal_atomic(v_payout.withdrawal_id,v_payout.attempt_token,
        'reconciliation_required',NULL,'Synthetic producer failure') IS DISTINCT FROM 'reconciliation_required' THEN
      RAISE EXCEPTION 'I-B producer failure interrupted withdrawal reconciliation';
    END IF;
    RESET ROLE;
    IF NOT EXISTS (SELECT 1 FROM public.payout_requests WHERE id=v_payout.withdrawal_id AND status='reconciliation_required')
      OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key='ib-withdrawal-review-' || v_payout.withdrawal_id::text) THEN
      RAISE EXCEPTION 'I-B producer exception boundary not exercised';
    END IF;
    RAISE SQLSTATE 'PZ001' USING MESSAGE = 'Rewind successful producer fault probe';
  EXCEPTION WHEN SQLSTATE 'PZ001' THEN
    NULL;
  END;

  SET LOCAL ROLE service_role;
  IF public.finalize_seller_withdrawal_atomic(v_payout.withdrawal_id,v_payout.attempt_token,
      'reconciliation_required',NULL,'Synthetic uncertain withdrawal') IS DISTINCT FROM 'reconciliation_required' THEN
    RAISE EXCEPTION 'I-B withdrawal reconciliation state not recorded';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id=v_other_seller AND href='/seller/withdrawals'
      AND dedupe_key='ib-withdrawal-review-' || v_payout.withdrawal_id::text)
    OR NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id=v_admin AND href='/admin?finance=withdrawals#financial-management'
      AND dedupe_key='ib-financial-review-payout_requests-' || v_payout.withdrawal_id::text || '-reconciliation_required') THEN
    RAISE EXCEPTION 'I-B uncertain withdrawal should notify seller and admin';
  END IF;

  PERFORM public.phase_ib_notify_normal_release(clock_timestamp()-interval '10 minutes');
  IF EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key IN (
      'ib-normal-release-' || v_legacy::text,
      'ib-normal-release-' || v_inactive_order::text,
      'ib-normal-release-' || v_other_child::text,
      'ib-normal-release-' || v_refund_order::text)) THEN
    RAISE EXCEPTION 'I-B ineligible earnings were announced as available';
  END IF;

  PERFORM set_config('buyu.phase_ib_failure_kinds','withdrawal_succeeded',true);
  v_success_ref := 'SIM-TRF-IB-' || v_nonce;
  SET LOCAL ROLE service_role;
  PERFORM public.record_provider_attempt_outcome_atomic(v_payout.attempt_token,'paid',v_success_ref,NULL);
  IF public.finalize_seller_withdrawal_atomic(v_payout.withdrawal_id,v_payout.attempt_token,'paid',v_success_ref,NULL)
    IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'I-B notification failure interrupted verified withdrawal';
  END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.payout_requests WHERE id=v_payout.withdrawal_id AND status='paid')
     OR EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key='wdr-paid-' || v_payout.withdrawal_id::text) THEN
    RAISE EXCEPTION 'I-B withdrawal paid status or insert failure';
  END IF;
  PERFORM set_config('buyu.phase_ib_failure_kinds','',true);
  PERFORM public.phase_ib_notify_normal_release(clock_timestamp()-interval '10 minutes');
  IF EXISTS (SELECT 1 FROM public.notifications WHERE dedupe_key='ib-normal-release-' || v_other_child::text) THEN
    RAISE EXCEPTION 'I-B successfully paid allocation was announced as available';
  END IF;
END;
$verify$;

ROLLBACK;
