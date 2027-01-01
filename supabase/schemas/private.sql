


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "private";


ALTER SCHEMA "private" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."apply_updated_at_trigger"("table_name" "regclass") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
  EXECUTE format(
    'CREATE TRIGGER set_updated_at BEFORE UPDATE ON %s
     FOR EACH ROW EXECUTE FUNCTION private.set_updated_at()',
    table_name
  );
END;
$$;


ALTER FUNCTION "private"."apply_updated_at_trigger"("table_name" "regclass") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."deny_mutation"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'Mutations not allowed on append-only table %', TG_TABLE_NAME;
END;
$$;


ALTER FUNCTION "private"."deny_mutation"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."get_user_role"("p_account_id" "uuid", "p_user_id" "uuid") RETURNS "public"."membership_role"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT role FROM public.accounts_memberships
  WHERE account_id = p_account_id AND user_id = p_user_id;
$$;


ALTER FUNCTION "private"."get_user_role"("p_account_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";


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


ALTER FUNCTION "private"."handle_new_profile"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_locale text := NEW.raw_user_meta_data ->> 'app_locale';
BEGIN
  RAISE LOG 'handle_new_user: creating profile for user_id=%', NEW.id;

  INSERT INTO public.profiles (id, given_name, family_name, avatar_url, locale)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data ->> 'given_name',
    NEW.raw_user_meta_data ->> 'family_name',
    NEW.raw_user_meta_data ->> 'avatar_url',
    -- The caller writes this value: an invalid one must not block the sign-up.
    CASE WHEN v_locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$' THEN v_locale ELSE 'es' END
  );

  RETURN NEW;
END;
$$;


ALTER FUNCTION "private"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."rls_auto_enable"() RETURNS "event_trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table', 'partitioned table')
  LOOP
    IF cmd.schema_name IS NOT NULL
       AND cmd.schema_name IN ('public')
       AND cmd.schema_name NOT IN ('pg_catalog', 'information_schema')
       AND cmd.schema_name NOT LIKE 'pg_toast%'
       AND cmd.schema_name NOT LIKE 'pg_temp%'
    THEN
      BEGIN
        EXECUTE format(
          'ALTER TABLE IF EXISTS %s ENABLE ROW LEVEL SECURITY',
          cmd.object_identity
        );
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
    ELSE
      RAISE LOG 'rls_auto_enable: skip % (schema: %)',
        cmd.object_identity, cmd.schema_name;
    END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION "private"."rls_auto_enable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "private"."set_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."user_is_member"("p_account_id" "uuid", "p_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT EXISTS(
    SELECT 1 FROM public.accounts_memberships
    WHERE account_id = p_account_id AND user_id = p_user_id
  );
$$;


ALTER FUNCTION "private"."user_is_member"("p_account_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."validate_profile_locale_timezone"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  -- Validar locale: formato BCP47 básico (es, en, es-CL, en-US, etc.)
  IF NEW.locale IS NOT NULL
     AND NEW.locale !~ '^[a-z]{2,3}(-[A-Z]{2})?$' THEN
    RAISE EXCEPTION 'locale inválido: %. Formato esperado: es, en, es-CL, en-US', NEW.locale
      USING ERRCODE = 'check_violation';
  END IF;

  -- Validar timezone: debe existir en la base de datos de zonas horarias de PostgreSQL
  IF NEW.timezone IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone
     ) THEN
    RAISE EXCEPTION 'timezone inválido: %. Usar nombres IANA (ej: America/Santiago, Europe/Madrid)', NEW.timezone
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "private"."validate_profile_locale_timezone"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION "private"."validate_profile_locale_timezone"() FROM PUBLIC;


CREATE OR REPLACE FUNCTION "private"."enforce_single_owner_per_account"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_account_id   uuid := OLD.account_id;
  v_account_type public.account_type;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    RAISE EXCEPTION 'membership_account_immutable' USING ERRCODE='integrity_constraint_violation';
  END IF;
  SELECT type INTO v_account_type FROM public.accounts WHERE id = v_account_id FOR UPDATE NOWAIT;
  -- RPCs already own this lock. Privileged direct DML must fail fast rather
  -- than invert the account -> membership lock order and deadlock an RPC.

  -- No es una cuenta de equipo (personal, o ya no existe) -- no aplica el
  -- invariante, dejar pasar la mutación.
  IF v_account_type IS DISTINCT FROM 'team' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.role = 'owner'
     AND NEW.role != 'owner' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.accounts_memberships
      WHERE account_id = NEW.account_id
        AND role = 'owner'
        AND user_id != NEW.user_id
    ) THEN
      RAISE EXCEPTION 'No se puede degradar al único owner de la cuenta %', NEW.account_id
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' AND OLD.role = 'owner' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.accounts_memberships
      WHERE account_id = OLD.account_id
        AND role = 'owner'
        AND user_id != OLD.user_id
    ) THEN
      RAISE EXCEPTION 'No se puede eliminar al único owner de la cuenta %', OLD.account_id
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;


ALTER FUNCTION "private"."enforce_single_owner_per_account"() OWNER TO "postgres";

COMMENT ON FUNCTION "private"."enforce_single_owner_per_account"() IS 'Impide dejar una cuenta de EQUIPO (type=team) sin owner al degradar/eliminar una membresía. No aplica a cuentas personales (1:1 con su único usuario, sin transferencia de ownership posible) -- fix 2026-07-24.';

REVOKE ALL ON FUNCTION "private"."enforce_single_owner_per_account"() FROM PUBLIC;


CREATE OR REPLACE FUNCTION "private"."track_membership_changes"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_action text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_action := 'joined';
  ELSIF TG_OP = 'DELETE' THEN
    v_action := 'removed';
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.role = NEW.role THEN
      RETURN NEW;
    END IF;
    v_action := CASE
      WHEN OLD.role = 'viewer'  AND NEW.role IN ('member','admin','owner') THEN 'role_upgraded'
      WHEN OLD.role = 'member'  AND NEW.role IN ('admin','owner')          THEN 'role_upgraded'
      WHEN OLD.role = 'admin'   AND NEW.role = 'owner'                    THEN 'role_upgraded'
      ELSE 'role_downgraded'
    END;
  END IF;

  INSERT INTO public.memberships_history (
    account_id, user_id, role, action, actor_id, metadata
  ) VALUES (
    COALESCE(NEW.account_id, OLD.account_id),
    COALESCE(NEW.user_id,    OLD.user_id),
    COALESCE(NEW.role,       OLD.role),
    v_action,
    auth.uid(),
    jsonb_build_object(
      'old_role', OLD.role,
      'new_role', NEW.role
    )
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;


ALTER FUNCTION "private"."track_membership_changes"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION "private"."track_membership_changes"() FROM PUBLIC;


CREATE OR REPLACE FUNCTION "private"."audit_log"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_action      audit.action_type;
  v_account_id  uuid;
  v_resource_id text;
  v_row         jsonb;
  v_impersonator_id uuid;
BEGIN
  v_action := CASE TG_OP
    WHEN 'INSERT' THEN 'create'
    WHEN 'UPDATE' THEN 'update'
    WHEN 'DELETE' THEN 'delete'
  END::audit.action_type;

  v_row := to_jsonb(COALESCE(NEW, OLD));

  BEGIN
    v_account_id := (v_row ->> 'account_id')::uuid;
  EXCEPTION WHEN OTHERS THEN
    v_account_id := NULL;
  END;

  IF v_account_id IS NULL AND TG_TABLE_NAME = 'profiles' THEN
    v_account_id := (v_row ->> 'id')::uuid;
  END IF;

  v_resource_id := COALESCE(v_row ->> 'id', v_row ->> 'account_id', '');

  -- F3-C2: si la sesión actual está impersonando a alguien, el claim
  -- impersonated_by trae el id del admin real — se guarda acá sin tocar
  -- actor_id (que sigue siendo auth.uid(), el target, para que RLS y el
  -- visor por cuenta se comporten exactamente igual que sin impersonation).
  v_impersonator_id := NULLIF(
    ((SELECT auth.jwt()) -> 'app_metadata' ->> 'impersonated_by'), ''
  )::uuid;

  INSERT INTO audit.logs (
    actor_id,
    action,
    resource_type,
    resource_id,
    account_id,
    old_data,
    new_data,
    ip_address,
    user_agent,
    impersonator_id
  ) VALUES (
    auth.uid(),
    v_action,
    TG_TABLE_NAME,
    v_resource_id,
    v_account_id,
    CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) ELSE NULL END,
    CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) ELSE NULL END,
    NULLIF(
      trim(split_part(
        COALESCE(current_setting('request.headers', true)::json->>'x-forwarded-for', ''),
        ',', 1
      )),
      ''
    )::inet,
    current_setting('request.headers', true)::json->>'user-agent',
    v_impersonator_id
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;


ALTER FUNCTION "private"."audit_log"() OWNER TO "postgres";

REVOKE ALL ON FUNCTION "private"."audit_log"() FROM PUBLIC;


SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "private"."rate_limits" (
    "ip" "inet" NOT NULL,
    "request_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "private"."rate_limits" OWNER TO "postgres";


CREATE INDEX "idx_rate_limits_ip_request_at" ON "private"."rate_limits" USING "btree" ("ip", "request_at" DESC);


CREATE TABLE IF NOT EXISTS "private"."rate_limit_counters" (
    "ip"           "inet"        NOT NULL,
    "window_start" timestamptz   NOT NULL,
    "count"        integer       NOT NULL DEFAULT 1,
    CONSTRAINT "rate_limit_counters_pkey" PRIMARY KEY ("ip", "window_start")
);


ALTER TABLE "private"."rate_limit_counters" OWNER TO "postgres";


CREATE INDEX IF NOT EXISTS "idx_rate_limit_counters_ip_window"
  ON "private"."rate_limit_counters" ("ip", "window_start" DESC);


CREATE OR REPLACE FUNCTION "private"."get_account_plan_row"("p_account_id" "uuid") RETURNS TABLE("features" "jsonb", "limits" "jsonb", "slug" "text")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  RETURN QUERY
  SELECT COALESCE(p.features, '{}'::jsonb), COALESCE(p.limits, '{}'::jsonb), p.slug
  FROM billing.subscriptions s
  JOIN billing.customers c ON c.id = s.customer_id
  JOIN billing.plans p ON p.id = s.plan_id
  WHERE c.account_id = p_account_id
    AND (
      s.status IN ('active', 'trialing')
      OR (
        s.status = 'canceled'
        AND s.current_period_end IS NOT NULL
        AND s.current_period_end > now()
      )
    )
  ORDER BY (s.status = 'canceled'), s.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY
    SELECT COALESCE(p.features, '{}'::jsonb), COALESCE(p.limits, '{}'::jsonb), p.slug
    FROM billing.plans p
    WHERE p.slug = 'free'
    ORDER BY p."interval"
    LIMIT 1;
  END IF;
END;
$$;


ALTER FUNCTION "private"."get_account_plan_row"("p_account_id" "uuid") OWNER TO "postgres";

COMMENT ON FUNCTION "private"."get_account_plan_row"("p_account_id" "uuid") IS 'Effective plan row, including canceled access through a verified future period end, otherwise falling back to Free.';

REVOKE ALL ON FUNCTION "private"."get_account_plan_row"("p_account_id" "uuid") FROM PUBLIC;


CREATE OR REPLACE FUNCTION private.repair_mercadopago_subscription_periods()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_repaired_count integer;
BEGIN
  WITH ranked_evidence AS (
    SELECT
      subscription.id AS subscription_id,
      invoice.period_start,
      invoice.period_end,
      row_number() OVER (
        PARTITION BY subscription.id
        ORDER BY invoice.period_end DESC NULLS LAST,
                 invoice.period_start DESC NULLS LAST,
                 invoice.paid_at DESC NULLS LAST,
                 invoice.created_at DESC NULLS LAST,
                 invoice.id DESC NULLS LAST
      ) AS evidence_rank
    FROM billing.subscriptions AS subscription
    LEFT JOIN billing.invoices AS invoice
      ON invoice.subscription_id = subscription.id
     AND invoice.provider = subscription.provider
     AND invoice.status = 'paid'
     AND invoice.period_start IS NOT NULL
     AND invoice.period_end IS NOT NULL
     AND invoice.period_end > invoice.period_start
    WHERE subscription.provider = 'mercadopago'
  )
  UPDATE billing.subscriptions AS subscription
  SET current_period_start = evidence.period_start,
      current_period_end = evidence.period_end
  FROM ranked_evidence AS evidence
  WHERE evidence.subscription_id = subscription.id
    AND evidence.evidence_rank = 1
    AND (
      subscription.current_period_start IS DISTINCT FROM evidence.period_start
      OR subscription.current_period_end IS DISTINCT FROM evidence.period_end
    );

  GET DIAGNOSTICS v_repaired_count = ROW_COUNT;
  RETURN v_repaired_count;
END;
$$;

ALTER FUNCTION private.repair_mercadopago_subscription_periods() OWNER TO postgres;

COMMENT ON FUNCTION private.repair_mercadopago_subscription_periods() IS
  'Migration repair that rebuilds Mercado Pago subscription periods from the deterministic greatest complete paid-invoice interval and clears unsupported scheduled-date evidence.';

REVOKE ALL ON FUNCTION private.repair_mercadopago_subscription_periods()
  FROM PUBLIC, anon, authenticated, service_role;


CREATE OR REPLACE FUNCTION "private"."get_account_limit"("p_account_id" "uuid", "p_key" "text") RETURNS integer
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT (r.limits ->> p_key)::integer
  FROM private.get_account_plan_row(p_account_id) r;
$$;


ALTER FUNCTION "private"."get_account_limit"("p_account_id" "uuid", "p_key" "text") OWNER TO "postgres";

COMMENT ON FUNCTION "private"."get_account_limit"("p_account_id" "uuid", "p_key" "text") IS 'Límite numérico del plan efectivo; NULL = ilimitado/ausente (F3-3H-1).';

REVOKE ALL ON FUNCTION "private"."get_account_limit"("p_account_id" "uuid", "p_key" "text") FROM PUBLIC;


CREATE OR REPLACE FUNCTION "private"."account_has_feature"("p_account_id" "uuid", "p_key" "text") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT COALESCE((r.features ->> p_key)::boolean, false)
  FROM private.get_account_plan_row(p_account_id) r;
$$;


ALTER FUNCTION "private"."account_has_feature"("p_account_id" "uuid", "p_key" "text") OWNER TO "postgres";

COMMENT ON FUNCTION "private"."account_has_feature"("p_account_id" "uuid", "p_key" "text") IS 'Feature booleana del plan efectivo; ausente = false (F3-3H-1).';

REVOKE ALL ON FUNCTION "private"."account_has_feature"("p_account_id" "uuid", "p_key" "text") FROM PUBLIC;


CREATE OR REPLACE FUNCTION "private"."within_plan_limit"("p_account_id" "uuid", "p_key" "text", "p_current" bigint, "p_increment" integer DEFAULT 1) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT CASE
    WHEN private.get_account_limit(p_account_id, p_key) = -1 THEN true
    WHEN private.get_account_limit(p_account_id, p_key) >= 0 THEN
      (p_current + p_increment) <= private.get_account_limit(p_account_id, p_key)
    ELSE false
  END;
$$;


ALTER FUNCTION "private"."within_plan_limit"("p_account_id" "uuid", "p_key" "text", "p_current" bigint, "p_increment" integer) OWNER TO "postgres";

COMMENT ON FUNCTION "private"."within_plan_limit"("p_account_id" "uuid", "p_key" "text", "p_current" bigint, "p_increment" integer) IS 'True si (current+increment) respeta un límite explícito no negativo, o si el límite explícito es -1 (ilimitado). Límite ausente o error de lectura no concede cuota. p_current es bigint porque count(*) devuelve bigint.';

REVOKE ALL ON FUNCTION "private"."within_plan_limit"("p_account_id" "uuid", "p_key" "text", "p_current" bigint, "p_increment" integer) FROM PUBLIC;


-- ============================================================================
-- Session assurance (IRO-29)
-- ============================================================================
CREATE OR REPLACE FUNCTION "private"."session_meets_mfa"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT COALESCE((SELECT auth.jwt()) ->> 'aal' = 'aal2', false)
    OR NOT EXISTS (
      SELECT 1 FROM auth.mfa_factors
      WHERE user_id = (SELECT auth.uid()) AND status = 'verified'
    );
$$;


ALTER FUNCTION "private"."session_meets_mfa"() OWNER TO "postgres";

COMMENT ON FUNCTION "private"."session_meets_mfa"() IS 'True si la sesión es aal2 o si la persona no tiene un factor verificado. Consulta auth.mfa_factors porque el claim mfa_enrolled puede estar desactualizado. Única fuente de esta regla: la usan check_request y las políticas RLS.';

REVOKE ALL ON FUNCTION "private"."session_meets_mfa"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "private"."session_meets_mfa"() TO "authenticated";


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


-- ============================================================================
-- Super-admin back-office guard functions (F3-C1)
-- ============================================================================
-- authenticated previously had no USAGE on schema private (nothing there was
-- ever called directly by that role — only from SECURITY DEFINER wrappers,
-- which run as their owner and don't need it). is_platform_admin/
-- assert_platform_admin are explicitly meant to be callable directly by
-- authenticated (inside a future RLS policy "OR private.is_platform_admin()"
-- in C2/C3), which requires resolving the schema-qualified name — hence
-- USAGE, same rationale as `GRANT USAGE ON SCHEMA audit TO authenticated` in
-- audit.sql (F2-2G). This does NOT expose any other private.* object — each
-- function still needs its own explicit GRANT EXECUTE.
GRANT USAGE ON SCHEMA "private" TO "authenticated";

CREATE OR REPLACE FUNCTION "private"."is_platform_admin"("p_user_id" "uuid" DEFAULT "auth"."uid"()) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT EXISTS(SELECT 1 FROM public.platform_admins WHERE user_id = p_user_id);
$$;


ALTER FUNCTION "private"."is_platform_admin"("p_user_id" "uuid") OWNER TO "postgres";

COMMENT ON FUNCTION "private"."is_platform_admin"("p_user_id" "uuid") IS 'True si p_user_id está en la whitelist platform_admins (F3-C1). Usable dentro de policies RLS via GRANT a authenticated — en C1 ninguna policy lo usa todavía (preparado para C2/C3).';

REVOKE ALL ON FUNCTION "private"."is_platform_admin"("p_user_id" "uuid") FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "private"."is_platform_admin"("p_user_id" "uuid") TO "authenticated";


CREATE OR REPLACE FUNCTION "private"."assert_platform_admin"() RETURNS "void"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  IF NOT private.is_platform_admin((SELECT auth.uid())) THEN
    RAISE EXCEPTION 'not_platform_admin' USING ERRCODE = '42501';
  END IF;

  -- Defense in depth: the *real* aal of this session (set by GoTrue itself),
  -- not app_metadata.mfa_enrolled (which only means a factor exists — not
  -- that this particular session passed the challenge).
  IF (SELECT auth.jwt() ->> 'aal') IS DISTINCT FROM 'aal2' THEN
    RAISE EXCEPTION 'mfa_required' USING ERRCODE = '42501';
  END IF;
END;
$$;


ALTER FUNCTION "private"."assert_platform_admin"() OWNER TO "postgres";

COMMENT ON FUNCTION "private"."assert_platform_admin"() IS 'Llamar al inicio de todo RPC del back-office de super-admin. Rechaza no-admins (not_platform_admin) y sesiones sin aal2 real (mfa_required), aunque el claim JWT diga mfa_enrolled=true (F3-C1).';

REVOKE ALL ON FUNCTION "private"."assert_platform_admin"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "private"."assert_platform_admin"() TO "authenticated";


CREATE OR REPLACE FUNCTION private.assert_impersonation_target_valid(p_target_user_id uuid)
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_target_user_id = (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'cannot_impersonate_self' USING ERRCODE = '42501';
  END IF;
  IF private.is_platform_admin(p_target_user_id) THEN
    RAISE EXCEPTION 'cannot_impersonate_admin' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_target_user_id) THEN
    RAISE EXCEPTION 'target_not_found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

COMMENT ON FUNCTION private.assert_impersonation_target_valid(uuid) IS
  'Bloquea auto-impersonación y target=admin, valida que el target exista (F3-C2). Llamar desde begin_impersonation_session.';

REVOKE ALL ON FUNCTION private.assert_impersonation_target_valid(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.assert_impersonation_target_valid(uuid) TO authenticated;


-- ────────────────────────────────────────────────────────────────────────────
-- Email worker (Plan 002 + Plan 009)
--
-- Estas cuatro entidades vivían solo en las migraciones
-- (20260810190000_email_worker_url_and_auth.sql,
-- 20260811200000_email_worker_health_rpc.sql) y nunca se espejaron acá.
-- Drift detectado y corregido al preparar
-- 20260814213000_email_worker_health_delivery_signals.sql.
-- ────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION private.project_url()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url';
$$;

REVOKE ALL ON FUNCTION private.project_url() FROM PUBLIC;

COMMENT ON FUNCTION private.project_url() IS
  'URL base del proyecto (local o Cloud), leída desde Vault — nunca hardcodeada en una migración porque difiere por entorno. Sembrada en supabase/seed.sql (local) o a mano en Cloud (SQL Editor, ver docs/exec-plans/completed/002-email-worker-cloud.md).';


CREATE OR REPLACE FUNCTION private.email_worker_secret()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'email_worker_secret';
$$;

REVOKE ALL ON FUNCTION private.email_worker_secret() FROM PUBLIC;

COMMENT ON FUNCTION private.email_worker_secret() IS
  'Secreto compartido que autentica al cron ante process-email-queue (header X-Cron-Secret). Mismo valor debe estar seteado como secret de la Edge Function vía `supabase secrets set`. Sembrado en supabase/seed.sql (local) o a mano en Cloud.';


-- Fila única (patrón singleton): pgmq ya reintenta por mensaje, lo único que
-- falta vigilar es si el worker en sí responde.
CREATE TABLE IF NOT EXISTS private.email_worker_last_invocation (
  id         boolean PRIMARY KEY DEFAULT true,
  request_id bigint,
  invoked_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT email_worker_last_invocation_single_row CHECK (id)
);


-- Plan 009: además del status HTTP de la invocación, expone señales de entrega
-- real. El worker responde 200 aunque el proveedor de email rechace todo
-- (handler.ts:80-84), así que el status por sí solo no detecta ese caso.
-- LANGUAGE plpgsql + EXECUTE (no `LANGUAGE sql` directo): pgmq.q_email_queue /
-- pgmq.a_email_queue no existen como objetos declarativos — los crea
-- pgmq.create('email_queue') en runtime (migración
-- 20260711000000_pgmq_email_queue.sql). Una función SQL falla la validación
-- compile-time (check_function_bodies) porque esas tablas no existen todavía
-- al momento de CREATE FUNCTION; SQL dinámico la esquiva sin cambiar el
-- comportamiento.
CREATE OR REPLACE FUNCTION private.email_worker_health()
RETURNS TABLE(
  invoked_at           timestamptz,
  status_code          integer,
  error_msg            text,
  timed_out            boolean,
  queue_length         bigint,
  oldest_msg_age_sec   integer,
  dead_lettered_recent bigint
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_queue_length         bigint;
  v_oldest_msg_age_sec   integer;
  v_dead_lettered_recent bigint;
BEGIN
  EXECUTE
    'SELECT count(*), extract(epoch FROM (now() - min(enqueued_at)))::integer '
    || 'FROM pgmq.q_email_queue'
  INTO v_queue_length, v_oldest_msg_age_sec;

  EXECUTE 'SELECT count(*) FROM pgmq.a_email_queue WHERE archived_at > $1'
  INTO v_dead_lettered_recent
  USING now() - interval '24 hours';

  RETURN QUERY
  SELECT
    i.invoked_at,
    r.status_code,
    r.error_msg,
    r.timed_out,
    v_queue_length,
    v_oldest_msg_age_sec,
    v_dead_lettered_recent
  FROM private.email_worker_last_invocation i
  LEFT JOIN net._http_response r ON r.id = i.request_id
  WHERE i.id = true;
END;
$$;

REVOKE ALL ON FUNCTION private.email_worker_health() FROM PUBLIC;

COMMENT ON FUNCTION private.email_worker_health() IS
  'Estado de la última invocación real del worker (status HTTP, no solo si pg_net encoló el request) más señales de entrega: profundidad de la cola, antigüedad del mensaje más viejo, y mensajes dead-lettered en las últimas 24h. NULL en status_code/error_msg/timed_out = la respuesta de pg_net aún no llegó (normal justo después de invocar) o nunca se guardó un request_id. dead_lettered_recent > 0 significa que el worker corre pero el proveedor de email está rechazando: el status HTTP por sí solo no lo detecta.';

CREATE TABLE private.billing_worker_health (
  mode text PRIMARY KEY CHECK(mode IN ('recovery','reconciliation','checkout_watch')), request_id text,
  last_invoked_at timestamptz,last_completed_at timestamptz,last_status_code integer CHECK(last_status_code BETWEEN 100 AND 599),
  last_summary jsonb NOT NULL DEFAULT '{}'::jsonb,last_net_request_id bigint,updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.billing_worker_health FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.invoke_billing_worker(p_mode text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_url text;v_secret text;v_request_id bigint;
BEGIN
  IF p_mode NOT IN ('recovery','reconciliation','checkout_watch') THEN RAISE EXCEPTION 'billing_worker_mode_invalid'; END IF;
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name='billing_worker_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='billing_reconciliation_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN RAISE EXCEPTION 'billing_worker_vault_not_configured'; END IF;
  SELECT net.http_post(url=>rtrim(v_url,'/')||'/api/internal/billing/worker',headers=>jsonb_build_object('Content-Type','application/json','X-Billing-Worker-Secret',v_secret),body=>jsonb_build_object('mode',p_mode),timeout_milliseconds=>45000) INTO v_request_id;
  INSERT INTO private.billing_worker_health(mode,last_invoked_at,last_net_request_id) VALUES(p_mode,now(),v_request_id)
  ON CONFLICT(mode) DO UPDATE SET last_invoked_at=now(),last_net_request_id=EXCLUDED.last_net_request_id,updated_at=now();
  RETURN v_request_id;
END;$$;
REVOKE ALL ON FUNCTION private.invoke_billing_worker(text) FROM PUBLIC,anon,authenticated,service_role;


CREATE TABLE private.billing_checkout_resolution_context (
  backend_pid integer NOT NULL,
  transaction_id bigint NOT NULL,
  intent_id uuid NOT NULL,
  PRIMARY KEY (backend_pid, transaction_id, intent_id)
);

REVOKE ALL ON TABLE private.billing_checkout_resolution_context
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.guard_billing_checkout_resolution()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_authorized boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.resolved_at IS NOT NULL
      OR NEW.resolution_code IS NOT NULL
      OR NEW.resolved_by IS NOT NULL THEN
      RAISE EXCEPTION 'billing_checkout_resolution_direct_update_forbidden';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.resolved_at IS NOT NULL
    OR OLD.resolution_code IS NOT NULL
    OR OLD.resolved_by IS NOT NULL THEN
    RAISE EXCEPTION 'billing_checkout_resolution_immutable';
  END IF;

  IF NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
    OR NEW.resolution_code IS DISTINCT FROM OLD.resolution_code
    OR NEW.resolved_by IS DISTINCT FROM OLD.resolved_by THEN
    DELETE FROM private.billing_checkout_resolution_context
    WHERE backend_pid = pg_backend_pid()
      AND transaction_id = txid_current()
      AND intent_id = NEW.id
    RETURNING true INTO v_authorized;

    IF NOT COALESCE(v_authorized, false) THEN
      RAISE EXCEPTION 'billing_checkout_resolution_direct_update_forbidden';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION private.guard_billing_checkout_resolution() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.guard_billing_checkout_resolution()
  FROM PUBLIC, anon, authenticated, service_role;


CREATE OR REPLACE FUNCTION private.resolve_billing_checkout_intent(
  p_intent_id uuid,
  p_outcome text,
  p_resolution_code text,
  p_operator_reference text
) RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_intent billing.checkout_intents%ROWTYPE;
  v_outcome text := btrim(p_outcome);
  v_resolution_code text := btrim(p_resolution_code);
  v_operator_reference text := btrim(p_operator_reference);
  v_final_status text;
BEGIN
  IF p_outcome IS NULL OR v_outcome NOT IN ('canceled', 'failed') THEN
    RAISE EXCEPTION 'billing_checkout_outcome_invalid';
  END IF;
  IF NULLIF(v_resolution_code, '') IS NULL
    OR char_length(v_resolution_code) > 100 THEN
    RAISE EXCEPTION 'billing_checkout_resolution_code_invalid';
  END IF;
  IF NULLIF(v_operator_reference, '') IS NULL
    OR char_length(v_operator_reference) > 120 THEN
    RAISE EXCEPTION 'billing_checkout_operator_reference_invalid';
  END IF;

  SELECT *
  INTO v_intent
  FROM billing.checkout_intents
  WHERE id = p_intent_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_checkout_intent_not_found';
  END IF;
  IF v_intent.external_subscription_id IS NOT NULL THEN
    RAISE EXCEPTION 'billing_checkout_remote_requires_convergence';
  END IF;
  IF NOT (
    v_intent.status = 'needs_review'
    OR (
      v_intent.status = 'pending'
      AND v_intent.lease_expires_at IS NOT NULL
      AND v_intent.lease_expires_at <= now()
    )
  ) THEN
    RAISE EXCEPTION 'billing_checkout_intent_not_resolvable';
  END IF;

  INSERT INTO private.billing_checkout_resolution_context (
    backend_pid,
    transaction_id,
    intent_id
  ) VALUES (
    pg_backend_pid(),
    txid_current(),
    v_intent.id
  );

  UPDATE billing.checkout_intents
  SET status = v_outcome,
      resolved_at = now(),
      resolution_code = v_resolution_code,
      resolved_by = v_operator_reference
  WHERE id = v_intent.id
  RETURNING status INTO v_final_status;

  RETURN v_final_status;
END;
$$;

ALTER FUNCTION private.resolve_billing_checkout_intent(uuid, text, text, text)
  OWNER TO postgres;

COMMENT ON FUNCTION private.resolve_billing_checkout_intent(uuid, text, text, text) IS
  'Separately authorized operator action that closes a provider-reviewed local checkout intent while preserving immutable resolution evidence.';

REVOKE ALL ON FUNCTION private.resolve_billing_checkout_intent(uuid, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;



-- Plan 012.1: private helpers are not executable through inherited PUBLIC ACLs.
REVOKE EXECUTE ON FUNCTION private.apply_updated_at_trigger(regclass) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.deny_mutation() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.get_user_role(uuid, uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.handle_new_profile() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.handle_new_user() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.rls_auto_enable() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.set_updated_at() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.user_is_member(uuid, uuid) FROM PUBLIC;

-- Existing Storage policies also evaluate get_user_role for anonymous reads.
-- Keep their deny-by-RLS behavior without granting anon USAGE on private.
GRANT EXECUTE ON FUNCTION private.get_user_role(uuid, uuid) TO anon, authenticated;
-- Domain RLS and Realtime presence require user_is_member as authenticated only.
GRANT EXECUTE ON FUNCTION private.user_is_member(uuid, uuid) TO authenticated;
-- Required to resolve the RLS helpers; it does not grant access to private tables.
GRANT USAGE ON SCHEMA private TO authenticated;


-- Plan 012.4 canonical navigation policy (separate from webhook transport).
CREATE OR REPLACE FUNCTION private.is_safe_navigation_link(p_link text)
RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_authority text;
  v_host text;
  v_port text;
  v_path text;
BEGIN
  IF p_link IS NULL THEN RETURN true; END IF;
  IF length(p_link) NOT BETWEEN 1 AND 2000
    OR p_link ~ '[^!-~]' OR position(chr(92) IN p_link) > 0
    OR p_link ~ '%([^0-9A-Fa-f]|[0-9A-Fa-f]([^0-9A-Fa-f]|$)|$)'
  THEN RETURN false; END IF;

  IF left(p_link, 1) = '/' AND left(p_link, 2) <> '//' THEN
    v_path := split_part(split_part(p_link, '?', 1), '#', 1);
  ELSIF p_link LIKE 'https://%' THEN
    v_authority := substring(p_link FROM '^https://([^/?#]+)');
    v_path := substring(p_link FROM '^https://[^/?#]+(/[^?#]*)');
    IF v_authority IS NULL OR v_path IS NULL THEN RETURN false; END IF;
    IF left(v_authority, 1) = '[' THEN
      v_host := substring(v_authority FROM '^\[([0-9a-f:]+)\]');
      IF v_host IS NULL THEN RETURN false; END IF;
      IF family(v_host::inet) <> 6 THEN RETURN false; END IF;
      v_port := substring(v_authority FROM '^\[[0-9a-f:]+\](.*)$');
      IF v_port <> '' AND v_port !~ '^:[0-9]+$' THEN RETURN false; END IF;
      v_port := nullif(substr(v_port, 2), '');
    ELSE
      -- WHATWG permits ASCII punctuation in hostnames beyond DNS labels.
      -- Credentials and host delimiters are excluded here, not in the path.
      v_host := split_part(v_authority, ':', 1);
      IF v_host !~ '^[a-z0-9.!"$&''()*+,;=_`{}~-]+$' THEN RETURN false; END IF;
      IF position(':' IN v_authority) > 0 THEN
        v_port := substring(v_authority FROM ':([0-9]+)$');
        IF v_port IS NULL OR v_authority <> v_host || ':' || v_port THEN RETURN false; END IF;
      END IF;
    END IF;
    IF v_port IS NOT NULL AND (
      length(v_port) > 5 OR v_port::integer > 65535
      OR (length(v_port) > 1 AND left(v_port, 1) = '0') OR v_port = '443'
    ) THEN RETURN false; END IF;
  ELSE
    RETURN false;
  END IF;

  -- Check the path only: dots, slashes and @ in query/fragment are harmless.
  IF v_path ~* '(^|/)(\.|%2e){1,2}(/|$)' THEN RETURN false; END IF;
  RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION private.is_safe_navigation_link(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.is_safe_navigation_link(text) TO authenticated, service_role;
COMMENT ON FUNCTION private.is_safe_navigation_link(text) IS
  'Pure invoker navigation validator for canonical TS href output: NULL, single-slash internal paths or absolute HTTPS; no credentials, controls, backslashes, malformed percent escapes or path dot segments. Not a transport/SSRF policy or WHATWG normalizer.';

CREATE TABLE private.saml_organization_providers (
  provider_id uuid PRIMARY KEY,
  account_id uuid NOT NULL UNIQUE REFERENCES public.accounts(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false
);

ALTER TABLE private.saml_organization_providers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.saml_organization_providers FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.is_saml_user(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = p_user_id AND is_sso_user AND deleted_at IS NULL
  );
$$;

CREATE FUNCTION private.saml_team_for_user(p_user_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN count(DISTINCT p.account_id) = 1 THEN (array_agg(DISTINCT p.account_id))[1] END
  FROM auth.users u
  JOIN auth.identities i ON i.user_id = u.id
  JOIN private.saml_organization_providers p ON i.provider = 'sso:' || p.provider_id::text
  JOIN public.accounts a ON a.id = p.account_id AND a.type = 'team' AND a.deleted_at IS NULL
  WHERE u.id = p_user_id AND u.is_sso_user AND u.deleted_at IS NULL
    AND u.email_confirmed_at IS NOT NULL AND p.enabled;
$$;

CREATE FUNCTION private.guard_saml_team_creation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.type = 'team' AND private.is_saml_user(NEW.created_by) THEN
    RAISE EXCEPTION 'saml_team_creation_disabled' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION private.guard_saml_membership() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT private.is_saml_user(NEW.user_id) OR NEW.account_id = NEW.user_id THEN
    RETURN NEW;
  END IF;

  IF NEW.account_id IS DISTINCT FROM private.saml_team_for_user(NEW.user_id) THEN
    RAISE EXCEPTION 'saml_tenant_mismatch' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.invitations i
    JOIN auth.users u ON u.id = NEW.user_id
    WHERE i.account_id = NEW.account_id AND i.role = NEW.role
      AND i.status = 'pending' AND i.expires_at > clock_timestamp()
      AND lower(btrim(i.email)) = lower(btrim(u.email))
  ) THEN
    RAISE EXCEPTION 'saml_admission_required' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.is_saml_user(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.saml_team_for_user(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_saml_team_creation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.guard_saml_membership() FROM PUBLIC, anon, authenticated, service_role;

-- O2.8 F14: per-session device name and approximate city (mirror of 20261216120000).
CREATE TABLE IF NOT EXISTS private.session_details (
  session_id uuid PRIMARY KEY REFERENCES auth.sessions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  device_name text CHECK (device_name IS NULL OR char_length(device_name) BETWEEN 1 AND 60),
  city text CHECK (city IS NULL OR char_length(city) BETWEEN 1 AND 100),
  country text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS session_details_user_id_idx ON private.session_details (user_id);

ALTER TABLE private.session_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.session_details FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE private.session_details IS
  'Device name chosen by the user and approximate city (from the hosting provider IP geolocation) per auth session. Only reachable through SECURITY DEFINER RPCs scoped to auth.uid().';

CREATE OR REPLACE FUNCTION private.sync_profile_locale_to_auth() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE auth.users
  SET raw_user_meta_data =
    COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('app_locale', NEW.locale)
  WHERE id = NEW.id
    AND raw_user_meta_data ->> 'app_locale' IS DISTINCT FROM NEW.locale;
  RETURN NULL;
END;
$$;

ALTER FUNCTION private.sync_profile_locale_to_auth() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.sync_profile_locale_to_auth() FROM PUBLIC;

COMMENT ON FUNCTION private.sync_profile_locale_to_auth() IS
  'Copies profiles.locale to raw_user_meta_data.app_locale, where the Auth email templates read it. Display only: the user can edit that metadata.';
