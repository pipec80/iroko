-- Keep the established entry-point ACLs while sharing the deletion contract.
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

COMMENT ON FUNCTION public.delete_my_account() IS 'Self-service deletion with last-owner protection, soft-deletion and revocation of persisted sessions.';

CREATE OR REPLACE FUNCTION public.request_account_deletion()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.delete_my_account();
$$;

COMMENT ON FUNCTION public.request_account_deletion() IS
  'Compatibility entry point for delete_my_account(); applies the same ownership and session checks.';
