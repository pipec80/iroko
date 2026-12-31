-- IRO-31: buckets accept only what the app stores, on every kind of write.

-- A new database has no avatars or org-assets yet: seed.sql and config.toml create them.
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp']
WHERE id IN ('avatars', 'org-assets');

-- Same ceiling and type as uploadRobotConfigAction.
UPDATE storage.buckets
SET file_size_limit = 4194304, -- 4 MiB
    allowed_mime_types = ARRAY['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
WHERE id = 'robot_configs';

-- Storage checks a bucket's limits only while receiving a file, not when it copies or
-- moves one. These policies read the same bucket row, so there is one place to configure.
-- Only a stored file has a size: before that, metadata describes the request, and
-- signing an upload carries the request's own content type.
-- SECURITY DEFINER: RLS hides storage.buckets from authenticated.
CREATE OR REPLACE FUNCTION private.storage_object_within_limits(p_bucket_id text, p_metadata jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_metadata ->> 'size' IS NULL OR EXISTS (
    SELECT 1
    FROM storage.buckets AS bucket
    WHERE bucket.id = p_bucket_id
      AND (
        bucket.allowed_mime_types IS NULL
        OR p_metadata ->> 'mimetype' = ANY (bucket.allowed_mime_types)
      )
      AND (
        bucket.file_size_limit IS NULL
        OR (p_metadata ->> 'size')::bigint <= bucket.file_size_limit
      )
  );
$$;

REVOKE EXECUTE ON FUNCTION private.storage_object_within_limits(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.storage_object_within_limits(text, jsonb) TO authenticated;

CREATE POLICY storage_limits_insert ON storage.objects
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (private.storage_object_within_limits(bucket_id, metadata));

CREATE POLICY storage_limits_update ON storage.objects
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (true)
  WITH CHECK (private.storage_object_within_limits(bucket_id, metadata));
