-- DB-01: updated_at is assigned by the existing BEFORE UPDATE trigger.
CREATE OR REPLACE FUNCTION public.update_my_profile(
  p_given_name   text DEFAULT NULL,
  p_family_name  text DEFAULT NULL,
  p_locale       text DEFAULT NULL,
  p_timezone     text DEFAULT NULL,
  p_phone_number text DEFAULT NULL,
  p_avatar_url   text DEFAULT NULL,
  p_birth_date   text DEFAULT NULL,
  p_bio          text DEFAULT NULL,
  p_website_url  text DEFAULT NULL,
  p_company      text DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := (SELECT auth.uid());
  v_row  public.profiles;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles
  SET
    given_name   = COALESCE(p_given_name,   given_name),
    family_name  = COALESCE(p_family_name,  family_name),
    locale       = COALESCE(p_locale,       locale),
    timezone     = COALESCE(p_timezone,     timezone),
    phone_number = COALESCE(p_phone_number, phone_number),
    avatar_url   = COALESCE(p_avatar_url,   avatar_url),
    -- Clearable fields: NULL = keep, '' = set NULL, 'value' = update
    birth_date   = CASE WHEN p_birth_date  IS NULL THEN birth_date  ELSE NULLIF(p_birth_date,  '')::date END,
    bio          = CASE WHEN p_bio         IS NULL THEN bio          ELSE NULLIF(p_bio,         '')       END,
    website_url  = CASE WHEN p_website_url IS NULL THEN website_url  ELSE NULLIF(p_website_url, '')       END,
    company      = CASE WHEN p_company     IS NULL THEN company      ELSE NULLIF(p_company,     '')       END
  WHERE id = v_uid AND deleted_at IS NULL
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_row;
END;
$$;

REVOKE UPDATE ON public.profiles FROM authenticated;

-- Table-level REVOKE does not remove the earlier column grants.
REVOKE UPDATE (
  id, given_name, family_name, display_name, avatar_url, locale, timezone,
  phone_number, created_at, updated_at, metadata, deleted_at, active_account_id,
  onboarding_completed, pending_deletion, analytics_consent, birth_date, bio,
  website_url, company, organization_entry_state
) ON public.profiles FROM authenticated;

GRANT UPDATE (
  given_name, family_name, avatar_url, locale, timezone, phone_number,
  birth_date, bio, website_url, company, analytics_consent
) ON public.profiles TO authenticated;
