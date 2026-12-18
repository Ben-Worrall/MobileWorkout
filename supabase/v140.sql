-- Gym Note v1.4.0: body weight log + profile pictures. Run after schema.sql and friends.sql. Contains no credentials.

-- ── Body weight (kg, one row per local date; id = 'bw-YYYY-MM-DD') ──
-- Ids are per date ('bw-YYYY-MM-DD'), so the key is (user_id, id): two users may weigh in on the same day.
CREATE TABLE IF NOT EXISTS public.body_weights (
  id TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  weight DOUBLE PRECISION NOT NULL,
  created_at BIGINT,
  PRIMARY KEY (user_id, id)
);
ALTER TABLE public.body_weights ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS body_weights_policy ON public.body_weights;
CREATE POLICY body_weights_policy ON public.body_weights FOR ALL TO authenticated
  USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()));
REVOKE ALL ON public.body_weights FROM anon;

-- ── Profile pictures ──
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url text;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', true, 1048576, ARRAY['image/jpeg', 'image/png'])
ON CONFLICT (id) DO UPDATE SET public = true, file_size_limit = 1048576, allowed_mime_types = ARRAY['image/jpeg', 'image/png'];

-- Each user may only write inside their own folder: avatars/<user id>/...
DROP POLICY IF EXISTS avatars_select_own ON storage.objects;
DROP POLICY IF EXISTS avatars_insert_own ON storage.objects;
DROP POLICY IF EXISTS avatars_update_own ON storage.objects;
DROP POLICY IF EXISTS avatars_delete_own ON storage.objects;
CREATE POLICY avatars_select_own ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);
CREATE POLICY avatars_insert_own ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);
CREATE POLICY avatars_update_own ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text)
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);
CREATE POLICY avatars_delete_own ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);

-- my_friends gains avatar_url (return type change needs a drop).
DROP FUNCTION IF EXISTS public.my_friends();
CREATE FUNCTION public.my_friends()
RETURNS TABLE (friendship_id uuid, friend_id uuid, username text, status text, direction text, avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT f.id,
         CASE WHEN f.requester = auth.uid() THEN f.addressee ELSE f.requester END,
         p.username,
         f.status,
         CASE WHEN f.status = 'accepted' THEN 'friend'
              WHEN f.requester = auth.uid() THEN 'outgoing' ELSE 'incoming' END,
         p.avatar_url
  FROM friendships f
  JOIN profiles p ON p.user_id = CASE WHEN f.requester = auth.uid() THEN f.addressee ELSE f.requester END
  WHERE f.requester = auth.uid() OR f.addressee = auth.uid()
  ORDER BY p.username;
$$;
REVOKE ALL ON FUNCTION public.my_friends() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_friends() TO authenticated;

-- friend_overview gains avatar_url (same signature, jsonb result).
CREATE OR REPLACE FUNCTION public.friend_overview(p_friend uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); prof record; nowms numeric := extract(epoch from now()) * 1000;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF NOT are_friends(uid, p_friend) THEN RETURN jsonb_build_object('error', 'not_friends'); END IF;
  SELECT * INTO prof FROM profiles WHERE user_id = p_friend;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF NOT prof.share_progress THEN
    RETURN jsonb_build_object('error', 'not_shared', 'username', prof.username, 'avatar_url', prof.avatar_url);
  END IF;
  RETURN jsonb_build_object(
    'username', prof.username,
    'avatar_url', prof.avatar_url,
    'workouts_30', (SELECT count(*) FROM workout_sessions WHERE user_id = p_friend AND finished_at IS NOT NULL AND started_at >= nowms - 30 * 86400000::bigint),
    'workouts_90', (SELECT count(*) FROM workout_sessions WHERE user_id = p_friend AND finished_at IS NOT NULL AND started_at >= nowms - 90 * 86400000::bigint),
    'last_workout', (SELECT max(started_at) FROM workout_sessions WHERE user_id = p_friend AND finished_at IS NOT NULL),
    'top_lifts', COALESCE((
      SELECT jsonb_agg(t) FROM (
        SELECT ls.exercise_name, max(ls.weight) AS max_weight
        FROM logged_sets ls JOIN workout_sessions ws ON ws.id = ls.session_id
        WHERE ls.user_id = p_friend AND ws.finished_at IS NOT NULL AND ls.weight > 0
        GROUP BY ls.exercise_name ORDER BY max(ls.weight) DESC LIMIT 8) t), '[]'::jsonb),
    'recent_sessions', COALESCE((
      SELECT jsonb_agg(t) FROM (
        SELECT ws.name, ws.started_at, ws.finished_at,
               count(ls.id) FILTER (WHERE ls.side IS DISTINCT FROM 'R') AS sets,
               COALESCE(sum(ls.weight * ls.reps), 0) AS volume
        FROM workout_sessions ws LEFT JOIN logged_sets ls ON ls.session_id = ws.id
        WHERE ws.user_id = p_friend AND ws.finished_at IS NOT NULL
        GROUP BY ws.id ORDER BY ws.started_at DESC LIMIT 8) t), '[]'::jsonb)
  );
END $$;

NOTIFY pgrst, 'reload schema';
