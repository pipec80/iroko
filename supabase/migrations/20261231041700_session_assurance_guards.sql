-- Ref IRO-29. Mirrors: supabase/schemas/{api-keys,gdpr,private,public}.sql.
-- CREATE OR REPLACE keeps the existing owners, grants and comments.

CREATE OR REPLACE FUNCTION private.assert_session_mfa() RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  IF NOT private.session_meets_mfa() THEN
    RAISE EXCEPTION 'mfa_required' USING ERRCODE = '42501';
  END IF;
END;
$$;

COMMENT ON FUNCTION private.assert_session_mfa() IS 'Segundo control dentro de las RPC irreversibles o que sacan datos. Lanza mfa_required aunque PostgREST pierda pgrst.db_pre_request.';

REVOKE ALL ON FUNCTION private.assert_session_mfa() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.export_my_data()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM private.assert_session_mfa();

  SELECT jsonb_build_object(
    'exported_at', now(),
    'profile', (
      SELECT to_jsonb(p) - 'metadata'
      FROM public.profiles p
      WHERE p.id = v_uid
    ),
    'auth', jsonb_build_object(
      'email', u.email,
      'created_at', u.created_at,
      'last_sign_in_at', u.last_sign_in_at
    ),
    'memberships', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'account_id', a.id,
        'account_name', a.name,
        'account_type', a.type,
        'role', m.role,
        'joined_at', m.created_at
      ) ORDER BY m.created_at)
      FROM public.accounts_memberships m
      JOIN public.accounts a ON a.id = m.account_id
      WHERE m.user_id = v_uid AND a.deleted_at IS NULL
    ), '[]'::jsonb),
    'personal_account_billing', COALESCE((
      SELECT jsonb_build_object(
        'subscriptions', COALESCE(jsonb_agg(to_jsonb(s)) FILTER (WHERE s.id IS NOT NULL), '[]'::jsonb),
        'invoices', COALESCE((
          SELECT jsonb_agg(to_jsonb(i) ORDER BY i.created_at)
          FROM billing.invoices i
          WHERE i.customer_id = c.id
        ), '[]'::jsonb)
      )
      FROM public.accounts a
      JOIN billing.customers c ON c.account_id = a.id
      LEFT JOIN billing.subscriptions s ON s.customer_id = c.id
      WHERE a.id = v_uid AND a.type = 'personal'
      GROUP BY c.id
    ), jsonb_build_object('subscriptions', '[]'::jsonb, 'invoices', '[]'::jsonb)),
    'sessions', COALESCE((SELECT jsonb_agg(row_to_json(s)) FROM public.list_my_sessions() s), '[]'::jsonb),
    'mfa_factors_count', (
      SELECT count(*)::int FROM auth.mfa_factors WHERE user_id = v_uid AND status = 'verified'
    ),
    'unused_recovery_codes_count', public.count_unused_recovery_codes(),
    'notifications', COALESCE((
      SELECT jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC)
      FROM public.notifications n
      WHERE n.user_id = v_uid
    ), '[]'::jsonb),
    'resources_created_summary', jsonb_build_object(
      'api_keys', (SELECT count(*) FROM public.api_keys WHERE created_by = v_uid)
    ),
    'audit_trail', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'action', l.action, 'resource_type', l.resource_type, 'created_at', l.created_at
      ) ORDER BY l.created_at DESC)
      FROM (
        SELECT * FROM audit.logs WHERE actor_id = v_uid ORDER BY created_at DESC LIMIT 1000
      ) l
    ), '[]'::jsonb)
  ) INTO v_result
  FROM auth.users u
  WHERE u.id = v_uid;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_my_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_blocking_accounts text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM private.assert_session_mfa();

  SELECT string_agg(a.name || ' (' || a.slug || ')', ', ' ORDER BY a.name)
  INTO v_blocking_accounts
  FROM public.accounts_memberships m
  JOIN public.accounts a ON a.id = m.account_id AND a.type = 'team'
  WHERE m.user_id = v_uid AND m.role = 'owner'
    AND NOT EXISTS (
      SELECT 1 FROM public.accounts_memberships m2
      WHERE m2.account_id = m.account_id AND m2.role = 'owner' AND m2.user_id <> v_uid
    );

  IF v_blocking_accounts IS NOT NULL THEN
    RAISE EXCEPTION 'sole_owner_must_transfer'
      USING ERRCODE = 'P0001', DETAIL = v_blocking_accounts;
  END IF;

  UPDATE public.profiles
  SET
    deleted_at        = now(),
    pending_deletion  = true,
    updated_at        = now()
  WHERE id = v_uid;

  UPDATE public.accounts
  SET deleted_at = now(), updated_at = now()
  WHERE created_by = v_uid AND type = 'personal' AND deleted_at IS NULL;

  DELETE FROM auth.sessions WHERE user_id = v_uid;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_api_key(
  p_account_id uuid,
  p_name       text,
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS TABLE (id uuid, key text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key text;
BEGIN
  PERFORM private.assert_session_mfa();
  -- Serialize quota reads and admission; recheck authorization after waiting.
  PERFORM pg_advisory_xact_lock(hashtextextended('api-key-account:' || p_account_id::text, 0));
  PERFORM private.assert_account_admin(p_account_id);

  IF p_name IS NULL OR char_length(btrim(p_name)) < 1 OR char_length(btrim(p_name)) > 100 THEN
    RAISE EXCEPTION 'invalid_name';
  END IF;
  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    RAISE EXCEPTION 'invalid_expiry';
  END IF;
  IF NOT private.within_plan_limit(p_account_id, 'api_keys_max',
      (SELECT count(*) FROM public.api_keys k
       WHERE k.account_id = p_account_id AND k.revoked_at IS NULL)) THEN
    RAISE EXCEPTION 'key_limit_reached';
  END IF;

  -- base64url sin padding: '+'→'-', '/'→'_', '=' eliminado por translate.
  v_key := 'irk_' || translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');

  RETURN QUERY
  INSERT INTO public.api_keys (account_id, name, key_prefix, key_hash, created_by, expires_at)
  VALUES (
    p_account_id,
    btrim(p_name),
    left(v_key, 12),
    encode(extensions.digest(v_key, 'sha256'), 'hex'),
    (SELECT auth.uid()),
    p_expires_at
  )
  RETURNING api_keys.id, v_key;
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_ownership(p_account_id uuid, p_new_owner uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid := (SELECT auth.uid());
  v_account_type public.account_type;
  v_target_role  public.membership_role;
BEGIN
  PERFORM private.assert_session_mfa();
  -- Account is always locked before membership authorization or mutation.
  PERFORM 1 FROM public.accounts WHERE id=p_account_id FOR UPDATE;
  SELECT type INTO v_account_type
  FROM public.accounts
  WHERE id = p_account_id AND deleted_at IS NULL;

  IF v_account_type IS NULL THEN
    RAISE EXCEPTION 'account_not_found';
  END IF;

  IF v_account_type <> 'team' THEN
    RAISE EXCEPTION 'not_a_team';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.accounts_memberships
    WHERE account_id = p_account_id AND user_id = v_uid AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Only the current owner can transfer ownership';
  END IF;

  IF p_new_owner = v_uid THEN
    RAISE EXCEPTION 'already_owner';
  END IF;

  SELECT role INTO v_target_role
  FROM public.accounts_memberships
  WHERE account_id = p_account_id AND user_id = p_new_owner;

  IF v_target_role IS NULL THEN
    RAISE EXCEPTION 'target_not_a_member';
  END IF;

  UPDATE public.accounts_memberships
  SET role = 'owner'
  WHERE account_id = p_account_id AND user_id = p_new_owner;

  UPDATE public.accounts_memberships
  SET role = 'admin'
  WHERE account_id = p_account_id AND user_id = v_uid;
END;
$$;
