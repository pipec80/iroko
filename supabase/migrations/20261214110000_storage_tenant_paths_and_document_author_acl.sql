-- Deny malformed tenant paths without evaluating an invalid UUID cast.
-- Document authors must retain write access through a current editor role.
CREATE OR REPLACE FUNCTION private.storage_path_tenant_id(path_segment text)
RETURNS uuid
LANGUAGE sql
IMMUTABLE STRICT
SET search_path = ''
AS $$
  SELECT CASE
    WHEN pg_catalog.pg_input_is_valid(path_segment, 'uuid') THEN path_segment::uuid
  END;
$$;

REVOKE EXECUTE ON FUNCTION private.storage_path_tenant_id(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.storage_path_tenant_id(text) TO anon, authenticated;

ALTER POLICY "documents_insert_editor" ON storage.objects
  WITH CHECK (
    bucket_id = 'documents'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    )) IN ('owner', 'admin', 'member')
  );

ALTER POLICY "documents_select_member" ON storage.objects
  USING (
    bucket_id = 'documents'
    AND (SELECT private.user_is_member(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    ))
  );

ALTER POLICY "documents_delete_own_or_admin" ON storage.objects
  USING (
    bucket_id = 'documents'
    AND CASE (SELECT private.get_user_role(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    ))
      WHEN 'owner' THEN true
      WHEN 'admin' THEN true
      WHEN 'member' THEN (storage.foldername(name))[2] = (SELECT auth.uid())::text
      ELSE false
    END
  );

ALTER POLICY "documents_update_own_or_admin" ON storage.objects
  USING (
    bucket_id = 'documents'
    AND CASE (SELECT private.get_user_role(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    ))
      WHEN 'owner' THEN true
      WHEN 'admin' THEN true
      WHEN 'member' THEN (storage.foldername(name))[2] = (SELECT auth.uid())::text
      ELSE false
    END
  )
  WITH CHECK (
    bucket_id = 'documents'
    AND CASE (SELECT private.get_user_role(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    ))
      WHEN 'owner' THEN true
      WHEN 'admin' THEN true
      WHEN 'member' THEN (storage.foldername(name))[2] = (SELECT auth.uid())::text
      ELSE false
    END
  );

ALTER POLICY "org_assets_insert_admin" ON storage.objects
  WITH CHECK (
    bucket_id = 'org-assets'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    )) IN ('owner', 'admin')
  );

ALTER POLICY "org_assets_select_member" ON storage.objects
  USING (
    bucket_id = 'org-assets'
    AND (SELECT private.user_is_member(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    ))
  );

ALTER POLICY "org_assets_delete_admin" ON storage.objects
  USING (
    bucket_id = 'org-assets'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    )) IN ('owner', 'admin')
  );

ALTER POLICY "org_assets_update_admin" ON storage.objects
  USING (
    bucket_id = 'org-assets'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    )) IN ('owner', 'admin')
  )
  WITH CHECK (
    bucket_id = 'org-assets'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    )) IN ('owner', 'admin')
  );

ALTER POLICY "Accounts can insert their own robot configs" ON storage.objects
  WITH CHECK (
    bucket_id = 'robot_configs'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id(pg_catalog.split_part(name, '/', 1)),
      (SELECT auth.uid())
    )) IN ('owner', 'admin', 'member')
  );

ALTER POLICY "Accounts can read their own robot configs" ON storage.objects
  USING (
    bucket_id = 'robot_configs'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id(pg_catalog.split_part(name, '/', 1)),
      (SELECT auth.uid())
    )) IS NOT NULL
  );

ALTER POLICY "Accounts can delete their own robot configs" ON storage.objects
  USING (
    bucket_id = 'robot_configs'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id(pg_catalog.split_part(name, '/', 1)),
      (SELECT auth.uid())
    )) IN ('owner', 'admin', 'member')
  );

ALTER POLICY "Accounts can update their own robot configs" ON storage.objects
  USING (
    bucket_id = 'robot_configs'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id(pg_catalog.split_part(name, '/', 1)),
      (SELECT auth.uid())
    )) IN ('owner', 'admin', 'member')
  )
  WITH CHECK (
    bucket_id = 'robot_configs'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id(pg_catalog.split_part(name, '/', 1)),
      (SELECT auth.uid())
    )) IN ('owner', 'admin', 'member')
  );
