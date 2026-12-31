-- Source mirror for the application policies on Supabase-managed storage.objects.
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

CREATE POLICY "documents_insert_editor" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'documents'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    )) IN ('owner', 'admin', 'member')
  );

CREATE POLICY "documents_select_member" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'documents'
    AND (SELECT private.user_is_member(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    ))
  );

CREATE POLICY "documents_delete_own_or_admin" ON storage.objects
  FOR DELETE TO authenticated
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

CREATE POLICY "documents_update_own_or_admin" ON storage.objects
  FOR UPDATE TO authenticated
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

CREATE POLICY "org_assets_insert_admin" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'org-assets'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    )) IN ('owner', 'admin')
  );

CREATE POLICY "org_assets_select_member" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'org-assets'
    AND (SELECT private.user_is_member(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    ))
  );

CREATE POLICY "org_assets_delete_admin" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'org-assets'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id((storage.foldername(name))[1]),
      (SELECT auth.uid())
    )) IN ('owner', 'admin')
  );

CREATE POLICY "org_assets_update_admin" ON storage.objects
  FOR UPDATE TO authenticated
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

CREATE POLICY "Accounts can insert their own robot configs" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'robot_configs'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id(pg_catalog.split_part(name, '/', 1)),
      (SELECT auth.uid())
    )) IN ('owner', 'admin', 'member')
  );

CREATE POLICY "Accounts can read their own robot configs" ON storage.objects
  FOR SELECT TO PUBLIC
  USING (
    bucket_id = 'robot_configs'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id(pg_catalog.split_part(name, '/', 1)),
      (SELECT auth.uid())
    )) IS NOT NULL
  );

CREATE POLICY "Accounts can delete their own robot configs" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'robot_configs'
    AND (SELECT private.get_user_role(
      private.storage_path_tenant_id(pg_catalog.split_part(name, '/', 1)),
      (SELECT auth.uid())
    )) IN ('owner', 'admin', 'member')
  );

CREATE POLICY "Accounts can update their own robot configs" ON storage.objects
  FOR UPDATE TO authenticated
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

-- Storage does not run public.check_request(), so this policy is its only session assurance check (IRO-29).
CREATE POLICY require_session_assurance ON storage.objects
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

-- Every stored file respects the limits of its bucket, whichever way it arrives.
-- A trigger instead of a row policy: the Storage service writes the final row as its own role.
-- SECURITY DEFINER: RLS hides storage.buckets from authenticated.
CREATE OR REPLACE FUNCTION private.enforce_storage_bucket_limits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM storage.buckets AS bucket
    WHERE bucket.id = NEW.bucket_id
      AND (
        bucket.allowed_mime_types IS NULL
        OR NEW.metadata ->> 'mimetype' = ANY (bucket.allowed_mime_types)
      )
      AND (
        bucket.file_size_limit IS NULL
        OR (NEW.metadata ->> 'size')::bigint <= bucket.file_size_limit
      )
  ) THEN
    RAISE EXCEPTION 'storage_bucket_limits' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION private.enforce_storage_bucket_limits() FROM PUBLIC;

-- Only a stored file has a size: earlier rows describe the request, not the file.
CREATE TRIGGER enforce_bucket_limits
  BEFORE INSERT OR UPDATE OF bucket_id, metadata ON storage.objects
  FOR EACH ROW
  WHEN (NEW.metadata ->> 'size' IS NOT NULL)
  EXECUTE FUNCTION private.enforce_storage_bucket_limits();
