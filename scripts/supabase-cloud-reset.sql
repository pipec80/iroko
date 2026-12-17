-- Limpieza remota equivalente a `supabase db reset --remote`, para Supabase Cloud.
-- Es el bloque de borrado de la CLI (drop-objects) con dos cambios: conserva
-- pg_partman, que en iroko pertenece a supabase_admin y solo el soporte de
-- Supabase puede quitar, y borra las tablas de colas que pgmq deja en su
-- esquema al eliminar la extensión. Vacía auth (usuarios, sesiones, MFA) y el historial
-- de migraciones; conserva vault, storage, cron y las extensiones administradas.
-- Después: `supabase db push --remote` y `supabase seed buckets --remote`.
-- Procedimiento: docs/runbooks/supabase-cloud-restore.md.
do $$ declare
  rec record;
begin
  -- schemas (same filter as Supabase CLI reset)
  for rec in
    select pn.*
    from pg_catalog.pg_namespace pn
    left join pg_catalog.pg_depend pd on pd.objid = pn.oid and pd.classid = 'pg_catalog.pg_namespace'::regclass
    where pd.deptype is null
      and not pn.nspname like any(array['information_schema','pg\_%','\_analytics','\_realtime','\_supavisor','extensions','pgbouncer','pgmq','pgsodium','pgtle','public','supabase\_migrations','vault'])
      and pn.nspowner::regrole::text != 'supabase_admin'
  loop
    execute format('drop schema if exists %I cascade', rec.nspname);
  end loop;

  -- pgmq queue tables: the pgmq schema is kept, and its queue tables are not
  -- extension members, so dropping the extension leaves them behind without
  -- their sequences and the next pgmq.create() fails.
  for rec in
    select c.relname from pg_class c
    where c.relnamespace = 'pgmq'::regnamespace and c.relkind in ('r', 'p')
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  loop
    execute format('drop table if exists pgmq.%I cascade', rec.relname);
  end loop;

  -- extensions (CLI kept list + pg_partman, which only Supabase can drop here)
  for rec in
    select * from pg_extension p
    where p.extname not in ('pg_graphql','pg_net','pg_stat_statements','pgcrypto','pgjwt','pgsodium','plpgsql','supabase_vault','uuid-ossp','pg_partman')
  loop
    execute format('drop extension if exists %I cascade', rec.extname);
  end loop;

  -- functions in public
  for rec in select * from pg_proc p where p.pronamespace::regnamespace::name = 'public'
  loop
    execute format('drop routine if exists %I.%I(%s) cascade', rec.pronamespace::regnamespace::name, rec.proname, pg_catalog.pg_get_function_identity_arguments(rec.oid));
  end loop;

  -- views
  for rec in select * from pg_class c where c.relnamespace::regnamespace::name = 'public' and c.relkind = 'v'
  loop
    execute format('drop view if exists %I.%I cascade', rec.relnamespace::regnamespace::name, rec.relname);
  end loop;

  -- materialized views
  for rec in select * from pg_class c where c.relnamespace::regnamespace::name = 'public' and c.relkind = 'm'
  loop
    execute format('drop materialized view if exists %I.%I cascade', rec.relnamespace::regnamespace::name, rec.relname);
  end loop;

  -- tables
  for rec in select * from pg_class c where c.relnamespace::regnamespace::name = 'public' and c.relkind not in ('c','S','v','m') order by c.relkind desc
  loop
    execute format('drop table if exists %I.%I cascade', rec.relnamespace::regnamespace::name, rec.relname);
  end loop;

  -- truncate auth, webhooks and migration history tables
  for rec in
    select * from pg_class c
    where (c.relnamespace::regnamespace::name = 'auth' and c.relname != 'schema_migrations'
        or c.relnamespace::regnamespace::name = 'supabase_functions' and c.relname != 'migrations'
        or c.relnamespace::regnamespace::name = 'supabase_migrations')
      and c.relkind = 'r'
  loop
    execute format('truncate %I.%I cascade', rec.relnamespace::regnamespace::name, rec.relname);
  end loop;

  -- sequences
  for rec in select * from pg_class c where c.relnamespace::regnamespace::name = 'public' and c.relkind = 'S'
  loop
    execute format('drop sequence if exists %I.%I cascade', rec.relnamespace::regnamespace::name, rec.relname);
  end loop;

  -- types
  for rec in select * from pg_type t where t.typnamespace::regnamespace::name = 'public' and typtype != 'b'
  loop
    execute format('drop type if exists %I.%I cascade', rec.typnamespace::regnamespace::name, rec.typname);
  end loop;

  -- policies
  for rec in select * from pg_policies p
  loop
    execute format('drop policy if exists %I on %I.%I cascade', rec.policyname, rec.schemaname, rec.tablename);
  end loop;

  -- publications
  for rec in select * from pg_publication p where not p.pubname like any(array['supabase\_realtime%','realtime\_messages%'])
  loop
    execute format('drop publication if exists %I', rec.pubname);
  end loop;
end $$;
