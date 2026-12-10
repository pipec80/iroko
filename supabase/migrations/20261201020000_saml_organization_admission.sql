CREATE TABLE private.saml_organization_providers (
  provider_id uuid PRIMARY KEY,
  account_id uuid NOT NULL UNIQUE REFERENCES public.accounts(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false
);

ALTER TABLE private.saml_organization_providers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.saml_organization_providers FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.is_saml_user(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = p_user_id AND is_sso_user AND deleted_at IS NULL
  );
$$;

CREATE FUNCTION private.saml_team_for_user(p_user_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN count(DISTINCT p.account_id) = 1 THEN (array_agg(DISTINCT p.account_id))[1] END
  FROM auth.users u
  JOIN auth.identities i ON i.user_id = u.id
  JOIN private.saml_organization_providers p ON i.provider = 'sso:' || p.provider_id::text
  JOIN public.accounts a ON a.id = p.account_id AND a.type = 'team' AND a.deleted_at IS NULL
  WHERE u.id = p_user_id AND u.is_sso_user AND u.deleted_at IS NULL
    AND u.email_confirmed_at IS NOT NULL AND p.enabled;
$$;

CREATE FUNCTION private.guard_saml_team_creation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.type = 'team' AND private.is_saml_user(NEW.created_by) THEN
    RAISE EXCEPTION 'saml_team_creation_disabled' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION private.guard_saml_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT private.is_saml_user(NEW.user_id) OR NEW.account_id = NEW.user_id THEN
    RETURN NEW;
  END IF;

  IF NEW.account_id IS DISTINCT FROM private.saml_team_for_user(NEW.user_id) THEN
    RAISE EXCEPTION 'saml_tenant_mismatch' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.invitations i
    JOIN auth.users u ON u.id = NEW.user_id
    WHERE i.account_id = NEW.account_id AND i.role = NEW.role
      AND i.status = 'pending' AND i.expires_at > clock_timestamp()
      AND lower(btrim(i.email)) = lower(btrim(u.email))
  ) THEN
    RAISE EXCEPTION 'saml_admission_required' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.is_saml_user(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.saml_team_for_user(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_saml_team_creation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_saml_membership() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER guard_saml_team_creation
BEFORE INSERT ON public.accounts
FOR EACH ROW EXECUTE FUNCTION private.guard_saml_team_creation();

CREATE TRIGGER guard_saml_membership
BEFORE INSERT OR UPDATE OF account_id, user_id ON public.accounts_memberships
FOR EACH ROW EXECUTE FUNCTION private.guard_saml_membership();

CREATE FUNCTION public.saml_provider_for_organization(p_slug text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.provider_id
  FROM private.saml_organization_providers p
  JOIN public.accounts a ON a.id = p.account_id
  WHERE a.slug = p_slug AND a.type = 'team' AND a.deleted_at IS NULL AND p.enabled;
$$;

CREATE FUNCTION public.saml_admission_status(p_invitation_token text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_team uuid := private.saml_team_for_user(v_uid);
BEGIN
  IF v_team IS NULL THEN RETURN 'denied'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.accounts_memberships WHERE account_id = v_team AND user_id = v_uid
  ) THEN RETURN 'member'; END IF;

  IF p_invitation_token ~ '^[0-9a-f]{64}$' AND EXISTS (
    SELECT 1 FROM public.invitations i
    JOIN auth.users u ON u.id = v_uid
    WHERE i.account_id = v_team AND i.status = 'pending'
      AND i.expires_at > clock_timestamp()
      AND i.token_hash = encode(extensions.digest(p_invitation_token, 'sha256'), 'hex')
      AND lower(btrim(i.email)) = lower(btrim(u.email))
  ) THEN RETURN 'invited'; END IF;

  RETURN 'denied';
END;
$$;

REVOKE ALL ON FUNCTION public.saml_provider_for_organization(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.saml_provider_for_organization(text) TO service_role;
REVOKE ALL ON FUNCTION public.saml_admission_status(text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.saml_admission_status(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.ensure_initial_organization() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_state text;
  v_active uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_uid AND email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'email_not_confirmed';
  END IF;

  -- Match create_team's lock order. Invitation acceptance also serializes on the profile.
  PERFORM 1 FROM public.accounts WHERE id = v_uid AND type = 'personal' AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'personal_account_missing'; END IF;

  SELECT organization_entry_state, active_account_id INTO STRICT v_state, v_active
  FROM public.profiles WHERE id = v_uid AND deleted_at IS NULL FOR UPDATE;
  IF private.is_saml_user(v_uid) THEN
    v_active := private.saml_team_for_user(v_uid);
    IF NOT EXISTS (
      SELECT 1 FROM public.accounts_memberships WHERE account_id = v_active AND user_id = v_uid
    ) THEN RAISE EXCEPTION 'saml_admission_required' USING ERRCODE = '42501'; END IF;
    UPDATE public.profiles SET active_account_id = v_active, organization_entry_state = 'ready'
    WHERE id = v_uid;
    RETURN v_active;
  END IF;
  IF v_state <> 'pending' THEN RETURN v_active; END IF;

  SELECT a.id INTO v_active
  FROM public.accounts_memberships m JOIN public.accounts a ON a.id = m.account_id
  WHERE m.user_id = v_uid AND a.type = 'team' AND a.deleted_at IS NULL
  ORDER BY (a.id = v_active) DESC NULLS LAST, m.created_at DESC, a.id DESC LIMIT 1;

  IF v_active IS NULL THEN v_active := public.create_team('Mi organización'); END IF;
  UPDATE public.profiles SET active_account_id = v_active, organization_entry_state = 'ready'
  WHERE id = v_uid;
  RETURN v_active;
END;
$$;
