CREATE OR REPLACE FUNCTION public.email_auth_recipient_state(p_email text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT CASE WHEN email_confirmed_at IS NULL THEN 'pending' ELSE 'confirmed' END
    FROM auth.users
    WHERE lower(email) = lower(p_email)
      AND aud = 'authenticated'
      AND NOT is_sso_user
      AND deleted_at IS NULL
  ), 'missing');
$$;

REVOKE ALL ON FUNCTION public.email_auth_recipient_state(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_auth_recipient_state(text) TO service_role;
