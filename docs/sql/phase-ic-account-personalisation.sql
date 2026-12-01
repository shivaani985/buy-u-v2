BEGIN;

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

COMMIT;
