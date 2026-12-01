CREATE OR REPLACE FUNCTION public.phone_auth_recipient(p_phone text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT recipient.id
  FROM auth.users AS recipient
  WHERE p_phone ~ '^\+[1-9][0-9]{7,14}$'
    AND phone = substring(p_phone FROM 2)
    AND phone_confirmed_at IS NOT NULL
    AND email_confirmed_at IS NOT NULL
    AND email IS NOT NULL
    AND aud = 'authenticated'
    AND NOT is_sso_user
    AND NOT is_anonymous
    AND deleted_at IS NULL
    AND (banned_until IS NULL OR banned_until <= now())
    -- Using the same number for both steps would collapse them into one factor.
    AND NOT EXISTS (
      SELECT 1 FROM auth.mfa_factors AS factor
      WHERE factor.user_id = recipient.id
        AND factor.factor_type = 'phone'
        AND factor.status = 'verified'
        AND ltrim(factor.phone, '+') = recipient.phone
    );
$$;

REVOKE ALL ON FUNCTION public.phone_auth_recipient(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phone_auth_recipient(text) TO service_role;
