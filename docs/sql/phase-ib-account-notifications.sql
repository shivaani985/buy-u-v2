BEGIN;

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

COMMIT;
