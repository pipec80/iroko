-- ============================================================================
-- Seed: Storage buckets
-- ============================================================================
-- Executed automatically on: supabase db reset
-- Synced with config.toml [storage.buckets.*] — must stay in sync manually.
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'avatars',
    'avatars',
    true,
    2097152,  -- 2 MiB
    ARRAY['image/png','image/jpeg','image/webp','image/svg+xml']
  ),
  (
    'org-assets',
    'org-assets',
    true,
    5242880,  -- 5 MiB
    ARRAY['image/png','image/jpeg','image/webp','image/svg+xml']
  ),
  (
    'documents',
    'documents',
    false,
    52428800,  -- 50 MiB
    ARRAY[
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword',
      'text/plain',
      'text/csv',
      'image/png',
      'image/jpeg',
      'image/webp'
    ]
  )
ON CONFLICT (id) DO UPDATE SET
  public             = EXCLUDED.public,
  file_size_limit    = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ============================================================================
-- Seed: Vault secrets consumidos por el cron de process-email-queue
-- ============================================================================
-- Solo para local. En Cloud los declaran los bloques [remotes.*.db.vault] de
-- config.toml y los aplica `supabase db push --remote=<ref>`
-- (docs/runbooks/supabase-cloud-restore.md); nunca en una migración
-- versionada porque el valor difiere por entorno.
--
-- email_worker_secret debe ser EL MISMO valor que el secret de la Edge
-- Function local (supabase/functions/.env → CRON_SECRET); si se cambia uno,
-- hay que cambiar el otro. El valor de acá abajo es un placeholder fijo a
-- propósito (no un secreto generado al azar) — solo protege una llamada
-- Docker-a-Docker en una base descartable, nunca sale de la máquina.
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'project_url') THEN
    PERFORM vault.create_secret('http://api.supabase.internal:8000', 'project_url');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'email_worker_secret') THEN
    PERFORM vault.create_secret(
      'local-dev-only-not-a-real-secret-do-not-reuse',
      'email_worker_secret'
    );
  END IF;
END $$;
