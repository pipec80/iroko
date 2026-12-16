-- O2.8 F1 (2026-12-16): el identificador público de la cuenta (slug) pasa a ser
-- su UUID. Se asigna al crearla y no se puede cambiar; la UI sólo lo muestra.
-- Mirror: supabase/schemas/private.sql y supabase/schemas/public.sql.

-- 1. Backfill antes de activar la inmutabilidad.
UPDATE public.accounts SET slug = id::text WHERE slug IS DISTINCT FROM id::text;

-- 2. El identificador se fija al insertar y queda inmutable.
CREATE OR REPLACE FUNCTION private.enforce_account_identifier()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.slug := NEW.id::text;
    RETURN NEW;
  END IF;

  IF NEW.slug IS DISTINCT FROM OLD.slug OR NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'slug_immutable';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION private.enforce_account_identifier() OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION private.enforce_account_identifier() FROM PUBLIC;

COMMENT ON FUNCTION private.enforce_account_identifier() IS
  'Asigna slug = id::text al crear la cuenta y rechaza cualquier cambio posterior (slug_immutable).';

CREATE TRIGGER enforce_account_identifier
  BEFORE INSERT OR UPDATE OF slug, id ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION private.enforce_account_identifier();

-- 3. La creación ya no deriva el identificador del nombre.
CREATE OR REPLACE FUNCTION private.handle_new_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account_id uuid;
BEGIN
  RAISE LOG 'handle_new_profile: creating personal account for user_id=%', NEW.id;

  INSERT INTO public.accounts (id, type, name, slug, created_by)
  VALUES (
    NEW.id,
    'personal',
    COALESCE(NEW.display_name, 'Personal'),
    NEW.id::text,
    NEW.id
  )
  RETURNING id INTO v_account_id;

  INSERT INTO public.accounts_memberships (account_id, user_id, role)
  VALUES (v_account_id, NEW.id, 'owner');

  RETURN NEW;
END;
$$;

ALTER FUNCTION private.handle_new_profile() OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.create_team(p_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         uuid := (SELECT auth.uid());
  v_team_count  integer;
  v_account_id  uuid := gen_random_uuid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  IF btrim(p_name) = '' OR char_length(p_name) > 100 THEN
    RAISE EXCEPTION 'invalid_name';
  END IF;

  -- Serialize admission on the caller's Personal account.
  PERFORM 1 FROM public.accounts WHERE id = v_uid FOR UPDATE;

  SELECT count(*) INTO v_team_count
  FROM public.accounts_memberships m
  JOIN public.accounts a ON a.id = m.account_id
  WHERE m.user_id = v_uid AND m.role = 'owner' AND a.type = 'team' AND a.deleted_at IS NULL;

  IF v_team_count >= NULLIF(private.organization_limit(v_uid), -1) THEN
    RAISE EXCEPTION 'team_limit_reached';
  END IF;

  INSERT INTO public.accounts (id, type, name, slug, created_by)
  VALUES (v_account_id, 'team', p_name, v_account_id::text, v_uid);

  INSERT INTO public.accounts_memberships (account_id, user_id, role)
  VALUES (v_account_id, v_uid, 'owner');

  UPDATE public.profiles SET active_account_id = v_account_id WHERE id = v_uid;

  RETURN v_account_id;
END;
$$;

ALTER FUNCTION public.create_team(text) OWNER TO postgres;
GRANT EXECUTE ON FUNCTION public.create_team(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.create_team(text) FROM PUBLIC, anon;

-- 4. Los generadores por nombre quedan sin consumidores.
DROP FUNCTION private.generate_unique_slug(text, uuid);
DROP FUNCTION private.slugify(text);

-- 5. update_account_info deja de recibir slug.
DROP FUNCTION public.update_account_info(uuid, text, text, text, text);

CREATE FUNCTION public.update_account_info(
  p_account_id uuid,
  p_name text,
  p_website text DEFAULT NULL,
  p_country text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.assert_account_admin(p_account_id);

  IF btrim(p_name) = '' OR char_length(p_name) > 100 THEN
    RAISE EXCEPTION 'invalid_name';
  END IF;

  UPDATE public.accounts
  SET name = p_name,
      website = NULLIF(btrim(p_website), ''),
      country = NULLIF(btrim(p_country), ''),
      updated_at = now()
  WHERE id = p_account_id;
END;
$$;

ALTER FUNCTION public.update_account_info(uuid, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_account_info(uuid, text, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_account_info(uuid, text, text, text) TO authenticated;

COMMENT ON FUNCTION public.update_account_info(uuid, text, text, text) IS
  'Actualiza name/website/country de la cuenta. Owner/admin únicamente vía private.assert_account_admin. Website/country vacíos se guardan como NULL. El identificador (slug) es inmutable.';

COMMENT ON COLUMN public.accounts.slug IS
  'Identificador público de la cuenta: su UUID en texto, asignado al crearla e inmutable (private.enforce_account_identifier).';
