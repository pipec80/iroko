-- O2.8 F14: per-session device name and approximate city.
-- auth.sessions cannot carry app columns, so the details live in a private
-- table keyed by the session and removed with it (ON DELETE CASCADE).

CREATE TABLE IF NOT EXISTS private.session_details (
  session_id uuid PRIMARY KEY REFERENCES auth.sessions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  device_name text CHECK (device_name IS NULL OR char_length(device_name) BETWEEN 1 AND 60),
  city text CHECK (city IS NULL OR char_length(city) BETWEEN 1 AND 100),
  country text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS session_details_user_id_idx ON private.session_details (user_id);

ALTER TABLE private.session_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.session_details FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE private.session_details IS
  'Device name chosen by the user and approximate city (from the hosting provider IP geolocation) per auth session. Only reachable through SECURITY DEFINER RPCs scoped to auth.uid().';

-- The return type changes, so the function must be dropped first.
DROP FUNCTION IF EXISTS public.list_my_sessions();

CREATE FUNCTION public.list_my_sessions()
RETURNS TABLE (
  id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  not_after timestamptz,
  user_agent text,
  ip text,
  aal text,
  last_active_at timestamptz,
  device_name text,
  city text,
  country text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    s.id,
    s.created_at,
    s.updated_at,
    s.not_after,
    s.user_agent,
    s.ip::text,
    s.aal::text,
    -- refreshed_at is stored as UTC without a time zone.
    GREATEST(s.updated_at, s.refreshed_at AT TIME ZONE 'UTC', s.created_at),
    d.device_name,
    d.city,
    d.country
  FROM auth.sessions s
  LEFT JOIN private.session_details d ON d.session_id = s.id
  WHERE s.user_id = v_uid
  ORDER BY 8 DESC NULLS LAST;
END;
$$;

COMMENT ON FUNCTION public.list_my_sessions() IS
  'Returns the caller''s active sessions from auth.sessions with their device name and approximate city. SECURITY DEFINER because auth and private are not granted to authenticated; filtered by auth.uid().';

REVOKE ALL ON FUNCTION public.list_my_sessions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_my_sessions() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rename_my_session(p_session_id uuid, p_name text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_name text := nullif(btrim(p_name), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_name IS NOT NULL AND char_length(v_name) > 60 THEN
    RAISE EXCEPTION 'session_name_too_long' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = p_session_id AND s.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'session_not_found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO private.session_details (session_id, user_id, device_name)
  VALUES (p_session_id, v_uid, v_name)
  ON CONFLICT (session_id) DO UPDATE
    SET device_name = excluded.device_name, updated_at = now();
END;
$$;

COMMENT ON FUNCTION public.rename_my_session(uuid, text) IS
  'Sets or clears (empty name) the device name of one of the caller''s sessions.';

REVOKE ALL ON FUNCTION public.rename_my_session(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rename_my_session(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_my_session_location(p_city text, p_country text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_session_text text := (SELECT auth.jwt() ->> 'session_id');
  v_session uuid;
  v_city text := left(nullif(btrim(p_city), ''), 100);
  v_country text := upper(nullif(btrim(p_country), ''));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_session_text IS NULL OR v_session_text !~ '^[0-9a-fA-F-]{36}$' THEN
    RETURN;
  END IF;
  v_session := v_session_text::uuid;
  IF v_country IS NOT NULL AND v_country !~ '^[A-Z]{2}$' THEN
    v_country := NULL;
  END IF;
  IF v_city IS NULL AND v_country IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = v_session AND s.user_id = v_uid
  ) THEN
    RETURN;
  END IF;

  INSERT INTO private.session_details (session_id, user_id, city, country)
  VALUES (v_session, v_uid, v_city, v_country)
  ON CONFLICT (session_id) DO UPDATE
    SET city = COALESCE(excluded.city, private.session_details.city),
        country = COALESCE(excluded.country, private.session_details.country),
        updated_at = now()
    WHERE (private.session_details.city, private.session_details.country)
      IS DISTINCT FROM (
        COALESCE(excluded.city, private.session_details.city),
        COALESCE(excluded.country, private.session_details.country)
      );
END;
$$;

COMMENT ON FUNCTION public.record_my_session_location(text, text) IS
  'Stores the approximate city/country of the caller''s current session (session_id claim). Ignores unknown sessions and writes only when the location changed.';

REVOKE ALL ON FUNCTION public.record_my_session_location(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_my_session_location(text, text) TO authenticated, service_role;
