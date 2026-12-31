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
