-- IRO-35: Supabase Auth builds its emails from the user metadata, so the language saved in the
-- profile is copied there. It only picks the text of an email; it never grants anything.

CREATE OR REPLACE FUNCTION private.handle_new_user() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_locale text := NEW.raw_user_meta_data ->> 'app_locale';
BEGIN
  RAISE LOG 'handle_new_user: creating profile for user_id=%', NEW.id;

  INSERT INTO public.profiles (id, given_name, family_name, avatar_url, locale)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data ->> 'given_name',
    NEW.raw_user_meta_data ->> 'family_name',
    NEW.raw_user_meta_data ->> 'avatar_url',
    -- The caller writes this value: an invalid one must not block the sign-up.
    CASE WHEN v_locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$' THEN v_locale ELSE 'es' END
  );

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.sync_profile_locale_to_auth() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE auth.users
  SET raw_user_meta_data =
    COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('app_locale', NEW.locale)
  WHERE id = NEW.id
    AND raw_user_meta_data ->> 'app_locale' IS DISTINCT FROM NEW.locale;
  RETURN NULL;
END;
$$;

ALTER FUNCTION private.sync_profile_locale_to_auth() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.sync_profile_locale_to_auth() FROM PUBLIC;

COMMENT ON FUNCTION private.sync_profile_locale_to_auth() IS
  'Copies profiles.locale to raw_user_meta_data.app_locale, where the Auth email templates read it. Display only: the user can edit that metadata.';

CREATE TRIGGER trg_profiles_sync_locale_to_auth
  AFTER INSERT OR UPDATE OF locale ON public.profiles
  FOR EACH ROW WHEN (NEW.locale IS NOT NULL)
  EXECUTE FUNCTION private.sync_profile_locale_to_auth();

CREATE OR REPLACE FUNCTION public.email_recipient_locale(p_email text) RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.locale
  FROM auth.users u
  JOIN public.profiles p ON p.id = u.id
  WHERE lower(u.email) = lower(p_email) AND u.deleted_at IS NULL AND p.deleted_at IS NULL
  LIMIT 1;
$$;

ALTER FUNCTION public.email_recipient_locale(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.email_recipient_locale(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_recipient_locale(text) TO service_role;

COMMENT ON FUNCTION public.email_recipient_locale(text) IS
  'Language of an existing account, or NULL. Server only: its answer reveals whether the address is registered.';

UPDATE auth.users u
SET raw_user_meta_data =
  COALESCE(u.raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('app_locale', p.locale)
FROM public.profiles p
WHERE p.id = u.id AND p.locale IS NOT NULL
  AND u.raw_user_meta_data ->> 'app_locale' IS DISTINCT FROM p.locale;
