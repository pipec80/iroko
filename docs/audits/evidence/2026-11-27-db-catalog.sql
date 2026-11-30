-- Inventario de catálogo. Sólo metadatos, sin consultar filas de aplicación.
WITH schemas AS (
  SELECT oid, nspname FROM pg_namespace
  WHERE nspname IN ('public', 'private', 'billing', 'audit')
), roles(role_name) AS (
  VALUES ('anon'), ('authenticated'), ('service_role')
), relations AS (
  SELECT n.nspname AS schema_name,
    CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned table'
      WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized view'
      WHEN 'f' THEN 'foreign table' WHEN 'S' THEN 'sequence' END AS kind,
    c.relname::text AS object_name, pg_get_userbyid(c.relowner)::text AS owner_name,
    (SELECT string_agg(r.role_name || '=' || coalesce((
      SELECT string_agg(op, '/' ORDER BY op COLLATE "C")
      FROM unnest(CASE WHEN c.relkind='S' THEN ARRAY['SELECT','UPDATE','USAGE']
                 ELSE ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] END) op
      WHERE CASE WHEN c.relkind='S' THEN has_sequence_privilege(r.role_name,c.oid,op)
                 ELSE has_table_privilege(r.role_name,c.oid,op) END
    ),'-'), ';' ORDER BY r.role_name COLLATE "C") FROM roles r) AS effective_acl,
    CASE WHEN c.relkind IN ('r','p') THEN concat('rls=',c.relrowsecurity,';force=',c.relforcerowsecurity,
      ';policies=',(SELECT count(*) FROM pg_policy p WHERE p.polrelid=c.oid))
      ELSE coalesce(array_to_string(c.reloptions,','),'') END AS controls,
    md5(jsonb_build_array(c.relacl::text,c.reloptions,
      (SELECT jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attacl::text)
                       ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
      (SELECT jsonb_agg(jsonb_build_array(p.polname,p.polcmd,p.polpermissive,
        (SELECT string_agg(CASE WHEN v=0 THEN 'PUBLIC' ELSE pg_get_userbyid(v)::text END,',' ORDER BY CASE WHEN v=0 THEN 'PUBLIC' ELSE pg_get_userbyid(v)::text END COLLATE "C") FROM unnest(p.polroles) v),
        pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) ORDER BY p.polname COLLATE "C")
       FROM pg_policy p WHERE p.polrelid=c.oid),
      (SELECT jsonb_agg(pg_get_constraintdef(k.oid) ORDER BY k.conname COLLATE "C")
       FROM pg_constraint k WHERE k.conrelid=c.oid),
      (SELECT jsonb_agg(pg_get_triggerdef(t.oid) ORDER BY t.tgname COLLATE "C")
       FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal),
      CASE WHEN c.relkind IN ('v','m') THEN pg_get_viewdef(c.oid) END)::text) AS signature
  FROM pg_class c JOIN schemas n ON n.oid=c.relnamespace
  WHERE c.relkind IN ('r','p','v','m','f','S')
), routines AS (
  SELECT n.nspname, 'function', p.proname || '(' || oidvectortypes(p.proargtypes) || ')',
    pg_get_userbyid(p.proowner)::text,
    (SELECT string_agg(r.role_name || '=' || CASE WHEN has_function_privilege(r.role_name,p.oid,'EXECUTE') THEN 'EXECUTE' ELSE '-' END,
       ';' ORDER BY r.role_name COLLATE "C") FROM roles r),
    concat(CASE WHEN p.prosecdef THEN 'definer' ELSE 'invoker' END,';',
      coalesce((SELECT s FROM unnest(p.proconfig) s WHERE s LIKE 'search_path=%'),'search_path=heredado')),
    md5(jsonb_build_array(pg_get_functiondef(p.oid),p.proacl::text)::text)
  FROM pg_proc p JOIN schemas n ON n.oid=p.pronamespace WHERE p.prokind IN ('f','p','w')
), inventory AS (
  SELECT * FROM relations UNION ALL SELECT * FROM routines
)
SELECT * FROM inventory;
