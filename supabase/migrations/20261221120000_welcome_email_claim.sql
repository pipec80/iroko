-- O2T-19: one welcome email per effective account creation, whatever the
-- provider (native email, Google OAuth, SAML), never on recurring logins.
-- The marker lives in the database so retries, double callbacks and parallel
-- requests cannot send twice: only the caller whose UPDATE flips NULL -> now()
-- receives true and schedules the email.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS welcome_email_sent_at timestamptz;

COMMENT ON COLUMN public.profiles.welcome_email_sent_at IS
  'When the welcome email was claimed for this account (O2T-19). Set once by public.claim_welcome_email(); not updatable by authenticated (column grants).';

-- Accounts that existed before this marker were already created; never greet
-- them retroactively on their next OAuth login.
UPDATE public.profiles
SET welcome_email_sent_at = COALESCE(created_at, now())
WHERE welcome_email_sent_at IS NULL;

CREATE OR REPLACE FUNCTION public.claim_welcome_email()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.profiles
  SET welcome_email_sent_at = now()
  WHERE id = v_uid
    AND deleted_at IS NULL
    AND welcome_email_sent_at IS NULL;

  RETURN FOUND;
END;
$$;

ALTER FUNCTION public.claim_welcome_email() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_welcome_email() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.claim_welcome_email() TO authenticated;

COMMENT ON FUNCTION public.claim_welcome_email() IS
  'O2T-19: atomically claims the welcome email for the calling user. Returns true exactly once per account; false on recurring logins, retries or without a session. SECURITY DEFINER.';
