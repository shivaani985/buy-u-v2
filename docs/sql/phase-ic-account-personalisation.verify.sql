BEGIN;
-- BEGIN EMBEDDED MIGRATION BODY

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('member-avatars','member-avatars',false,921600,ARRAY['image/webp'])
ON CONFLICT (id) DO NOTHING;

DO $avatar_bucket$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='member-avatars' AND name='member-avatars'
    AND public IS FALSE AND file_size_limit=921600 AND allowed_mime_types=ARRAY['image/webp']) THEN
    RAISE EXCEPTION 'UNEXPECTED_MEMBER_AVATAR_BUCKET_CONFIGURATION';
  END IF;
END;
$avatar_bucket$;

-- The app reads and writes this bucket only after session, path and file checks.
DROP POLICY IF EXISTS phase_ic_member_avatar_server_only ON storage.objects;
CREATE POLICY phase_ic_member_avatar_server_only ON storage.objects AS RESTRICTIVE FOR ALL TO anon, authenticated
USING (bucket_id <> 'member-avatars')
WITH CHECK (bucket_id <> 'member-avatars');

CREATE FUNCTION public.save_member_category_interests(p_category_ids text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO public, pg_temp AS $$
DECLARE
  v_member uuid := auth.uid();
BEGIN
  IF v_member IS NULL OR NOT public.is_active_member() THEN
    RAISE EXCEPTION 'ACTIVE_MEMBER_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_category_ids IS NULL OR cardinality(p_category_ids) > 100 OR EXISTS (
    SELECT 1 FROM unnest(p_category_ids) AS selected(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.categories c
      WHERE c.id = selected.id AND c.active AND c.kind IN ('product','service')
    )
  ) THEN
    RAISE EXCEPTION 'INVALID_INTEREST_CATEGORY';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('buyu:interests:' || v_member::text,0));
  DELETE FROM public.user_category_interests WHERE user_id = v_member AND NOT (category_id = ANY(p_category_ids));
  INSERT INTO public.user_category_interests(user_id,category_id)
  SELECT v_member,selected.id FROM unnest(p_category_ids) AS selected(id)
  ON CONFLICT (user_id,category_id) DO NOTHING;
END;
$$;

CREATE FUNCTION public.get_member_recommendations(p_exclude uuid[] DEFAULT '{}')
RETURNS TABLE(listing_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO public, pg_temp AS $$
  WITH viewer AS (
    SELECT auth.uid() AS id
    WHERE auth.uid() IS NOT NULL AND public.is_active_member()
  ), eligible AS MATERIALIZED (
    SELECT l.id, l.category_id, COALESCE(l.published_at,l.created_at) AS recency
    FROM viewer
    JOIN public.listings l ON l.seller_id <> viewer.id
    JOIN public.profiles seller ON seller.id=l.seller_id AND seller.status='active' AND seller.university_role='student'
    JOIN public.categories c ON c.id=l.category_id AND c.active
    WHERE l.status='published' AND l.kind IN ('pre_loved','business','service')
      AND NOT public.internal_is_blocked_between(viewer.id,l.seller_id)
      AND NOT EXISTS (SELECT 1 FROM public.storefronts s WHERE s.seller_id=l.seller_id AND s.is_open IS FALSE)
      AND (
        l.is_food IS NOT TRUE
        OR (public.food_terms_valid(l) AND (
          l.availability_mode='ready'
          OR (l.availability_mode='pre_order' AND l.food_event_closed_at IS NULL
            AND l.preorder_close_at > statement_timestamp())
        ))
      )
      AND CASE
        WHEN l.kind='service' THEN l.accepting_requests IS DISTINCT FROM FALSE AND l.price_sen >= 200
        WHEN l.has_variants THEN EXISTS (
          SELECT 1 FROM public.listing_variants v
          WHERE v.listing_id=l.id AND v.active AND v.quantity > COALESCE(v.reserved_quantity,0)
        )
        ELSE l.quantity > COALESCE(l.reserved_quantity,0)
      END
  ), signals AS (
    SELECT i.category_id, 4 AS weight FROM viewer JOIN public.user_category_interests i ON i.user_id=viewer.id
    UNION ALL
    SELECT DISTINCT e.category_id, 3 FROM viewer JOIN public.favourites f ON f.user_id=viewer.id
      JOIN eligible e ON e.id=f.listing_id
    UNION ALL
    SELECT DISTINCT e.category_id, 2 FROM viewer JOIN public.listing_views v ON v.viewer_id=viewer.id
      JOIN eligible e ON e.id=v.listing_id
      WHERE v.viewed_at >= statement_timestamp() - interval '30 days' AND v.viewed_at <= statement_timestamp()
  ), scores AS (
    SELECT s.category_id, sum(s.weight) AS relevance FROM signals s GROUP BY s.category_id
  )
  SELECT e.id FROM eligible e LEFT JOIN scores s ON s.category_id=e.category_id
  WHERE NOT EXISTS (SELECT 1 FROM unnest(COALESCE(p_exclude,'{}')) AS excluded(id) WHERE excluded.id=e.id)
  ORDER BY COALESCE(s.relevance,0) DESC,e.recency DESC NULLS LAST,e.id ASC
  LIMIT 12;
$$;

REVOKE ALL ON FUNCTION public.save_member_category_interests(text[]), public.get_member_recommendations(uuid[])
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_member_category_interests(text[]), public.get_member_recommendations(uuid[])
TO authenticated;

-- END EMBEDDED MIGRATION BODY

DO $test$
DECLARE
  v_nonce text := left(gen_random_uuid()::text,8);
  v_viewer uuid := gen_random_uuid();
  v_staff uuid := gen_random_uuid();
  v_seller uuid := gen_random_uuid();
  v_blocked uuid := gen_random_uuid();
  v_cat_a text;
  v_cat_b text;
  v_area text;
  v_a uuid := gen_random_uuid();
  v_a2 uuid := gen_random_uuid();
  v_b uuid := gen_random_uuid();
  v_own uuid := gen_random_uuid();
  v_zero uuid := gen_random_uuid();
  v_hidden uuid := gen_random_uuid();
  v_blocked_item uuid := gen_random_uuid();
  v_other_ids uuid[];
  v_ranked uuid[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='member-avatars' AND public IS FALSE
    AND allowed_mime_types = ARRAY['image/webp'])
    OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
      AND policyname='phase_ic_member_avatar_server_only' AND permissive='RESTRICTIVE')
    OR has_function_privilege('anon','public.get_member_recommendations(uuid[])','EXECUTE')
    OR has_function_privilege('anon','public.save_member_category_interests(text[])','EXECUTE') THEN
    RAISE EXCEPTION 'I-C storage or anonymous RPC configuration incorrect';
  END IF;

  SELECT id INTO STRICT v_cat_a FROM public.categories WHERE active AND kind='product' ORDER BY id LIMIT 1;
  SELECT id INTO STRICT v_cat_b FROM public.categories WHERE active AND kind='product' AND id <> v_cat_a ORDER BY id LIMIT 1;
  SELECT id INTO STRICT v_area FROM public.collection_areas WHERE active ORDER BY id LIMIT 1;
  INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data)
  VALUES (v_viewer,'icv-'||v_nonce||'@iluv.ums.edu.my',now(),'{}','{}'),
    (v_staff,'ict-'||v_nonce||'@ums.edu.my',now(),'{}','{}'),
    (v_seller,'ics-'||v_nonce||'@iluv.ums.edu.my',now(),'{}','{}'),
    (v_blocked,'icb-'||v_nonce||'@iluv.ums.edu.my',now(),'{}','{}');
  UPDATE public.profiles SET status='active',university_role=CASE WHEN id=v_staff THEN 'staff' ELSE 'student' END
    WHERE id IN (v_viewer,v_staff,v_seller,v_blocked);

  SELECT COALESCE(array_agg(id),'{}') INTO v_other_ids FROM public.listings;
  INSERT INTO public.listings(id,seller_id,kind,title,description,category_id,condition,price_sen,
    quantity,collection_area_id,image_paths,rules_acknowledged,status,published_at)
  SELECT id,seller,'business','Synthetic I-C listing','Synthetic marketplace recommendation fixture.',
    category,'New/Unused',1000,stock,v_area,ARRAY[seller::text||'/ic-fixture.jpg'],true,status,published
  FROM (VALUES
    (v_a,v_seller,v_cat_a,1,'published',now()-interval '1 day'),
    (v_a2,v_seller,v_cat_a,1,'published',now()-interval '3 days'),
    (v_b,v_seller,v_cat_b,1,'published',now()-interval '2 days'),
    (v_own,v_viewer,v_cat_a,1,'published',now()),
    (v_zero,v_seller,v_cat_a,0,'published',now()),
    (v_hidden,v_seller,v_cat_a,1,'draft',now()),
    (v_blocked_item,v_blocked,v_cat_a,1,'published',now())
  ) AS fixture(id,seller,category,stock,status,published);
  INSERT INTO public.member_blocks(blocker_id,blocked_id) VALUES (v_blocked,v_viewer);
  INSERT INTO public.favourites(user_id,listing_id) VALUES (v_viewer,v_a),(v_viewer,v_a2);
  INSERT INTO public.listing_views(viewer_id,listing_id,view_day,viewed_at)
  VALUES (v_viewer,v_b,current_date-1,now()-interval '1 day'),
    (v_viewer,v_b,current_date-2,now()-interval '2 days'),
    (v_viewer,v_a,current_date-31,now()-interval '31 days');

  PERFORM set_config('request.jwt.claim.sub',v_viewer::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  SET LOCAL ROLE authenticated;
  PERFORM public.save_member_category_interests(ARRAY[v_cat_b,v_cat_b]);
  SELECT ARRAY(SELECT listing_id FROM public.get_member_recommendations(v_other_ids)) INTO v_ranked;
  -- B scores 4+2, A scores 3 once despite two favourites, and A's old view is excluded.
  IF v_ranked IS DISTINCT FROM ARRAY[v_b,v_a,v_a2] THEN RAISE EXCEPTION 'I-C weighted rank or eligibility failed'; END IF;
  IF (SELECT count(*) FROM public.user_category_interests WHERE user_id=v_viewer) <> 1 THEN
    RAISE EXCEPTION 'I-C interest deduplication failed';
  END IF;
  BEGIN
    PERFORM public.save_member_category_interests(ARRAY['unknown-ic-'||v_nonce]);
    RAISE EXCEPTION 'I-C invalid interest unexpectedly saved';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'INVALID_INTEREST_CATEGORY' THEN RAISE; END IF;
  END;
  PERFORM public.save_member_category_interests('{}'::text[]);
  IF ARRAY(SELECT listing_id FROM public.get_member_recommendations(v_other_ids)) IS DISTINCT FROM ARRAY[v_a,v_a2,v_b] THEN
    RAISE EXCEPTION 'I-C clear, view dedupe or recency tie-break failed';
  END IF;

  PERFORM public.save_member_category_interests(ARRAY[v_cat_a]);
  PERFORM set_config('request.jwt.claim.sub',v_staff::text,true);
  IF EXISTS (SELECT 1 FROM public.user_category_interests WHERE user_id=v_viewer) THEN
    RAISE EXCEPTION 'I-C other member interest is visible';
  END IF;
  -- Staff cold start has no signals. Filter the two listings specific to the
  -- student viewer's ownership and reverse block so recency can be compared.
  IF ARRAY(SELECT listing_id FROM public.get_member_recommendations(v_other_ids || ARRAY[v_own,v_blocked_item]))
    IS DISTINCT FROM ARRAY[v_a,v_b,v_a2] THEN
    RAISE EXCEPTION 'I-C cold-start ranking or signal isolation failed';
  END IF;
  PERFORM public.save_member_category_interests(ARRAY[v_cat_a]);
  IF ARRAY(SELECT listing_id FROM public.get_member_recommendations(v_other_ids || ARRAY[v_own,v_blocked_item]))
    IS DISTINCT FROM ARRAY[v_a,v_a2,v_b] THEN
    RAISE EXCEPTION 'I-C staff interests did not affect ranking';
  END IF;
  RESET ROLE;
END;
$test$;

ROLLBACK;
