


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


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE TYPE "public"."account_type" AS ENUM (
    'personal',
    'team'
);


ALTER TYPE "public"."account_type" OWNER TO "postgres";


CREATE TYPE "public"."invitation_status" AS ENUM (
    'pending',
    'accepted',
    'revoked',
    'expired'
);


ALTER TYPE "public"."invitation_status" OWNER TO "postgres";


CREATE TYPE "public"."membership_role" AS ENUM (
    'owner',
    'admin',
    'member',
    'viewer'
);


ALTER TYPE "public"."membership_role" OWNER TO "postgres";


CREATE TYPE "public"."project_status" AS ENUM (
    'active',
    'paused',
    'draft'
);


ALTER TYPE "public"."project_status" OWNER TO "postgres";


CREATE TYPE "public"."project_type" AS ENUM (
    'docs',
    'automation',
    'agent'
);


ALTER TYPE "public"."project_type" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."accept_invitation"("p_token" "text") RETURNS TABLE("account_id" "uuid", "invited_by" "uuid")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_invitation public.invitations%ROWTYPE;
  v_user_id    uuid := (SELECT auth.uid());
  v_token_hash text;
  v_account_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  -- Hashear el token recibido antes de buscar (nunca comparar plaintext)
  v_token_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');

  -- Preliminary lookup locates the account; it grants no authorization.
  SELECT i.account_id INTO v_account_id FROM public.invitations i WHERE i.token_hash=v_token_hash;
  PERFORM 1 FROM public.accounts WHERE id=v_account_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or expired invitation'; END IF;
  SELECT * INTO v_invitation FROM public.invitations
  WHERE token_hash=v_token_hash AND status='pending' AND expires_at>clock_timestamp()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or expired invitation';
  END IF;

  IF lower(btrim((SELECT email FROM auth.users WHERE id = v_user_id)))
     IS DISTINCT FROM lower(btrim(v_invitation.email)) THEN
    RAISE EXCEPTION 'Invalid or expired invitation';
  END IF;

  IF NOT EXISTS(SELECT 1 FROM public.accounts_memberships m WHERE m.account_id=v_account_id AND m.user_id=v_user_id)
     AND NOT private.within_plan_limit(v_account_id,'seats_max',
       (SELECT count(*) FROM public.accounts_memberships m WHERE m.account_id=v_account_id)) THEN
    RAISE EXCEPTION 'seat_limit_reached';
  END IF;

  INSERT INTO public.accounts_memberships (account_id, user_id, role, invited_by)
  VALUES (v_invitation.account_id, v_user_id, v_invitation.role, v_invitation.invited_by)
  ON CONFLICT DO NOTHING;

  UPDATE public.invitations
  SET status = 'accepted', updated_at = now()
  WHERE id = v_invitation.id;

  -- Plan 009: entrar al team al que te invitaron es el resultado esperado del
  -- flujo. Antes dependía del fallback del hook JWT, así que ocurría o no
  -- según si el usuario había hecho switch_account() alguna vez.
  UPDATE public.profiles
  SET active_account_id = v_invitation.account_id,
      organization_entry_state = CASE organization_entry_state WHEN 'pending' THEN 'ready' ELSE organization_entry_state END
  WHERE id = v_user_id;

  RETURN QUERY SELECT v_invitation.account_id, v_invitation.invited_by;
END;
$$;


ALTER FUNCTION "public"."accept_invitation"("p_token" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."accept_invitation"("p_token" "text") IS 'Accepts an invitation by token, creates the membership and switches the caller''s active account to that team. Returns the inviter''s user id (nullable) so the caller can notify them. Callers must call supabase.auth.refreshSession() afterward for the JWT to pick up the new active account. SECURITY DEFINER: mutates invitations+memberships (direct write revoked). Uses auth.uid().';



CREATE OR REPLACE FUNCTION "public"."check_request"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_headers json    := current_setting('request.headers', true)::json;
  v_method  text    := current_setting('request.method', true);
  v_xff     text;
  v_ip_str  text;
  v_ip      inet;
  v_window  timestamptz;
  v_total   integer;
  v_now     timestamptz;
BEGIN
  -- Closed by default: a new table or RPC is protected without being listed.
  -- The exceptions must work before the code is entered.
  IF NOT private.session_meets_mfa()
     AND COALESCE(current_setting('request.path', true), '') NOT IN (
       '/rpc/begin_mfa_recovery',
       '/rpc/end_impersonation_session',
       '/rpc/get_active_plans',
       '/rpc/saml_admission_status'
     ) THEN
    RAISE SQLSTATE 'PGRST' USING
      message = json_build_object(
        'code',    '42501',
        'message', 'mfa_required')::text,
      detail = json_build_object(
        'status',      403,
        'status_text', 'Forbidden',
        'headers',     json_build_object())::text;
  END IF;

  -- Reads do reach this hook; only writes consume the per-IP budget.
  IF v_method IN ('GET', 'HEAD') OR v_method IS NULL THEN
    RETURN;
  END IF;

  -- The durable admission RPC has its own IP/account budgets. Exempt only the
  -- authenticated backend POST, never all service-role traffic.
  IF v_method = 'POST'
     AND current_setting('request.path', true) = '/rpc/admit_account_api_request'
     AND (current_setting('request.jwt.claims', true)::jsonb ->> 'role') = 'service_role' THEN
    RETURN;
  END IF;

  -- 1. Cloudflare's un-spoofable client IP (single value, set by the edge).
  v_ip_str := v_headers ->> 'cf-connecting-ip';

  -- 2. Fall back to the LAST X-Forwarded-For hop (added by the closest trusted
  --    proxy — the client can prepend entries but cannot control the tail).
  IF v_ip_str IS NULL OR v_ip_str = '' THEN
    v_xff := v_headers ->> 'x-forwarded-for';
    IF v_xff IS NOT NULL AND v_xff <> '' THEN
      v_ip_str := trim(split_part(v_xff, ',', array_length(string_to_array(v_xff, ','), 1)));
    END IF;
  END IF;

  -- No trustworthy IP (local dev without a proxy) → exempt.
  IF v_ip_str IS NULL OR v_ip_str = '' THEN
    RETURN;
  END IF;

  -- Parse defensively; a malformed header must not error out the request.
  BEGIN
    v_ip := trim(v_ip_str)::inet;
  EXCEPTION WHEN OTHERS THEN
    RETURN;
  END;

  -- Local/CI Supabase stacks route through Kong even without Cloudflare in
  -- front, and Kong sets X-Forwarded-For to the connecting Docker-network
  -- peer — private/loopback ranges can never reach here from real internet
  -- traffic, so exempting them preserves the original "local dev is exempt"
  -- intent without weakening production enforcement.
  IF v_ip <<= '10.0.0.0/8'::inet
     OR v_ip <<= '172.16.0.0/12'::inet
     OR v_ip <<= '192.168.0.0/16'::inet
     OR v_ip <<= '127.0.0.0/8'::inet
     OR v_ip = '::1'::inet THEN
    RETURN;
  END IF;

  -- A single lock spans all minute buckets for this IP, including rollover.
  PERFORM pg_advisory_xact_lock(12012301, hashtext(host(v_ip)));
  v_now := clock_timestamp();
  v_window := date_trunc('minute', v_now);

  BEGIN
    INSERT INTO private.rate_limit_counters (ip, window_start, count)
    VALUES (v_ip, v_window, 1)
    ON CONFLICT (ip, window_start)
    DO UPDATE SET count = private.rate_limit_counters.count + 1;
  EXCEPTION WHEN read_only_sql_transaction THEN
    RETURN;
  END;

  SELECT COALESCE(SUM(count), 0) INTO v_total
  FROM private.rate_limit_counters
  WHERE ip = v_ip
    AND window_start >= date_trunc('minute', v_now) - INTERVAL '4 minutes';

  IF v_total > 100 THEN
    RAISE SQLSTATE 'PGRST' USING
      message = json_build_object(
        'code',    '429',
        'message', 'Too many requests',
        'hint',    'Maximum 100 write requests per 5 minutes per IP')::text,
      detail = json_build_object(
        'status',      429,
        'status_text', 'Too Many Requests',
        'headers',     json_build_object())::text;
  END IF;
END;
$$;


ALTER FUNCTION "public"."check_request"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."check_request"() IS 'Hook db_pre_request registrado en el rol authenticator. Corre en cada petición de la Data API, no en Storage ni Realtime. Primero rechaza con 403 mfa_required a quien tiene un factor verificado y no llegó a aal2, salvo cuatro RPC. Después limita POST/PUT/PATCH/DELETE a 100 peticiones por IP en 5 minutos; GET/HEAD no consumen ese límite. IP resuelta desde CF-Connecting-IP (Cloudflare, no falsificable) o, si falta, desde el último hop de X-Forwarded-For. Umbral ajustable en producción según la carga real.';



CREATE OR REPLACE FUNCTION "public"."consume_recovery_code"("p_code" "text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_hash    TEXT;
  v_id      UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  v_hash := encode(extensions.digest(upper(trim(p_code)), 'sha256'), 'hex');

  UPDATE public.auth_recovery_codes
     SET used_at = now()
   WHERE user_id = v_user_id
     AND code_hash = v_hash
     AND used_at IS NULL
   RETURNING id INTO v_id;

  RETURN v_id IS NOT NULL;
END;
$$;


ALTER FUNCTION "public"."consume_recovery_code"("p_code" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."count_unused_recovery_codes"() RETURNS integer
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_count   INT;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT count(*)::int INTO v_count
    FROM public.auth_recovery_codes
   WHERE user_id = v_user_id AND used_at IS NULL;

  RETURN v_count;
END;
$$;


ALTER FUNCTION "public"."count_unused_recovery_codes"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."custom_access_token_hook"("event" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_user_id    uuid := (event ->> 'user_id')::uuid;
  v_account_id uuid;
  v_role       text;
  v_has_mfa    boolean;
  v_onboarding_completed boolean;
  v_entry_state text;
  v_imp_admin  uuid;
  v_imp_exp    timestamptz;
  v_claims     jsonb := event -> 'claims';
  v_app_meta   jsonb := COALESCE(v_claims -> 'app_metadata', '{}'::jsonb);
BEGIN
  -- Bloque 1: preferir la preferencia persistida del usuario (switch_account),
  -- solo si sigue siendo una membership válida (no la dejó, no se borró).
  SELECT m.account_id, m.role::text
  INTO v_account_id, v_role
  FROM public.profiles p
  JOIN public.accounts_memberships m
    ON m.account_id = p.active_account_id AND m.user_id = p.id
  WHERE p.id = v_user_id;

  -- Fallback: comportamiento original (membership más reciente).
  IF v_account_id IS NULL THEN
    SELECT m.account_id, m.role::text
    INTO v_account_id, v_role
    FROM public.accounts_memberships m
    WHERE m.user_id = v_user_id
    -- Secondary sort by account_id DESC ensures deterministic results when timestamps are identical (e.g. in same-transaction pgTAP tests)
    ORDER BY m.created_at DESC, m.account_id DESC
    LIMIT 1;
  END IF;

  IF v_account_id IS NOT NULL THEN
    v_app_meta := v_app_meta
      || jsonb_build_object('account_id', v_account_id)
      || jsonb_build_object('role', v_role);
  END IF;

  -- Does the user have at least one verified MFA factor? The edge guard uses
  -- this to force aal2 before granting access to protected routes.
  SELECT EXISTS (
    SELECT 1
    FROM auth.mfa_factors f
    WHERE f.user_id = v_user_id
      AND f.status = 'verified'
  ) INTO v_has_mfa;

  v_app_meta := v_app_meta || jsonb_build_object('mfa_enrolled', v_has_mfa);

  -- F3-C4: onboarding gate — el edge guard fuerza el wizard mientras esté en false.
  -- COALESCE fail-open: si no hay fila de profile, nunca trabar a nadie fuera de /dashboard.
  SELECT p.onboarding_completed, p.organization_entry_state INTO v_onboarding_completed, v_entry_state
  FROM public.profiles p WHERE p.id = v_user_id;

  v_app_meta := v_app_meta || jsonb_build_object(
    'onboarding_completed', COALESCE(v_onboarding_completed, true),
    'organization_entry_state', COALESCE(v_entry_state, 'legacy')
  );

  -- F3-C1: mirror platform_admins membership into the JWT so the edge proxy
  -- can gate /dashboard/admin without a DB round trip. Every RPC still
  -- re-checks private.is_platform_admin() against the table directly.
  v_app_meta := v_app_meta || jsonb_build_object(
    'is_platform_admin', private.is_platform_admin(v_user_id)
  );

  -- F3-C2: si hay una sesión de impersonation activa DONDE este usuario es
  -- el target, mintear quién lo está impersonando y hasta cuándo. El edge
  -- (middleware.ts) usa esto para el banner y el cap de 30 min; ningún RPC
  -- confía en esto para autorización (RLS ve auth.uid() real, siempre).
  SELECT admin_id, expires_at
  INTO v_imp_admin, v_imp_exp
  FROM public.impersonation_sessions
  WHERE target_user_id = v_user_id AND ended_at IS NULL
  LIMIT 1;

  IF v_imp_admin IS NOT NULL THEN
    v_app_meta := v_app_meta
      || jsonb_build_object('impersonated_by', v_imp_admin)
      || jsonb_build_object('impersonation_expires_at', v_imp_exp);
  END IF;

  v_claims := jsonb_set(v_claims, '{app_metadata}', v_app_meta, true);
  RETURN jsonb_set(event, '{claims}', v_claims, true);
END;
$$;


ALTER FUNCTION "public"."custom_access_token_hook"("event" "jsonb") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") IS 'Supabase Auth custom_access_token hook. Writes app_metadata.account_id + app_metadata.role from the user''s default membership, app_metadata.mfa_enrolled (true when a verified MFA factor exists), app_metadata.onboarding_completed (F3-C4, mirrors public.profiles.onboarding_completed, fail-open true), app_metadata.is_platform_admin (F3-C1, mirrors public.platform_admins), and app_metadata.impersonated_by/impersonation_expires_at when the user is currently being impersonated (F3-C2). SECURITY DEFINER.';



CREATE OR REPLACE FUNCTION "public"."generate_recovery_codes"() RETURNS "text"[]
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_user_id  UUID := (SELECT auth.uid());
  v_alphabet TEXT := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_codes    TEXT[] := ARRAY[]::TEXT[];
  v_code     TEXT;
  v_part1    TEXT;
  v_part2    TEXT;
  v_byte     INT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  PERFORM 1 FROM auth.users WHERE id = v_user_id FOR UPDATE;

  IF coalesce(auth.jwt()->>'aal', '') <> 'aal2' OR NOT EXISTS (
    SELECT 1 FROM auth.mfa_factors WHERE user_id = v_user_id AND status = 'verified' AND factor_type = 'totp'
  ) THEN
    RAISE EXCEPTION 'mfa_required';
  END IF;

  IF EXISTS (SELECT 1 FROM public.auth_recovery_codes WHERE user_id = v_user_id
    AND recovery_factor_ids IS NOT NULL AND recovery_completed_at IS NULL
    AND used_at >= now() - interval '15 minutes') THEN
    RAISE EXCEPTION 'mfa_recovery_in_progress';
  END IF;

  DELETE FROM public.auth_recovery_codes WHERE user_id = v_user_id
    AND (recovery_factor_ids IS NULL OR recovery_completed_at IS NOT NULL);

  FOR i IN 1..10 LOOP
    v_part1 := '';
    v_part2 := '';
    FOR j IN 1..4 LOOP
      v_byte := get_byte(extensions.gen_random_bytes(1), 0) % length(v_alphabet);
      v_part1 := v_part1 || substr(v_alphabet, v_byte + 1, 1);
      v_byte := get_byte(extensions.gen_random_bytes(1), 0) % length(v_alphabet);
      v_part2 := v_part2 || substr(v_alphabet, v_byte + 1, 1);
    END LOOP;
    v_code := v_part1 || '-' || v_part2;

    INSERT INTO public.auth_recovery_codes (user_id, code_hash)
    VALUES (
      v_user_id,
      encode(extensions.digest(v_code, 'sha256'), 'hex')
    );

    v_codes := v_codes || v_code;
  END LOOP;

  RETURN v_codes;
END;
$$;


ALTER FUNCTION "public"."generate_recovery_codes"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_account_subscription"("p_account_id" "uuid") RETURNS TABLE("plan_name" "text", "plan_slug" "text", "status" "billing"."subscription_status", "current_period_end" timestamp with time zone, "cancel_at_period_end" boolean, "features" "jsonb")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  IF NOT private.user_is_member(p_account_id, (SELECT auth.uid())) THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;

  RETURN QUERY
    SELECT p.name, p.slug, s.status, s.current_period_end, s.cancel_at_period_end, p.features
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
END;
$$;


ALTER FUNCTION "public"."get_account_subscription"("p_account_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."get_account_subscription"("p_account_id" "uuid") IS 'Returns the current subscription summary for an account the user belongs to, including canceled access through a verified future period end.';



CREATE OR REPLACE FUNCTION "public"."get_active_plans"() RETURNS TABLE("slug" "text", "name" "text", "description" "text", "interval" "billing"."plan_interval", "price" integer, "currency" character, "trial_days" integer, "features" "jsonb", "limits" "jsonb")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT slug, name, description, "interval", price, currency, trial_days, features, limits
  FROM billing.plans
  WHERE is_active = true
  ORDER BY sort_order ASC;
$$;


ALTER FUNCTION "public"."get_active_plans"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."get_active_plans"() IS 'Public pricing endpoint. SECURITY DEFINER so anon can read plans without exposing the billing.plans table. Intentional exposure to anon+authenticated.';


CREATE OR REPLACE FUNCTION "public"."get_account_entitlements"("p_account_id" "uuid") RETURNS TABLE("plan_slug" "text", "features" "jsonb", "limits" "jsonb")
    LANGUAGE "plpgsql" VOLATILE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  IF NOT private.user_is_member(p_account_id, (SELECT auth.uid())) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT r.slug, r.features, r.limits
  FROM private.get_account_plan_row(p_account_id) r;
END;
$$;


ALTER FUNCTION "public"."get_account_entitlements"("p_account_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."get_account_entitlements"("p_account_id" "uuid") IS 'Features+limits del plan efectivo de la cuenta (F2-2A-core). Fallback a Free sin suscripción. Callable por cualquier miembro: gobierna uso, no administración. Delega en private.get_account_plan_row (3H-1.5).';


CREATE OR REPLACE FUNCTION "public"."get_billing_overview"("p_account_id" "uuid") RETURNS TABLE("plan_slug" "text", "plan_name" "text", "plan_interval" "billing"."plan_interval", "status" "billing"."subscription_status", "current_period_end" timestamp with time zone, "cancel_at_period_end" boolean, "trial_end" timestamp with time zone, "provider" "text", "external_subscription_id" "text", "pending_plan_slug" "text", "pending_plan_name" "text")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  PERFORM private.assert_account_admin(p_account_id);
  RETURN QUERY
  SELECT p.slug, p.name, p."interval", s.status, s.current_period_end,
         s.cancel_at_period_end, s.trial_end, s.provider, s.external_subscription_id,
         pending.slug, pending.name
  FROM billing.subscriptions s
  JOIN billing.customers c ON c.id = s.customer_id
  JOIN billing.plans p ON p.id = s.plan_id
  LEFT JOIN billing.plans pending ON pending.id = s.pending_plan_id
  WHERE c.account_id = p_account_id
    AND (
      s.status IN ('active', 'trialing', 'past_due', 'paused')
      OR (
        s.status = 'canceled'
        AND s.current_period_end IS NOT NULL
        AND s.current_period_end > now()
      )
    )
  -- Paid access first, then subscriptions that can still charge, then canceled ones.
  ORDER BY
    CASE
      WHEN s.status IN ('active', 'trialing') THEN 0
      WHEN s.status IN ('past_due', 'paused') THEN 1
      ELSE 2
    END,
    s.created_at DESC
  LIMIT 1;
END;
$$;


ALTER FUNCTION "public"."get_billing_overview"("p_account_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."get_billing_overview"("p_account_id" "uuid") IS 'Owner/admin billing summary: provider identity, scheduled plan change, canceled access through a verified future period end, and past_due/paused subscriptions, which grant no access but can still charge.';


CREATE OR REPLACE FUNCTION "public"."get_billing_payment_health"("p_account_id" "uuid") RETURNS TABLE("state" "text", "last_attempt_at" timestamp with time zone, "last_failure_code" "text")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  PERFORM private.assert_account_admin(p_account_id);

  RETURN QUERY
  WITH current_subscription AS (
    SELECT subscription.id, subscription.provider
    FROM billing.subscriptions AS subscription
    INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
    WHERE customer.account_id = p_account_id
      AND customer.provider = 'mercadopago'
      AND subscription.provider = 'mercadopago'
      -- The same subscription that get_billing_overview() shows.
      AND (
        subscription.status IN ('active', 'trialing', 'past_due', 'paused')
        OR (subscription.status = 'canceled' AND subscription.current_period_end > now())
      )
    ORDER BY CASE
               WHEN subscription.status IN ('active', 'trialing') THEN 0
               WHEN subscription.status IN ('past_due', 'paused') THEN 1
               ELSE 2
             END,
             subscription.created_at DESC,
             subscription.updated_at DESC,
             subscription.id DESC
    LIMIT 1
  ),
  latest_attempt AS (
    SELECT attempt.status, attempt.attempted_at, attempt.failure_code
    FROM billing.payment_attempts AS attempt
    INNER JOIN current_subscription AS subscription
      ON subscription.id = attempt.subscription_id
     AND subscription.provider = attempt.provider
    ORDER BY attempt.attempted_at DESC,
             CASE
               WHEN attempt.status IN ('paid', 'recovered') THEN 1
               ELSE 0
             END DESC,
             attempt.created_at DESC,
             attempt.id DESC
    LIMIT 1
  )
  SELECT
    CASE latest_attempt.status
      WHEN 'failed' THEN 'attention_required'::text
      WHEN 'paid' THEN 'healthy'::text
      WHEN 'recovered' THEN 'healthy'::text
      ELSE 'unknown'::text
    END,
    latest_attempt.attempted_at,
    CASE
      WHEN latest_attempt.status = 'failed'
        THEN left(NULLIF(btrim(latest_attempt.failure_code), ''), 100)
      ELSE NULL::text
    END
  FROM (VALUES (true)) AS singleton(present)
  LEFT JOIN latest_attempt ON singleton.present;
END;
$$;


ALTER FUNCTION "public"."get_billing_payment_health"("p_account_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."get_billing_payment_health"("p_account_id" "uuid") IS 'Owner/admin payment-health signal derived from the latest Mercado Pago attempt. Returns exactly one bounded row and never exposes provider metadata or messages.';


CREATE OR REPLACE FUNCTION "public"."broadcast_alert_email"("p_subject" "text", "p_body" "text") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_count integer := 0;
  v_row record;
BEGIN
  PERFORM private.assert_platform_admin();

  IF p_subject IS NULL OR length(trim(p_subject)) = 0 THEN
    RAISE EXCEPTION 'subject_required';
  END IF;
  IF p_body IS NULL OR length(trim(p_body)) = 0 THEN
    RAISE EXCEPTION 'body_required';
  END IF;

  FOR v_row IN
    SELECT am.account_id, u.email
    FROM public.accounts_memberships am
    JOIN auth.users u ON u.id = am.user_id
    WHERE am.role = 'owner'
  LOOP
    PERFORM pgmq.send('email_queue', jsonb_build_object(
      'accountId', v_row.account_id,
      'email', v_row.email,
      'subject', p_subject,
      'body', p_body
    ));
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;


ALTER FUNCTION "public"."broadcast_alert_email"("p_subject" "text", "p_body" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."broadcast_alert_email"("p_subject" "text", "p_body" "text") IS 'Encola un email de alerta en pgmq.email_queue para cada owner de cuenta (F2-2F). Gateado a platform_admin (F3-C6).';


CREATE OR REPLACE FUNCTION "public"."list_account_invoices"("p_account_id" "uuid", "p_limit" integer DEFAULT 10, "p_cursor_created_at" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_cursor_id" "uuid" DEFAULT NULL::"uuid") RETURNS TABLE("id" "uuid", "number" "text", "status" "billing"."invoice_status", "currency" character, "total" integer, "amount_paid" integer, "hosted_url" "text", "pdf_url" "text", "created_at" timestamp with time zone, "payment_reference" "text")
    LANGUAGE "plpgsql" VOLATILE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'invalid_limit';
  END IF;
  PERFORM private.assert_account_admin(p_account_id);
  RETURN QUERY
  SELECT i.id, i.number, i.status, i.currency, i.total, i.amount_paid,
         i.hosted_url, i.pdf_url, i.created_at,
         (
           SELECT attempt.external_payment_id
           FROM billing.payment_attempts AS attempt
           WHERE attempt.invoice_id = i.id
             AND attempt.status IN ('paid', 'recovered')
             AND attempt.external_payment_id IS NOT NULL
           ORDER BY attempt.attempted_at DESC, attempt.id DESC
           LIMIT 1
         )
  FROM billing.invoices i
  JOIN billing.customers c ON c.id = i.customer_id
  WHERE c.account_id = p_account_id
    AND (
      p_cursor_created_at IS NULL
      OR i.created_at < p_cursor_created_at
      OR (i.created_at = p_cursor_created_at AND i.id < p_cursor_id)
    )
  ORDER BY i.created_at DESC, i.id DESC
  LIMIT p_limit;
END;
$$;


ALTER FUNCTION "public"."list_account_invoices"("p_account_id" "uuid", "p_limit" integer, "p_cursor_created_at" timestamp with time zone, "p_cursor_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."list_account_invoices"("p_account_id" "uuid", "p_limit" integer, "p_cursor_created_at" timestamp with time zone, "p_cursor_id" "uuid") IS 'Facturas de la cuenta paginadas por keyset, con el número del pago aprobado (owner/admin).';


CREATE OR REPLACE FUNCTION public.apply_subscription_created(
  p_provider                 text,
  p_external_event_id        text,
  p_account_id               uuid,
  p_plan_id                  uuid,
  p_external_subscription_id text,
  p_status                   billing.subscription_status,
  p_current_period_start     timestamptz,
  p_current_period_end       timestamptz,
  p_cancel_at_period_end     boolean,
  p_external_customer_id     text,
  p_payload                  jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id uuid;
BEGIN
  IF NULLIF(btrim(p_provider), '') IS NULL
    OR NULLIF(btrim(p_external_event_id), '') IS NULL
    OR NULLIF(btrim(p_external_subscription_id), '') IS NULL THEN
    RAISE EXCEPTION 'billing_required_provider_event_or_subscription_id_missing';
  END IF;

  INSERT INTO billing.events (
    event_type,
    provider,
    external_event_id,
    payload,
    processed_at
  )
  VALUES (
    'subscription_created',
    p_provider,
    p_external_event_id,
    COALESCE(p_payload, '{}'::jsonb),
    now()
  )
  ON CONFLICT (provider, external_event_id) DO NOTHING;

  IF NOT FOUND THEN
    RETURN 'duplicate';
  END IF;

  INSERT INTO billing.customers (account_id, provider, external_id)
  VALUES (
    p_account_id,
    p_provider,
    NULLIF(btrim(p_external_customer_id), '')
  )
  ON CONFLICT (account_id, provider) DO UPDATE
  SET external_id = COALESCE(EXCLUDED.external_id, billing.customers.external_id),
      updated_at = now()
  RETURNING id INTO v_customer_id;

  INSERT INTO billing.subscriptions (
    customer_id,
    plan_id,
    status,
    current_period_start,
    current_period_end,
    cancel_at_period_end,
    provider,
    external_subscription_id
  )
  VALUES (
    v_customer_id,
    p_plan_id,
    p_status,
    p_current_period_start,
    p_current_period_end,
    p_cancel_at_period_end,
    p_provider,
    p_external_subscription_id
  )
  ON CONFLICT (provider, external_subscription_id)
    WHERE external_subscription_id IS NOT NULL
  DO UPDATE
  SET plan_id = EXCLUDED.plan_id,
      status = EXCLUDED.status,
      current_period_start = CASE
        WHEN EXCLUDED.current_period_start IS NOT NULL
          AND EXCLUDED.current_period_end IS NOT NULL
          AND EXCLUDED.current_period_end > EXCLUDED.current_period_start
          AND (
            billing.subscriptions.current_period_end IS NULL
            OR EXCLUDED.current_period_end > billing.subscriptions.current_period_end
          )
          THEN EXCLUDED.current_period_start
        ELSE billing.subscriptions.current_period_start
      END,
      current_period_end = CASE
        WHEN EXCLUDED.current_period_start IS NOT NULL
          AND EXCLUDED.current_period_end IS NOT NULL
          AND EXCLUDED.current_period_end > EXCLUDED.current_period_start
          AND (
            billing.subscriptions.current_period_end IS NULL
            OR EXCLUDED.current_period_end > billing.subscriptions.current_period_end
          )
          THEN EXCLUDED.current_period_end
        ELSE billing.subscriptions.current_period_end
      END,
      cancel_at_period_end = EXCLUDED.cancel_at_period_end
  WHERE billing.subscriptions.customer_id = EXCLUDED.customer_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  RETURN 'applied';
END;
$$;


ALTER FUNCTION "public"."apply_subscription_created"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_plan_id" "uuid", "p_external_subscription_id" "text", "p_status" "billing"."subscription_status", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_cancel_at_period_end" boolean, "p_external_customer_id" "text", "p_payload" "jsonb") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."apply_subscription_created"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_plan_id" "uuid", "p_external_subscription_id" "text", "p_status" "billing"."subscription_status", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_cancel_at_period_end" boolean, "p_external_customer_id" "text", "p_payload" "jsonb") IS 'Billing Core v2 narrow reducer: applies one resolved subscription-created event atomically and idempotently.';



CREATE OR REPLACE FUNCTION public.apply_invoice_paid(
  p_provider                 text,
  p_external_event_id        text,
  p_account_id               uuid,
  p_external_subscription_id text,
  p_external_invoice_id      text,
  p_external_payment_id      text,
  p_amount_paid              integer,
  p_currency                 char(3),
  p_period_start             timestamptz,
  p_period_end               timestamptz,
  p_paid_at                  timestamptz,
  p_hosted_url               text,
  p_pdf_url                  text,
  p_payload                  jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id     uuid;
  v_subscription_id uuid;
  v_subscription_account_id uuid;
  v_invoice_id      uuid;
BEGIN
  IF NULLIF(btrim(p_provider), '') IS NULL
    OR NULLIF(btrim(p_external_event_id), '') IS NULL
    OR NULLIF(btrim(p_external_subscription_id), '') IS NULL
    OR NULLIF(btrim(p_external_invoice_id), '') IS NULL THEN
    RAISE EXCEPTION 'billing_required_provider_event_subscription_or_invoice_id_missing';
  END IF;

  IF p_amount_paid < 0 THEN
    RAISE EXCEPTION 'billing_invoice_amount_must_be_nonnegative';
  END IF;

  SELECT subscription.id, subscription.customer_id, customer.account_id
  INTO v_subscription_id, v_customer_id, v_subscription_account_id
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer
    ON customer.id = subscription.customer_id
  WHERE subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id;

  IF v_subscription_id IS NULL THEN
    RAISE EXCEPTION 'billing_subscription_not_found';
  END IF;
  IF v_subscription_account_id IS DISTINCT FROM p_account_id THEN
    RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  INSERT INTO billing.events (
    customer_id,
    event_type,
    provider,
    external_event_id,
    payload,
    processed_at
  )
  VALUES (
    v_customer_id,
    'invoice_paid',
    p_provider,
    p_external_event_id,
    COALESCE(p_payload, '{}'::jsonb),
    now()
  )
  ON CONFLICT (provider, external_event_id) DO NOTHING;

  IF NOT FOUND THEN
    RETURN 'duplicate';
  END IF;

  PERFORM billing.assert_event_invoice_identity(p_provider, p_external_invoice_id, v_subscription_id);

  INSERT INTO billing.invoices (
    customer_id,
    subscription_id,
    provider,
    status,
    currency,
    total,
    amount_paid,
    period_start,
    period_end,
    paid_at,
    external_invoice_id,
    hosted_url,
    pdf_url
  )
  VALUES (
    v_customer_id,
    v_subscription_id,
    p_provider,
    'paid',
    p_currency,
    p_amount_paid,
    p_amount_paid,
    p_period_start,
    p_period_end,
    p_paid_at,
    p_external_invoice_id,
    p_hosted_url,
    p_pdf_url
  )
  ON CONFLICT (provider, external_invoice_id)
    WHERE external_invoice_id IS NOT NULL
  DO UPDATE
  SET subscription_id = EXCLUDED.subscription_id,
      status = EXCLUDED.status,
      currency = EXCLUDED.currency,
      total = EXCLUDED.total,
      amount_paid = EXCLUDED.amount_paid,
      period_start = EXCLUDED.period_start,
      period_end = EXCLUDED.period_end,
      paid_at = EXCLUDED.paid_at,
      hosted_url = EXCLUDED.hosted_url,
      pdf_url = EXCLUDED.pdf_url
  WHERE billing.invoices.customer_id = EXCLUDED.customer_id
    AND (billing.invoices.subscription_id IS NULL
      OR billing.invoices.subscription_id = EXCLUDED.subscription_id)
  RETURNING id INTO v_invoice_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_invoice_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  INSERT INTO billing.payment_attempts (
    provider,
    subscription_id,
    invoice_id,
    external_payment_id,
    external_invoice_id,
    status,
    amount,
    currency,
    attempted_at,
    metadata
  )
  VALUES (
    p_provider,
    v_subscription_id,
    v_invoice_id,
    NULLIF(btrim(p_external_payment_id), ''),
    p_external_invoice_id,
    'paid',
    p_amount_paid,
    p_currency,
    p_paid_at,
    COALESCE(p_payload, '{}'::jsonb)
  )
  ON CONFLICT (provider, external_payment_id)
    WHERE external_payment_id IS NOT NULL
  DO UPDATE
  SET invoice_id = EXCLUDED.invoice_id,
      external_invoice_id = EXCLUDED.external_invoice_id,
      status = EXCLUDED.status,
      amount = EXCLUDED.amount,
      currency = EXCLUDED.currency,
      attempted_at = EXCLUDED.attempted_at,
      metadata = EXCLUDED.metadata
  WHERE billing.payment_attempts.subscription_id = EXCLUDED.subscription_id
    AND (billing.payment_attempts.invoice_id IS NULL
      OR EXCLUDED.invoice_id IS NULL
      OR billing.payment_attempts.invoice_id = EXCLUDED.invoice_id)
    AND (billing.payment_attempts.external_invoice_id IS NULL
      OR EXCLUDED.external_invoice_id IS NULL
      OR billing.payment_attempts.external_invoice_id = EXCLUDED.external_invoice_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_payment_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  UPDATE billing.subscriptions AS subscription
  SET current_period_start = CASE
        WHEN p_period_start IS NOT NULL
          AND p_period_end IS NOT NULL
          AND p_period_end > p_period_start
          AND (
            subscription.current_period_end IS NULL
            OR p_period_end > subscription.current_period_end
          )
          THEN p_period_start
        ELSE subscription.current_period_start
      END,
      current_period_end = CASE
        WHEN p_period_start IS NOT NULL
          AND p_period_end IS NOT NULL
          AND p_period_end > p_period_start
          AND (
            subscription.current_period_end IS NULL
            OR p_period_end > subscription.current_period_end
          )
          THEN p_period_end
        ELSE subscription.current_period_end
      END
  WHERE subscription.id = v_subscription_id;

  RETURN 'applied';
END;
$$;


ALTER FUNCTION "public"."apply_invoice_paid"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_external_subscription_id" "text", "p_external_invoice_id" "text", "p_external_payment_id" "text", "p_amount_paid" integer, "p_currency" character(3), "p_period_start" timestamp with time zone, "p_period_end" timestamp with time zone, "p_paid_at" timestamp with time zone, "p_hosted_url" "text", "p_pdf_url" "text", "p_payload" "jsonb") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."apply_invoice_paid"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_external_subscription_id" "text", "p_external_invoice_id" "text", "p_external_payment_id" "text", "p_amount_paid" integer, "p_currency" character(3), "p_period_start" timestamp with time zone, "p_period_end" timestamp with time zone, "p_paid_at" timestamp with time zone, "p_hosted_url" "text", "p_pdf_url" "text", "p_payload" "jsonb") IS 'Billing Core v2 narrow reducer: records one paid invoice and payment attempt, and monotonically advances verified subscription period evidence without changing lifecycle status.';



CREATE OR REPLACE FUNCTION "public"."get_my_account_id"() RETURNS "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT account_id
  FROM public.accounts_memberships
  WHERE user_id = (SELECT auth.uid())
  ORDER BY created_at DESC
  LIMIT 1;
$$;


ALTER FUNCTION "public"."get_my_account_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_account_role"("p_account_id" "uuid") RETURNS "public"."membership_role"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  RETURN private.get_user_role(p_account_id, (SELECT auth.uid()));
END;
$$;


ALTER FUNCTION "public"."get_my_account_role"("p_account_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_accounts"() RETURNS TABLE("account_id" "uuid", "name" "text", "slug" "text", "type" "public"."account_type", "logo_url" "text", "role" "public"."membership_role", "website" "text", "country" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  SELECT a.id, a.name, a.slug, a.type, a.logo_url, m.role, a.website, a.country
  FROM public.accounts a
  JOIN public.accounts_memberships m ON m.account_id = a.id
  WHERE m.user_id = (SELECT auth.uid())
    AND a.deleted_at IS NULL;
$$;


ALTER FUNCTION "public"."get_my_accounts"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."get_my_accounts"() IS 'Returns accounts the current user belongs to. SECURITY DEFINER: reads accounts_memberships (direct SELECT revoked). Uses auth.uid() internally.';


CREATE OR REPLACE FUNCTION "public"."set_account_logo"("p_account_id" "uuid", "p_path" "text" DEFAULT NULL::"text") RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  PERFORM private.assert_account_admin(p_account_id);

  UPDATE public.accounts
  SET logo_url = p_path
  WHERE id = p_account_id;
END;
$$;


ALTER FUNCTION "public"."set_account_logo"("p_account_id" "uuid", "p_path" "text") OWNER TO "postgres";

COMMENT ON FUNCTION "public"."set_account_logo"("p_account_id" "uuid", "p_path" "text") IS 'Setea (o quita, omitiendo p_path) el logo_url de la cuenta. Owner/admin únicamente vía private.assert_account_admin (F3-3H-2).';



CREATE OR REPLACE FUNCTION "public"."rename_account"("p_account_id" "uuid", "p_name" "text") RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  PERFORM private.assert_account_admin(p_account_id);

  UPDATE public.accounts
  SET name = p_name, updated_at = now()
  WHERE id = p_account_id;
END;
$$;


ALTER FUNCTION "public"."rename_account"("p_account_id" "uuid", "p_name" "text") OWNER TO "postgres";

COMMENT ON FUNCTION "public"."rename_account"("p_account_id" "uuid", "p_name" "text") IS 'Renombra la cuenta. Owner/admin únicamente vía private.assert_account_admin (F3-C4).';



CREATE FUNCTION public.update_account_info(
  p_account_id uuid,
  p_name text,
  p_website text DEFAULT NULL,
  p_country text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.assert_account_admin(p_account_id);

  IF btrim(p_name) = '' OR char_length(p_name) > 100 THEN
    RAISE EXCEPTION 'invalid_name';
  END IF;

  UPDATE public.accounts
  SET name = p_name,
      website = NULLIF(btrim(p_website), ''),
      country = NULLIF(btrim(p_country), ''),
      updated_at = now()
  WHERE id = p_account_id;
END;
$$;

ALTER FUNCTION public.update_account_info(uuid, text, text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_account_info(uuid, text, text, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_account_info(uuid, text, text, text) TO authenticated;

COMMENT ON FUNCTION public.update_account_info(uuid, text, text, text) IS
  'Actualiza name/website/country de la cuenta. Owner/admin únicamente vía private.assert_account_admin. Website/country vacíos se guardan como NULL. El identificador (slug) es inmutable.';



CREATE OR REPLACE FUNCTION "public"."invite_members"("p_account_id" "uuid", "p_emails" "text"[], "p_role" "public"."membership_role" DEFAULT 'member'::"public"."membership_role") RETURNS TABLE("email" "text", "token" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_caller_role public.membership_role;
  v_account_type public.account_type;
  v_email       text;
  v_norm_email  text;
  v_raw_token   text;
  v_token_hash  text;
  v_reserved bigint;
BEGIN
  -- Plan 009: las cuentas personales son 1:1 con su usuario (el trigger
  -- enforce_single_owner_per_account ya lo asumía); colaborar define a un team.
  SELECT type INTO v_account_type
  FROM public.accounts
  WHERE id = p_account_id AND deleted_at IS NULL FOR UPDATE;

  IF v_account_type IS DISTINCT FROM 'team' THEN
    RAISE EXCEPTION 'not_a_team';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.accounts_memberships
  WHERE account_id = p_account_id AND user_id = (SELECT auth.uid());

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Only owner or admin can invite members';
  END IF;

  IF p_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot invite as owner';
  END IF;

  IF p_role = 'admin' AND v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'admin_invitation_requires_owner' USING ERRCODE = '42501';
  END IF;

  IF array_length(p_emails, 1) > 20 THEN
    RAISE EXCEPTION 'Maximum 20 emails per batch';
  END IF;

  -- Reservations are distinct normalized pending emails, excluding members.
  SELECT count(*) INTO v_reserved FROM (
    SELECT lower(btrim(i.email)) AS address FROM public.invitations i
    WHERE i.account_id=p_account_id AND i.status='pending' AND i.expires_at>clock_timestamp()
    UNION
    SELECT lower(btrim(e)) FROM unnest(p_emails) AS e
  ) reserved WHERE NOT EXISTS (
    SELECT 1 FROM public.accounts_memberships m JOIN auth.users u ON u.id=m.user_id
    WHERE m.account_id=p_account_id AND lower(btrim(u.email))=reserved.address
  );
  IF NOT private.within_plan_limit(p_account_id, 'seats_max',
      (SELECT count(*) FROM public.accounts_memberships m WHERE m.account_id=p_account_id)+v_reserved,0) THEN
    RAISE EXCEPTION 'seat_limit_reached';
  END IF;
  -- Expired pending rows no longer reserve and must not prevent reinvitation.
  UPDATE public.invitations SET status='expired',updated_at=clock_timestamp()
  WHERE account_id=p_account_id AND status='pending' AND expires_at<=clock_timestamp();

  FOR v_email IN SELECT DISTINCT lower(btrim(e)) FROM unnest(p_emails) AS e LOOP
    IF EXISTS(SELECT 1 FROM public.accounts_memberships m JOIN auth.users u ON u.id=m.user_id
      WHERE m.account_id=p_account_id AND lower(btrim(u.email))=v_email) THEN CONTINUE; END IF;
    v_norm_email := lower(trim(v_email));
    v_raw_token  := encode(extensions.gen_random_bytes(32), 'hex');
    v_token_hash := encode(extensions.digest(v_raw_token, 'sha256'), 'hex');

    BEGIN
      INSERT INTO public.invitations (account_id, email, role, invited_by, token_hash)
      VALUES (p_account_id, v_norm_email, p_role, (SELECT auth.uid()), v_token_hash);
      email := v_norm_email;
      token := v_raw_token;
      RETURN NEXT;
    EXCEPTION WHEN unique_violation THEN
      NULL;
    END;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."invite_members"("p_account_id" "uuid", "p_emails" "text"[], "p_role" "public"."membership_role") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."invite_members"("p_account_id" "uuid", "p_emails" "text"[], "p_role" "public"."membership_role") IS 'Crea invitaciones y retorna (email, token) pares. El token en texto plano se retorna UNA SOLA VEZ para enviarse por email. Solo el hash se almacena en BD. Rechaza cuentas que no sean type=team (Plan 009: Personal es 1:1) y rechaza si members actuales + invitados excede seats_max del plan (F3-3H-1).';



CREATE OR REPLACE FUNCTION public.list_my_sessions()
RETURNS TABLE (
  id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  not_after timestamptz,
  user_agent text,
  ip text,
  aal text,
  last_active_at timestamptz,
  device_name text,
  city text,
  country text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    s.id,
    s.created_at,
    s.updated_at,
    s.not_after,
    s.user_agent,
    s.ip::text,
    s.aal::text,
    -- refreshed_at is stored as UTC without a time zone.
    GREATEST(s.updated_at, s.refreshed_at AT TIME ZONE 'UTC', s.created_at),
    d.device_name,
    d.city,
    d.country
  FROM auth.sessions s
  LEFT JOIN private.session_details d ON d.session_id = s.id
  WHERE s.user_id = v_uid
  ORDER BY 8 DESC NULLS LAST;
END;
$$;

COMMENT ON FUNCTION public.list_my_sessions() IS
  'Returns the caller''s active sessions from auth.sessions with their device name and approximate city. SECURITY DEFINER because auth and private are not granted to authenticated; filtered by auth.uid().';

CREATE OR REPLACE FUNCTION public.rename_my_session(p_session_id uuid, p_name text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_name text := nullif(btrim(p_name), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_name IS NOT NULL AND char_length(v_name) > 60 THEN
    RAISE EXCEPTION 'session_name_too_long' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = p_session_id AND s.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'session_not_found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO private.session_details (session_id, user_id, device_name)
  VALUES (p_session_id, v_uid, v_name)
  ON CONFLICT (session_id) DO UPDATE
    SET device_name = excluded.device_name, updated_at = now();
END;
$$;

COMMENT ON FUNCTION public.rename_my_session(uuid, text) IS
  'Sets or clears (empty name) the device name of one of the caller''s sessions.';

REVOKE ALL ON FUNCTION public.rename_my_session(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rename_my_session(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_my_session_location(p_city text, p_country text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_session_text text := (SELECT auth.jwt() ->> 'session_id');
  v_session uuid;
  v_city text := left(nullif(btrim(p_city), ''), 100);
  v_country text := upper(nullif(btrim(p_country), ''));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_session_text IS NULL OR v_session_text !~ '^[0-9a-fA-F-]{36}$' THEN
    RETURN;
  END IF;
  v_session := v_session_text::uuid;
  IF v_country IS NOT NULL AND v_country !~ '^[A-Z]{2}$' THEN
    v_country := NULL;
  END IF;
  IF v_city IS NULL AND v_country IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = v_session AND s.user_id = v_uid
  ) THEN
    RETURN;
  END IF;

  INSERT INTO private.session_details (session_id, user_id, city, country)
  VALUES (v_session, v_uid, v_city, v_country)
  ON CONFLICT (session_id) DO UPDATE
    SET city = COALESCE(excluded.city, private.session_details.city),
        country = COALESCE(excluded.country, private.session_details.country),
        updated_at = now()
    WHERE (private.session_details.city, private.session_details.country)
      IS DISTINCT FROM (
        COALESCE(excluded.city, private.session_details.city),
        COALESCE(excluded.country, private.session_details.country)
      );
END;
$$;

COMMENT ON FUNCTION public.record_my_session_location(text, text) IS
  'Stores the approximate city/country of the caller''s current session (session_id claim). Ignores unknown sessions and writes only when the location changed.';

REVOKE ALL ON FUNCTION public.record_my_session_location(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_my_session_location(text, text) TO authenticated, service_role;


CREATE OR REPLACE FUNCTION "public"."list_team_members"("p_account_id" "uuid") RETURNS TABLE("user_id" "uuid", "email" "text", "display_name" "text", "given_name" "text", "family_name" "text", "avatar_url" "text", "role" "text", "status" "text", "joined_at" timestamp with time zone, "invitation_id" "uuid")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  -- Verify caller is a member of this account
  IF NOT EXISTS (
    SELECT 1 FROM public.accounts_memberships am
    WHERE am.account_id = p_account_id AND am.user_id = (SELECT auth.uid())
  ) THEN
    RAISE EXCEPTION 'Not a member of this account';
  END IF;

  -- Wrap in subquery to avoid PL/pgSQL variable name collision
  -- between RETURNS TABLE columns and table columns
  RETURN QUERY
  SELECT
    sub.user_id,
    sub.email,
    sub.display_name,
    sub.given_name,
    sub.family_name,
    sub.avatar_url,
    sub.role,
    sub.status,
    sub.joined_at,
    sub.invitation_id
  FROM (
    -- Active members
    SELECT
      m.user_id,
      u.email::text,
      p.display_name,
      p.given_name,
      p.family_name,
      p.avatar_url,
      m.role::text AS role,
      'active'::text AS status,
      m.created_at AS joined_at,
      NULL::uuid AS invitation_id
    FROM public.accounts_memberships m
    JOIN public.profiles p ON p.id = m.user_id
    JOIN auth.users u ON u.id = m.user_id
    WHERE m.account_id = p_account_id

    UNION ALL

    -- Pending invitations
    SELECT
      NULL::uuid AS user_id,
      i.email,
      NULL::text AS display_name,
      NULL::text AS given_name,
      NULL::text AS family_name,
      NULL::text AS avatar_url,
      i.role::text AS role,
      'pending'::text AS status,
      i.created_at AS joined_at,
      i.id AS invitation_id
    FROM public.invitations i
    WHERE i.account_id = p_account_id
      AND i.status = 'pending'
      AND i.expires_at > now()
  ) sub
  ORDER BY sub.joined_at ASC;
END;
$$;


ALTER FUNCTION "public"."list_team_members"("p_account_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."list_team_members"("p_account_id" "uuid") IS 'Lists all active members and pending invitations for an account. invitation_id is non-null only for pending rows. SECURITY DEFINER: reads memberships + profiles + auth.users + invitations. Validates caller membership. Used by the team management page.';



CREATE OR REPLACE FUNCTION "public"."remove_member"("p_account_id" "uuid", "p_user_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_caller_role public.membership_role;
  v_target_role public.membership_role;
BEGIN
  -- Account is always locked before membership authorization or mutation.
  PERFORM 1 FROM public.accounts WHERE id=p_account_id FOR UPDATE;
  -- Check caller role
  SELECT role INTO v_caller_role
  FROM public.accounts_memberships
  WHERE account_id = p_account_id AND user_id = (SELECT auth.uid());

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Only owner or admin can remove members';
  END IF;

  -- Cannot remove yourself
  IF p_user_id = (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'Cannot remove yourself. Use leave team instead.';
  END IF;

  -- Check target role — cannot remove owner
  SELECT role INTO v_target_role
  FROM public.accounts_memberships
  WHERE account_id = p_account_id AND user_id = p_user_id;

  IF v_target_role IS NULL THEN
    RAISE EXCEPTION 'User is not a member of this account';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner';
  END IF;

  -- Admin cannot remove another admin (only owner can)
  IF v_caller_role = 'admin' AND v_target_role = 'admin' THEN
    RAISE EXCEPTION 'Only the owner can remove an admin';
  END IF;

  DELETE FROM public.accounts_memberships
  WHERE account_id = p_account_id AND user_id = p_user_id;

  RETURN true;
END;
$$;


ALTER FUNCTION "public"."remove_member"("p_account_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."remove_member"("p_account_id" "uuid", "p_user_id" "uuid") IS 'Removes a member from an account. Only owner/admin can remove. Owner cannot be removed. Admin cannot remove another admin. Cannot remove yourself (use leave team flow).';


CREATE OR REPLACE FUNCTION "public"."switch_account"("p_account_id" "uuid")
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.user_is_member(p_account_id, (SELECT auth.uid())) THEN
    RAISE EXCEPTION 'not_a_member';
  END IF;

  UPDATE public.profiles
  SET active_account_id = p_account_id
  WHERE id = (SELECT auth.uid());
END;
$$;

ALTER FUNCTION "public"."switch_account"("p_account_id" "uuid") OWNER TO "postgres";

GRANT EXECUTE ON FUNCTION public.switch_account(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.switch_account(uuid) FROM PUBLIC, anon;

COMMENT ON FUNCTION public.switch_account(uuid) IS
  'Sets the caller''s active_account_id after validating membership. The JWT '
  'hook picks this up on the next token refresh — callers must call '
  'supabase.auth.refreshSession() afterward (Bloque 1).';


CREATE OR REPLACE FUNCTION public.create_team(p_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid         uuid := (SELECT auth.uid());
  v_team_count  integer;
  v_account_id  uuid := gen_random_uuid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  IF btrim(p_name) = '' OR char_length(p_name) > 100 THEN
    RAISE EXCEPTION 'invalid_name';
  END IF;

  -- Serialize admission on the caller's Personal account.
  PERFORM 1 FROM public.accounts WHERE id = v_uid FOR UPDATE;

  SELECT count(*) INTO v_team_count
  FROM public.accounts_memberships m
  JOIN public.accounts a ON a.id = m.account_id
  WHERE m.user_id = v_uid AND m.role = 'owner' AND a.type = 'team' AND a.deleted_at IS NULL;

  IF v_team_count >= NULLIF(private.organization_limit(v_uid), -1) THEN
    RAISE EXCEPTION 'team_limit_reached';
  END IF;

  INSERT INTO public.accounts (id, type, name, slug, created_by)
  VALUES (v_account_id, 'team', p_name, v_account_id::text, v_uid);

  INSERT INTO public.accounts_memberships (account_id, user_id, role)
  VALUES (v_account_id, v_uid, 'owner');

  UPDATE public.profiles SET active_account_id = v_account_id WHERE id = v_uid;

  RETURN v_account_id;
END;
$$;

ALTER FUNCTION "public"."create_team"("p_name" "text") OWNER TO "postgres";

GRANT EXECUTE ON FUNCTION public.create_team(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.create_team(text) FROM PUBLIC, anon;

COMMENT ON FUNCTION public.create_team(text) IS 'Creates and activates a team within the caller''s organization ownership quota.';


CREATE OR REPLACE FUNCTION "public"."replace_robot_config"("p_account_id" "uuid", "p_routines" "jsonb", "p_contacts" "jsonb", "p_memories" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  -- One stable lock serializes replacements even when all three collections are empty.
  -- Recheck membership only after waiting, so revoked members cannot write.
  PERFORM 1 FROM public.accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  IF NOT COALESCE(private.get_user_role(p_account_id, v_uid) IN ('owner', 'admin', 'member'), false) THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.robot_routines WHERE account_id = p_account_id;
  DELETE FROM public.robot_contacts WHERE account_id = p_account_id;
  DELETE FROM public.robot_memories WHERE account_id = p_account_id;

  INSERT INTO public.robot_routines (account_id, time, activity_type, description, message)
  SELECT
    p_account_id,
    (r ->> 'time')::time,
    COALESCE(NULLIF(r ->> 'activity_type', ''), 'General'),
    COALESCE(r ->> 'description', ''),
    COALESCE(r ->> 'message', '')
  FROM jsonb_array_elements(COALESCE(p_routines, '[]'::jsonb)) AS r;

  INSERT INTO public.robot_contacts (account_id, name, relationship, phone, priority)
  SELECT
    p_account_id,
    COALESCE(NULLIF(c ->> 'name', ''), 'Desconocido'),
    COALESCE(c ->> 'relationship', ''),
    COALESCE(c ->> 'phone', ''),
    COALESCE((c ->> 'priority')::int, 1)
  FROM jsonb_array_elements(COALESCE(p_contacts, '[]'::jsonb)) AS c;

  INSERT INTO public.robot_memories (account_id, entity, name, key_fact)
  SELECT
    p_account_id,
    COALESCE(NULLIF(m ->> 'entity', ''), 'General'),
    COALESCE(m ->> 'name', ''),
    COALESCE(m ->> 'key_fact', '')
  FROM jsonb_array_elements(COALESCE(p_memories, '[]'::jsonb)) AS m;

  -- O2.8 F15: one summarized activity event per import (row triggers would
  -- log every replaced row). The import is the only caller of this function.
  INSERT INTO audit.logs (
    actor_id, action, resource_type, resource_id, account_id, new_data, impersonator_id
  ) VALUES (
    v_uid,
    'import',
    'robot_config',
    p_account_id::text,
    p_account_id,
    jsonb_build_object(
      'routines', jsonb_array_length(COALESCE(p_routines, '[]'::jsonb)),
      'contacts', jsonb_array_length(COALESCE(p_contacts, '[]'::jsonb)),
      'memories', jsonb_array_length(COALESCE(p_memories, '[]'::jsonb))
    ),
    NULLIF(((SELECT auth.jwt()) -> 'app_metadata' ->> 'impersonated_by'), '')::uuid
  );
END;
$$;


ALTER FUNCTION "public"."replace_robot_config"("p_account_id" "uuid", "p_routines" "jsonb", "p_contacts" "jsonb", "p_memories" "jsonb") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."replace_robot_config"("p_account_id" "uuid", "p_routines" "jsonb", "p_contacts" "jsonb", "p_memories" "jsonb") IS 'Serializes each tenant''s complete robot replacement on its account row, then checks the live owner/admin/member role. All three collections commit or roll back together.';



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


ALTER FUNCTION "public"."request_account_deletion"() OWNER TO "postgres";





CREATE OR REPLACE FUNCTION "public"."revoke_my_session"("p_session_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_deleted int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  DELETE FROM auth.sessions WHERE id = p_session_id AND user_id = v_uid;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  IF v_deleted = 0 THEN
    RAISE EXCEPTION 'session_not_found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;


ALTER FUNCTION "public"."revoke_my_session"("p_session_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."revoke_my_session"("p_session_id" "uuid") IS 'Deletes one auth.sessions row if it belongs to the caller. SECURITY DEFINER because auth schema is not granted to authenticated; ownership is enforced by the WHERE clause.';


SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "given_name" "text",
    "family_name" "text",
    "display_name" "text" GENERATED ALWAYS AS (COALESCE((("given_name" || ' '::"text") || "family_name"), "given_name", "family_name")) STORED,
    "avatar_url" "text",
    "locale" "text" DEFAULT 'es'::"text",
    "timezone" "text" DEFAULT 'America/Santiago'::"text",
    "phone_number" "text",
    "onboarding_completed" boolean DEFAULT false,
    organization_entry_state text NOT NULL DEFAULT 'pending' CHECK (organization_entry_state IN ('legacy', 'pending', 'ready')),
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "deleted_at" timestamp with time zone,
    "birth_date" "date",
    "bio" "text",
    "website_url" "text",
    "company" "text",
    "pending_deletion" boolean DEFAULT false NOT NULL,
    "analytics_consent" boolean,
    "active_account_id" "uuid",
    "welcome_email_sent_at" timestamp with time zone,
    CONSTRAINT "profiles_bio_check" CHECK (("char_length"("bio") <= 500)),
    CONSTRAINT "profiles_company_check" CHECK (("char_length"("company") <= 100)),
    CONSTRAINT "profiles_website_url_check" CHECK (("char_length"("website_url") <= 255))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


COMMENT ON COLUMN "public"."profiles"."birth_date" IS 'OIDC birthdate claim — stored as date, not exposed in JWT.';



COMMENT ON COLUMN "public"."profiles"."bio" IS 'Short user bio, max 500 chars.';



COMMENT ON COLUMN "public"."profiles"."website_url" IS 'Personal or professional website URL.';



COMMENT ON COLUMN "public"."profiles"."company" IS 'Company or organization name.';



COMMENT ON COLUMN "public"."profiles"."analytics_consent" IS 'Synced from the cookie_consent.analytics cookie whenever AnalyticsProvider observes it for a logged-in user. NULL = never synced. Lets captureServer() (e.g. billing webhooks, which carry no browser cookie) check consent without one.';



CREATE OR REPLACE FUNCTION "public"."update_my_profile"("p_given_name" "text" DEFAULT NULL::"text", "p_family_name" "text" DEFAULT NULL::"text", "p_locale" "text" DEFAULT NULL::"text", "p_timezone" "text" DEFAULT NULL::"text", "p_phone_number" "text" DEFAULT NULL::"text", "p_avatar_url" "text" DEFAULT NULL::"text", "p_birth_date" "text" DEFAULT NULL::"text", "p_bio" "text" DEFAULT NULL::"text", "p_website_url" "text" DEFAULT NULL::"text", "p_company" "text" DEFAULT NULL::"text") RETURNS "public"."profiles"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
DECLARE
  v_uid  uuid := (SELECT auth.uid());
  v_row  public.profiles;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles
  SET
    given_name   = COALESCE(p_given_name,   given_name),
    family_name  = COALESCE(p_family_name,  family_name),
    locale       = COALESCE(p_locale,       locale),
    timezone     = COALESCE(p_timezone,     timezone),
    phone_number = CASE WHEN p_phone_number IS NULL THEN phone_number ELSE NULLIF(p_phone_number, '') END,
    avatar_url   = COALESCE(p_avatar_url,   avatar_url),
    -- Clearable fields: NULL = keep, '' = set NULL, 'value' = update
    birth_date   = CASE WHEN p_birth_date  IS NULL THEN birth_date  ELSE NULLIF(p_birth_date,  '')::date END,
    bio          = CASE WHEN p_bio         IS NULL THEN bio          ELSE NULLIF(p_bio,         '')       END,
    website_url  = CASE WHEN p_website_url IS NULL THEN website_url  ELSE NULLIF(p_website_url, '')       END,
    company      = CASE WHEN p_company     IS NULL THEN company      ELSE NULLIF(p_company,     '')       END
  WHERE id = v_uid AND deleted_at IS NULL
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_not_found' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_row;
END;
$$;


ALTER FUNCTION "public"."update_my_profile"("p_given_name" "text", "p_family_name" "text", "p_locale" "text", "p_timezone" "text", "p_phone_number" "text", "p_avatar_url" "text", "p_birth_date" "text", "p_bio" "text", "p_website_url" "text", "p_company" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."update_my_profile"("p_given_name" "text", "p_family_name" "text", "p_locale" "text", "p_timezone" "text", "p_phone_number" "text", "p_avatar_url" "text", "p_birth_date" "text", "p_bio" "text", "p_website_url" "text", "p_company" "text") IS 'Self-update editable profile fields. SECURITY INVOKER — RLS enforces auth.uid()=id. Pass NULL to keep a field unchanged. Pass empty string to clear a nullable field.';



CREATE OR REPLACE FUNCTION "public"."complete_onboarding"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles
  SET onboarding_completed = true, updated_at = now()
  WHERE id = v_uid AND deleted_at IS NULL;
END;
$$;


ALTER FUNCTION "public"."complete_onboarding"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."complete_onboarding"() IS 'Marca el onboarding wizard como completado para el usuario que llama (F3-C4).';



CREATE TABLE IF NOT EXISTS "public"."accounts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "type" "public"."account_type" DEFAULT 'team'::"public"."account_type" NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "logo_url" "text",
    "billing_email" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "deleted_at" timestamp with time zone,
    "website" "text",
    "country" "text"
);


ALTER TABLE "public"."accounts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."accounts_memberships" (
    "account_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "role" "public"."membership_role" DEFAULT 'member'::"public"."membership_role" NOT NULL,
    "invited_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."accounts_memberships" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."platform_admins" (
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."platform_admins" OWNER TO "postgres";

COMMENT ON TABLE "public"."platform_admins" IS 'Whitelist de super-admins de la plataforma (back-office F3). Sin UI de auto-alta: solo se puebla a mano via SQL/Studio. RLS deny-all total — el acceso pasa por private.* que ya validan is_platform_admin() del caller.';

ALTER TABLE ONLY "public"."platform_admins"
    ADD CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("user_id");

ALTER TABLE ONLY "public"."platform_admins"
    ADD CONSTRAINT "platform_admins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;

ALTER TABLE "public"."platform_admins" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admins_deny_all" ON "public"."platform_admins" FOR ALL TO "authenticated", "anon" USING (false) WITH CHECK (false);

REVOKE ALL ON TABLE "public"."platform_admins" FROM "anon";
REVOKE ALL ON TABLE "public"."platform_admins" FROM "authenticated";


CREATE TABLE public.impersonation_sessions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason         text NOT NULL,
  started_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  ended_at       timestamptz,
  ended_reason   text,
  ip_address     inet,
  user_agent     text,
  CONSTRAINT impersonation_target_not_admin CHECK (admin_id <> target_user_id)
);

COMMENT ON TABLE public.impersonation_sessions IS
  'Registro de sesiones "ver como" de super-admin (F3-C2). Cap duro de 30 min via expires_at. RLS deny-all — el acceso pasa por los RPCs begin_/end_impersonation_session.';

CREATE UNIQUE INDEX idx_impersonation_one_active_per_admin
  ON public.impersonation_sessions (admin_id) WHERE ended_at IS NULL;

CREATE INDEX idx_impersonation_active_target
  ON public.impersonation_sessions (target_user_id) WHERE ended_at IS NULL;

ALTER TABLE public.impersonation_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "impersonation_sessions_deny_all" ON public.impersonation_sessions
  FOR ALL TO authenticated, anon USING (false) WITH CHECK (false);

REVOKE ALL ON public.impersonation_sessions FROM anon, authenticated;

CREATE TRIGGER impersonation_sessions_immutable_core
  BEFORE UPDATE OF admin_id, target_user_id, reason, started_at
  ON public.impersonation_sessions
  FOR EACH ROW EXECUTE FUNCTION private.deny_mutation();


CREATE TABLE IF NOT EXISTS "public"."auth_recovery_codes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "code_hash" "text" NOT NULL,
    "used_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "recovery_factor_ids" uuid[],
    "recovery_completed_at" timestamptz
);


ALTER TABLE "public"."auth_recovery_codes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "project_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "content" "text" DEFAULT ''::"text" NOT NULL,
    "revision" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "documents_revision_nonnegative" CHECK (revision >= 0),
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone,
    CONSTRAINT "documents_content_max_size" CHECK (("octet_length"("content") <= 10485760))
);


ALTER TABLE "public"."documents" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."invitations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "account_id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "role" "public"."membership_role" DEFAULT 'member'::"public"."membership_role" NOT NULL,
    "token_hash" "text" NOT NULL,
    "status" "public"."invitation_status" DEFAULT 'pending'::"public"."invitation_status",
    "invited_by" "uuid",
    "expires_at" timestamp with time zone DEFAULT ("now"() + '7 days'::interval),
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."invitations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."projects" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "account_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "description" "text",
    "status" "public"."project_status" DEFAULT 'active'::"public"."project_status" NOT NULL,
    "color" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "deleted_at" timestamp with time zone,
    "type" "public"."project_type" DEFAULT 'docs'::"public"."project_type" NOT NULL
);


ALTER TABLE "public"."projects" OWNER TO "postgres";


ALTER TABLE ONLY "public"."accounts_memberships"
    ADD CONSTRAINT "accounts_memberships_pkey" PRIMARY KEY ("account_id", "user_id");



ALTER TABLE ONLY "public"."accounts"
    ADD CONSTRAINT "accounts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."accounts"
    ADD CONSTRAINT "accounts_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."accounts"
    ADD CONSTRAINT "accounts_slug_format" CHECK (("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::"text"));



ALTER TABLE ONLY "public"."auth_recovery_codes"
    ADD CONSTRAINT "auth_recovery_codes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_pkey" PRIMARY KEY ("id");



-- invitations_account_id_email_key eliminado: reemplazado por idx_invitations_pending_unique (índice parcial)



ALTER TABLE ONLY "public"."invitations"
    ADD CONSTRAINT "invitations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."invitations"
    ADD CONSTRAINT "invitations_token_key" UNIQUE ("token");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."projects"
    ADD CONSTRAINT "projects_account_id_slug_key" UNIQUE ("account_id", "slug");



ALTER TABLE ONLY "public"."projects"
    ADD CONSTRAINT "projects_pkey" PRIMARY KEY ("id");

ALTER TABLE ONLY public.projects ADD CONSTRAINT projects_id_account_id_key UNIQUE(id,account_id);



CREATE INDEX "idx_accounts_created_by" ON "public"."accounts" USING "btree" ("created_by");



CREATE INDEX "idx_accounts_slug" ON "public"."accounts" USING "btree" ("slug") WHERE ("deleted_at" IS NULL);



CREATE INDEX "idx_accounts_type" ON "public"."accounts" USING "btree" ("type") WHERE ("deleted_at" IS NULL);



CREATE INDEX "idx_documents_account_id" ON "public"."documents" USING "btree" ("account_id") WHERE ("deleted_at" IS NULL);



CREATE INDEX "idx_documents_created_by" ON "public"."documents" USING "btree" ("created_by");



CREATE INDEX "idx_documents_project_id" ON "public"."documents" USING "btree" ("project_id") WHERE ("deleted_at" IS NULL);



CREATE INDEX "idx_invitations_account_id" ON "public"."invitations" USING "btree" ("account_id");



CREATE INDEX "idx_invitations_invited_by" ON "public"."invitations" USING "btree" ("invited_by");



CREATE UNIQUE INDEX IF NOT EXISTS "idx_invitations_token_hash_pending"
  ON "public"."invitations" ("token_hash")
  WHERE ("status" = 'pending'::"public"."invitation_status");



CREATE UNIQUE INDEX IF NOT EXISTS "idx_invitations_pending_unique"
  ON "public"."invitations" ("account_id", "email")
  WHERE "status" = 'pending'::"public"."invitation_status";



CREATE INDEX "idx_memberships_invited_by" ON "public"."accounts_memberships" USING "btree" ("invited_by");



CREATE INDEX "idx_memberships_user_id" ON "public"."accounts_memberships" USING "btree" ("user_id");



CREATE INDEX "idx_projects_account_id" ON "public"."projects" USING "btree" ("account_id") WHERE ("deleted_at" IS NULL);



CREATE INDEX "idx_projects_created_by" ON "public"."projects" USING "btree" ("created_by");



CREATE INDEX "idx_projects_status" ON "public"."projects" USING "btree" ("status") WHERE ("deleted_at" IS NULL);



CREATE INDEX "idx_recovery_codes_user_id" ON "public"."auth_recovery_codes" USING "btree" ("user_id");



CREATE OR REPLACE TRIGGER "on_profile_created" AFTER INSERT ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "private"."handle_new_profile"();



CREATE OR REPLACE TRIGGER "enforce_account_identifier" BEFORE INSERT OR UPDATE OF "slug", "id" ON "public"."accounts" FOR EACH ROW EXECUTE FUNCTION "private"."enforce_account_identifier"();



CREATE OR REPLACE TRIGGER "set_updated_at" BEFORE UPDATE ON "public"."accounts" FOR EACH ROW EXECUTE FUNCTION "private"."set_updated_at"();



CREATE OR REPLACE TRIGGER "set_updated_at" BEFORE UPDATE ON "public"."accounts_memberships" FOR EACH ROW EXECUTE FUNCTION "private"."set_updated_at"();



CREATE OR REPLACE TRIGGER "set_updated_at" BEFORE UPDATE ON "public"."documents" FOR EACH ROW EXECUTE FUNCTION "private"."set_updated_at"();



CREATE OR REPLACE TRIGGER "set_updated_at" BEFORE UPDATE ON "public"."invitations" FOR EACH ROW EXECUTE FUNCTION "private"."set_updated_at"();



CREATE OR REPLACE TRIGGER "set_updated_at" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "private"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_profiles_validate_locale_timezone"
  BEFORE INSERT OR UPDATE OF "locale", "timezone"
  ON "public"."profiles"
  FOR EACH ROW
  EXECUTE FUNCTION "private"."validate_profile_locale_timezone"();



CREATE OR REPLACE TRIGGER "set_updated_at" BEFORE UPDATE ON "public"."projects" FOR EACH ROW EXECUTE FUNCTION "private"."set_updated_at"();



CREATE TRIGGER "trg_enforce_account_owner"
  BEFORE UPDATE OF "role", "account_id" OR DELETE
  ON "public"."accounts_memberships"
  FOR EACH ROW
  EXECUTE FUNCTION "private"."enforce_single_owner_per_account"();



ALTER TABLE ONLY "public"."accounts"
    ADD CONSTRAINT "accounts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."accounts_memberships"
    ADD CONSTRAINT "accounts_memberships_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."accounts_memberships"
    ADD CONSTRAINT "accounts_memberships_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."accounts_memberships"
    ADD CONSTRAINT "accounts_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."auth_recovery_codes"
    ADD CONSTRAINT "auth_recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_project_account_fkey" FOREIGN KEY ("project_id", "account_id") REFERENCES "public"."projects"("id", "account_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."invitations"
    ADD CONSTRAINT "invitations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."invitations"
    ADD CONSTRAINT "invitations_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_active_account_id_fkey" FOREIGN KEY ("active_account_id")
    REFERENCES "public"."accounts"("id") ON DELETE SET NULL;


CREATE INDEX "idx_profiles_active_account_id" ON "public"."profiles" USING "btree" ("active_account_id");


ALTER TABLE ONLY "public"."projects"
    ADD CONSTRAINT "projects_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."projects"
    ADD CONSTRAINT "projects_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



CREATE POLICY "Accounts: lectura para miembros" ON "public"."accounts" FOR SELECT TO "authenticated" USING ((("deleted_at" IS NULL) AND ( SELECT "private"."user_is_member"("accounts"."id", ( SELECT "auth"."uid"() AS "uid")) AS "user_is_member")));



CREATE POLICY "Accounts: update por owner/admin" ON "public"."accounts" FOR UPDATE TO "authenticated" USING ((( SELECT "private"."get_user_role"("accounts"."id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role"])));



CREATE POLICY "Invitations: crear owner/admin" ON "public"."invitations" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "private"."get_user_role"("invitations"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role"])));



CREATE POLICY "Invitations: lectura miembros" ON "public"."invitations" FOR SELECT TO "authenticated" USING (( SELECT "private"."user_is_member"("invitations"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "user_is_member"));



CREATE POLICY "Memberships: actualizar owner/admin" ON "public"."accounts_memberships" FOR UPDATE TO "authenticated" USING ((( SELECT "private"."get_user_role"("accounts_memberships"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role"]))) WITH CHECK ((( SELECT "private"."get_user_role"("accounts_memberships"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role"])));



CREATE POLICY "Memberships: eliminar owner/admin" ON "public"."accounts_memberships" FOR DELETE TO "authenticated" USING ((( SELECT "private"."get_user_role"("accounts_memberships"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role"])));



CREATE POLICY "Memberships: insertar owner/admin" ON "public"."accounts_memberships" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "private"."get_user_role"("accounts_memberships"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role"])));



CREATE POLICY "Memberships: lectura miembros" ON "public"."accounts_memberships" FOR SELECT TO "authenticated" USING (( SELECT "private"."user_is_member"("accounts_memberships"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "user_is_member"));



CREATE POLICY "Profiles: lectura propia" ON "public"."profiles" FOR SELECT TO "authenticated" USING ((("id" = ( SELECT "auth"."uid"() AS "uid")) AND ("deleted_at" IS NULL)));

COMMENT ON POLICY "Profiles: lectura propia" ON "public"."profiles" IS 'Self-read only. Teammate display_name/avatar_url is exposed via the SECURITY DEFINER RPC public.list_team_members (membership-checked), never by a direct REST read. Prevents cross-tenant PII enumeration.';



CREATE POLICY "Profiles: update propio" ON "public"."profiles" FOR UPDATE TO "authenticated" USING ((("id" = ( SELECT "auth"."uid"() AS "uid")) AND ("deleted_at" IS NULL))) WITH CHECK ((("id" = ( SELECT "auth"."uid"() AS "uid")) AND ("deleted_at" IS NULL)));



CREATE POLICY "Users can delete their own recovery codes" ON "public"."auth_recovery_codes" FOR DELETE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can insert their own recovery codes" ON "public"."auth_recovery_codes" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can mark their own recovery codes as used" ON "public"."auth_recovery_codes" FOR UPDATE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id")) WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can view their own recovery codes" ON "public"."auth_recovery_codes" FOR SELECT TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



ALTER TABLE "public"."accounts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."accounts_memberships" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "editors_can_create_documents" ON "public"."documents" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "private"."get_user_role"("documents"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role", 'member'::"public"."membership_role"])));



CREATE POLICY "editors_can_create_projects" ON "public"."projects" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "private"."get_user_role"("projects"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role", 'member'::"public"."membership_role"])));



CREATE POLICY "editors_can_update_documents" ON "public"."documents" FOR UPDATE TO "authenticated" USING ((( SELECT "private"."get_user_role"("documents"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role", 'member'::"public"."membership_role"]))) WITH CHECK ((( SELECT "private"."get_user_role"("documents"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role", 'member'::"public"."membership_role"])));



CREATE POLICY "editors_can_update_projects" ON "public"."projects" FOR UPDATE TO "authenticated" USING ((( SELECT "private"."get_user_role"("projects"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role", 'member'::"public"."membership_role"]))) WITH CHECK ((( SELECT "private"."get_user_role"("projects"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = ANY (ARRAY['owner'::"public"."membership_role", 'admin'::"public"."membership_role", 'member'::"public"."membership_role"])));



ALTER TABLE "public"."auth_recovery_codes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."documents" ENABLE ROW LEVEL SECURITY;

CREATE POLICY require_session_assurance ON public.documents
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));


ALTER TABLE "public"."invitations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "members_can_view_documents" ON "public"."documents" FOR SELECT TO "authenticated" USING ((("deleted_at" IS NULL) AND "private"."user_is_member"("account_id", ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "members_can_view_projects" ON "public"."projects" FOR SELECT TO "authenticated" USING ((("deleted_at" IS NULL) AND "private"."user_is_member"("account_id", ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "owners_can_delete_documents" ON "public"."documents" FOR DELETE TO "authenticated" USING ((( SELECT "private"."get_user_role"("documents"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = 'owner'::"public"."membership_role"));



CREATE POLICY "owners_can_delete_projects" ON "public"."projects" FOR DELETE TO "authenticated" USING ((( SELECT "private"."get_user_role"("projects"."account_id", ( SELECT "auth"."uid"() AS "uid")) AS "get_user_role") = 'owner'::"public"."membership_role"));



ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;

CREATE POLICY require_session_assurance ON public.profiles
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));


ALTER TABLE "public"."projects" ENABLE ROW LEVEL SECURITY;

CREATE POLICY require_session_assurance ON public.projects
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";
GRANT USAGE ON SCHEMA "public" TO "supabase_auth_admin";



REVOKE ALL ON FUNCTION "public"."accept_invitation"("p_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."accept_invitation"("p_token" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."accept_invitation"("p_token" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."check_request"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."check_request"() TO "anon";
GRANT ALL ON FUNCTION "public"."check_request"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."complete_onboarding"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."complete_onboarding"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."consume_recovery_code"("p_code" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."consume_recovery_code"("p_code" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."consume_recovery_code"("p_code" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."count_unused_recovery_codes"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."count_unused_recovery_codes"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."count_unused_recovery_codes"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."custom_access_token_hook"("event" "jsonb") TO "supabase_auth_admin";

-- The hook runs as its owner (postgres) via SECURITY DEFINER and must read the
-- verified-factor status from the auth schema.
GRANT SELECT ON TABLE "auth"."mfa_factors" TO "supabase_auth_admin";



REVOKE ALL ON FUNCTION "public"."generate_recovery_codes"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."generate_recovery_codes"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_recovery_codes"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_account_subscription"("p_account_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_account_subscription"("p_account_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_account_subscription"("p_account_id" "uuid") TO "service_role";



REVOKE EXECUTE ON FUNCTION "public"."get_active_plans"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_active_plans"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_active_plans"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_active_plans"() TO "anon";



REVOKE ALL ON FUNCTION "public"."get_account_entitlements"("p_account_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_account_entitlements"("p_account_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_billing_overview"("p_account_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_billing_overview"("p_account_id" "uuid") TO "authenticated";


REVOKE ALL ON FUNCTION "public"."get_billing_payment_health"("p_account_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_billing_payment_health"("p_account_id" "uuid") TO "authenticated";









REVOKE ALL ON FUNCTION "public"."broadcast_alert_email"("p_subject" "text", "p_body" "text") FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."broadcast_alert_email"("p_subject" "text", "p_body" "text") FROM "anon";
GRANT ALL ON FUNCTION "public"."broadcast_alert_email"("p_subject" "text", "p_body" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."list_account_invoices"("p_account_id" "uuid", "p_limit" integer, "p_cursor_created_at" timestamp with time zone, "p_cursor_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_account_invoices"("p_account_id" "uuid", "p_limit" integer, "p_cursor_created_at" timestamp with time zone, "p_cursor_id" "uuid") TO "authenticated";






REVOKE ALL ON FUNCTION "public"."apply_subscription_created"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_plan_id" "uuid", "p_external_subscription_id" "text", "p_status" "billing"."subscription_status", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_cancel_at_period_end" boolean, "p_external_customer_id" "text", "p_payload" "jsonb") FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."apply_subscription_created"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_plan_id" "uuid", "p_external_subscription_id" "text", "p_status" "billing"."subscription_status", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_cancel_at_period_end" boolean, "p_external_customer_id" "text", "p_payload" "jsonb") FROM "authenticated";
REVOKE ALL ON FUNCTION "public"."apply_subscription_created"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_plan_id" "uuid", "p_external_subscription_id" "text", "p_status" "billing"."subscription_status", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_cancel_at_period_end" boolean, "p_external_customer_id" "text", "p_payload" "jsonb") FROM "anon";
GRANT ALL ON FUNCTION "public"."apply_subscription_created"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_plan_id" "uuid", "p_external_subscription_id" "text", "p_status" "billing"."subscription_status", "p_current_period_start" timestamp with time zone, "p_current_period_end" timestamp with time zone, "p_cancel_at_period_end" boolean, "p_external_customer_id" "text", "p_payload" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."apply_invoice_paid"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_external_subscription_id" "text", "p_external_invoice_id" "text", "p_external_payment_id" "text", "p_amount_paid" integer, "p_currency" character(3), "p_period_start" timestamp with time zone, "p_period_end" timestamp with time zone, "p_paid_at" timestamp with time zone, "p_hosted_url" "text", "p_pdf_url" "text", "p_payload" "jsonb") FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."apply_invoice_paid"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_external_subscription_id" "text", "p_external_invoice_id" "text", "p_external_payment_id" "text", "p_amount_paid" integer, "p_currency" character(3), "p_period_start" timestamp with time zone, "p_period_end" timestamp with time zone, "p_paid_at" timestamp with time zone, "p_hosted_url" "text", "p_pdf_url" "text", "p_payload" "jsonb") FROM "authenticated";
REVOKE ALL ON FUNCTION "public"."apply_invoice_paid"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_external_subscription_id" "text", "p_external_invoice_id" "text", "p_external_payment_id" "text", "p_amount_paid" integer, "p_currency" character(3), "p_period_start" timestamp with time zone, "p_period_end" timestamp with time zone, "p_paid_at" timestamp with time zone, "p_hosted_url" "text", "p_pdf_url" "text", "p_payload" "jsonb") FROM "anon";
GRANT ALL ON FUNCTION "public"."apply_invoice_paid"("p_provider" "text", "p_external_event_id" "text", "p_account_id" "uuid", "p_external_subscription_id" "text", "p_external_invoice_id" "text", "p_external_payment_id" "text", "p_amount_paid" integer, "p_currency" character(3), "p_period_start" timestamp with time zone, "p_period_end" timestamp with time zone, "p_paid_at" timestamp with time zone, "p_hosted_url" "text", "p_pdf_url" "text", "p_payload" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_my_account_id"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_account_id"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_my_account_id"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_my_account_role"("p_account_id" "uuid") FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."get_my_account_role"("p_account_id" "uuid") TO "authenticated";


REVOKE ALL ON FUNCTION "public"."get_my_accounts"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_accounts"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_my_accounts"() TO "service_role";


REVOKE ALL ON FUNCTION "public"."set_account_logo"("p_account_id" "uuid", "p_path" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_account_logo"("p_account_id" "uuid", "p_path" "text") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."invite_members"("p_account_id" "uuid", "p_emails" "text"[], "p_role" "public"."membership_role") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."invite_members"("p_account_id" "uuid", "p_emails" "text"[], "p_role" "public"."membership_role") TO "authenticated";
GRANT ALL ON FUNCTION "public"."invite_members"("p_account_id" "uuid", "p_emails" "text"[], "p_role" "public"."membership_role") TO "service_role";



REVOKE ALL ON FUNCTION "public"."list_my_sessions"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_my_sessions"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."list_my_sessions"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."list_team_members"("p_account_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_team_members"("p_account_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."list_team_members"("p_account_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."remove_member"("p_account_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."remove_member"("p_account_id" "uuid", "p_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."remove_member"("p_account_id" "uuid", "p_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."rename_account"("p_account_id" "uuid", "p_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rename_account"("p_account_id" "uuid", "p_name" "text") TO "authenticated";






REVOKE ALL ON FUNCTION "public"."replace_robot_config"("p_account_id" "uuid", "p_routines" "jsonb", "p_contacts" "jsonb", "p_memories" "jsonb") FROM PUBLIC;
REVOKE ALL ON FUNCTION "public"."replace_robot_config"("p_account_id" "uuid", "p_routines" "jsonb", "p_contacts" "jsonb", "p_memories" "jsonb") FROM "anon";
GRANT ALL ON FUNCTION "public"."replace_robot_config"("p_account_id" "uuid", "p_routines" "jsonb", "p_contacts" "jsonb", "p_memories" "jsonb") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."request_account_deletion"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."request_account_deletion"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."request_account_deletion"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."revoke_my_session"("p_session_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."revoke_my_session"("p_session_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."revoke_my_session"("p_session_id" "uuid") TO "service_role";



GRANT MAINTAIN ON TABLE "public"."profiles" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."profiles" TO "authenticated";
GRANT SELECT ("id", "analytics_consent") ON TABLE "public"."profiles" TO "service_role";



REVOKE ALL ON FUNCTION "public"."update_my_profile"("p_given_name" "text", "p_family_name" "text", "p_locale" "text", "p_timezone" "text", "p_phone_number" "text", "p_avatar_url" "text", "p_birth_date" "text", "p_bio" "text", "p_website_url" "text", "p_company" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_my_profile"("p_given_name" "text", "p_family_name" "text", "p_locale" "text", "p_timezone" "text", "p_phone_number" "text", "p_avatar_url" "text", "p_birth_date" "text", "p_bio" "text", "p_website_url" "text", "p_company" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_my_profile"("p_given_name" "text", "p_family_name" "text", "p_locale" "text", "p_timezone" "text", "p_phone_number" "text", "p_avatar_url" "text", "p_birth_date" "text", "p_bio" "text", "p_website_url" "text", "p_company" "text") TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."accounts" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."accounts_memberships" TO "authenticated";
GRANT SELECT ("account_id", "user_id", "role") ON TABLE "public"."accounts_memberships" TO "service_role";
GRANT SELECT ON TABLE "public"."accounts_memberships" TO "supabase_auth_admin";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."auth_recovery_codes" TO "anon";
GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."auth_recovery_codes" TO "authenticated";
GRANT ALL ON TABLE "public"."auth_recovery_codes" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."documents" TO "anon";
GRANT ALL ON TABLE "public"."documents" TO "authenticated";
GRANT ALL ON TABLE "public"."documents" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."invitations" TO "authenticated";
GRANT ALL ON TABLE "public"."invitations" TO "service_role";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."projects" TO "anon";
GRANT ALL ON TABLE "public"."projects" TO "authenticated";
GRANT ALL ON TABLE "public"."projects" TO "service_role";



-- memberships_history: append-only audit trail (SOC2 CC6.2, CC6.3)
CREATE TABLE IF NOT EXISTS "public"."memberships_history" (
  "id"          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "account_id"  uuid        NOT NULL,
  "user_id"     uuid        NOT NULL,
  "role"        "public"."membership_role" NOT NULL,
  "action"      text        NOT NULL,
  "actor_id"    uuid,
  "metadata"    jsonb       DEFAULT '{}',
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "memberships_history_action_check"
    CHECK ("action" IN ('joined', 'left', 'removed', 'role_upgraded', 'role_downgraded', 'invited'))
);

ALTER TABLE "public"."memberships_history" OWNER TO "postgres";

CREATE INDEX "idx_memberships_history_account"
  ON "public"."memberships_history" ("account_id", "created_at" DESC);

CREATE INDEX "idx_memberships_history_user"
  ON "public"."memberships_history" ("user_id", "created_at" DESC);

CREATE INDEX "idx_memberships_history_created_brin"
  ON "public"."memberships_history" USING BRIN ("created_at");

CREATE OR REPLACE TRIGGER "memberships_history_immutable"
  BEFORE DELETE OR UPDATE ON "public"."memberships_history"
  FOR EACH ROW EXECUTE FUNCTION "private"."deny_mutation"();

CREATE TRIGGER "trg_memberships_history"
  AFTER INSERT OR UPDATE OF "role" OR DELETE
  ON "public"."accounts_memberships"
  FOR EACH ROW
  EXECUTE FUNCTION "private"."track_membership_changes"();



CREATE TRIGGER "trg_profiles_audit"
  AFTER INSERT OR UPDATE OR DELETE ON "public"."profiles"
  FOR EACH ROW EXECUTE FUNCTION "private"."audit_log"();

CREATE TRIGGER "trg_accounts_audit"
  AFTER INSERT OR UPDATE OR DELETE ON "public"."accounts"
  FOR EACH ROW EXECUTE FUNCTION "private"."audit_log"();

CREATE TRIGGER "trg_memberships_audit"
  AFTER INSERT OR UPDATE OR DELETE ON "public"."accounts_memberships"
  FOR EACH ROW EXECUTE FUNCTION "private"."audit_log"();

CREATE TRIGGER "trg_invitations_audit"
  AFTER INSERT OR UPDATE OR DELETE ON "public"."invitations"
  FOR EACH ROW EXECUTE FUNCTION "private"."audit_log"();

CREATE TRIGGER "trg_projects_audit"
  AFTER INSERT OR UPDATE OR DELETE ON "public"."projects"
  FOR EACH ROW EXECUTE FUNCTION "private"."audit_log"();

CREATE TRIGGER "trg_documents_audit"
  AFTER INSERT OR UPDATE OR DELETE ON "public"."documents"
  FOR EACH ROW EXECUTE FUNCTION "private"."audit_log"();

ALTER TABLE "public"."memberships_history" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "memberships_history_deny_all"
  ON "public"."memberships_history" AS RESTRICTIVE
  USING (false)
  WITH CHECK (false);

REVOKE SELECT, INSERT, UPDATE, DELETE ON "public"."memberships_history" FROM "anon", "authenticated";
GRANT ALL ON TABLE "public"."memberships_history" TO "service_role";


ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT UPDATE ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT UPDATE ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT UPDATE ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "service_role";


-- ============================================================================
-- Super-admin back-office (F3-C1)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_list_accounts(
  p_search              text DEFAULT NULL,
  p_limit               integer DEFAULT 20,
  p_cursor_created_at   timestamptz DEFAULT NULL,
  p_cursor_id           uuid DEFAULT NULL
)
RETURNS TABLE (
  account_id           uuid,
  name                 text,
  slug                 text,
  type                 public.account_type,
  owner_id             uuid,
  owner_email          text,
  plan_slug            text,
  subscription_status  billing.subscription_status,
  member_count         integer,
  created_at           timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.assert_platform_admin();

  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'invalid_limit';
  END IF;

  RETURN QUERY
  SELECT a.id, a.name, a.slug, a.type, u.id, u.email::text,
         p.slug, s.status,
         (SELECT count(*)::int FROM public.accounts_memberships m WHERE m.account_id = a.id),
         a.created_at
  FROM public.accounts a
  LEFT JOIN public.accounts_memberships om ON om.account_id = a.id AND om.role = 'owner'
  LEFT JOIN auth.users u ON u.id = om.user_id
  LEFT JOIN billing.customers c ON c.account_id = a.id
  LEFT JOIN billing.subscriptions s ON s.customer_id = c.id
    AND s.status IN ('active', 'trialing', 'past_due', 'paused')
  LEFT JOIN billing.plans p ON p.id = s.plan_id
  WHERE a.deleted_at IS NULL
    AND (p_search IS NULL OR a.name ILIKE '%' || p_search || '%' OR a.slug ILIKE '%' || p_search || '%')
    AND (
      p_cursor_created_at IS NULL
      OR a.created_at < p_cursor_created_at
      OR (a.created_at = p_cursor_created_at AND a.id < p_cursor_id)
    )
  ORDER BY a.created_at DESC, a.id DESC
  LIMIT p_limit;
END;
$$;

COMMENT ON FUNCTION public.admin_list_accounts IS
  'Lista de cuentas con owner + estado de suscripción para el back-office de super-admin (F3-C1, "caso call-center"). owner_id agregado en F3-C2 (necesario para impersonation). Restringido a platform_admins.';

GRANT EXECUTE ON FUNCTION public.admin_list_accounts(
  text, integer, timestamptz, uuid
) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_list_accounts(
  text, integer, timestamptz, uuid
) FROM PUBLIC;

-- Exact detail lookup, with the same live platform-admin/AAL2 gate as the list.
CREATE FUNCTION public.get_admin_account(p_account_id uuid)
RETURNS TABLE (
  account_id uuid,
  name text,
  slug text,
  type public.account_type,
  owner_id uuid,
  owner_email text,
  plan_slug text,
  subscription_status billing.subscription_status,
  member_count integer,
  created_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.assert_platform_admin();

  RETURN QUERY
  SELECT a.id, a.name, a.slug, a.type, u.id, u.email::text,
         p.slug, s.status,
         (SELECT count(*)::int FROM public.accounts_memberships m WHERE m.account_id = a.id),
         a.created_at
  FROM public.accounts a
  LEFT JOIN public.accounts_memberships om ON om.account_id = a.id AND om.role = 'owner'
  LEFT JOIN auth.users u ON u.id = om.user_id
  LEFT JOIN billing.customers c ON c.account_id = a.id
  LEFT JOIN billing.subscriptions s ON s.customer_id = c.id
    AND s.status IN ('active', 'trialing', 'past_due', 'paused')
  LEFT JOIN billing.plans p ON p.id = s.plan_id
  WHERE a.id = p_account_id AND a.deleted_at IS NULL
  LIMIT 1;
END;
$$;

COMMENT ON FUNCTION public.get_admin_account(uuid) IS
  'Exact account detail lookup for a live platform admin with AAL2; same columns as admin_list_accounts.';
REVOKE ALL ON FUNCTION public.get_admin_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_account(uuid) TO authenticated;


-- ============================================================================
-- Impersonation "Ver como" (F3-C2)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.begin_impersonation_session(
  p_target_user_id uuid, p_reason text
)
RETURNS public.impersonation_sessions
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.impersonation_sessions;
BEGIN
  PERFORM private.assert_platform_admin();

  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'reason_required';
  END IF;

  PERFORM private.assert_impersonation_target_valid(p_target_user_id);

  INSERT INTO public.impersonation_sessions (admin_id, target_user_id, reason, expires_at)
  VALUES ((SELECT auth.uid()), p_target_user_id, p_reason, now() + interval '30 minutes')
  RETURNING * INTO v_row;

  INSERT INTO audit.logs (actor_id, action, resource_type, resource_id, new_data)
  VALUES (
    (SELECT auth.uid()), 'impersonate_start', 'impersonation_sessions', v_row.id::text,
    jsonb_build_object('target_user_id', p_target_user_id, 'reason', p_reason)
  );

  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION public.begin_impersonation_session(uuid, text) IS
  'Abre una sesión de "ver como" (F3-C2). Solo platform_admin, aal2. Falla si ya hay una sesión activa para este admin (índice único) o si el target no es válido.';

GRANT EXECUTE ON FUNCTION public.begin_impersonation_session(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.begin_impersonation_session(uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.end_impersonation_session(
  p_session_id uuid, p_reason text DEFAULT 'manual'
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session public.impersonation_sessions;
  v_uid uuid := (SELECT auth.uid());
  v_claims jsonb := (SELECT auth.jwt());
  -- current_user is the function owner inside SECURITY DEFINER. The role GUC
  -- retains the caller role selected by PostgREST after JWT verification.
  v_caller_role text := current_setting('role', true);
BEGIN
  SELECT * INTO v_session
  FROM public.impersonation_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'session_not_found';
  END IF;

  IF (
    (v_caller_role = 'service_role' AND v_claims ->> 'role' = 'service_role')
    OR (
      v_caller_role = 'authenticated'
      AND v_claims ->> 'role' = 'authenticated'
      AND v_uid IS NOT NULL
      AND (
        v_uid = v_session.admin_id
        OR (
          v_uid = v_session.target_user_id
          AND v_claims -> 'app_metadata' ->> 'impersonated_by' = v_session.admin_id::text
          AND p_reason = 'expired'
          AND v_session.expires_at <= clock_timestamp()
        )
      )
    )
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;

  -- Authorization still applies to retries; only the first close emits audit.
  IF v_session.ended_at IS NOT NULL THEN
    RETURN;
  END IF;

  UPDATE public.impersonation_sessions
  SET ended_at = clock_timestamp(), ended_reason = p_reason
  WHERE id = p_session_id;

  INSERT INTO audit.logs (actor_id, action, resource_type, resource_id, new_data)
  VALUES (
    v_session.admin_id, 'impersonate_end', 'impersonation_sessions', p_session_id::text,
    jsonb_build_object('reason', p_reason)
  );
END;
$$;

COMMENT ON FUNCTION public.end_impersonation_session(uuid, text) IS
  'Closes under row lock for the authenticated owner, or the authenticated target only after expiry with matching signed app_metadata admin and expired reason. Reserved backend branch requires caller role and JWT role service_role; existing ACL does not grant backend execution. Authorized retries do not duplicate audit.';

GRANT EXECUTE ON FUNCTION public.end_impersonation_session(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.end_impersonation_session(uuid, text) FROM PUBLIC;








-- ============================================================================
-- Comentarios completos de tablas F1/F3 (agregados 2026-07-24, QA de usuario)
-- Espejo de supabase/migrations/20260724210000_comments_public_schema.sql
-- ============================================================================
-- Completa comentarios (COMMENT ON TABLE/COLUMN/INDEX) faltantes en el schema
-- public. Mismo criterio que 20260724200000_comments_billing_schema.sql: solo
-- metadata, ninguna estructura ni dato cambia. Cubre las tablas de fundación
-- F1 que nunca recibieron documentación in-DB, y completa los huecos de
-- columnas "genéricas" (id/created_at/updated_at) en tablas de F3 que solo
-- comentaron sus columnas de negocio.

-- ============================================================================
-- public.accounts
-- ============================================================================
COMMENT ON TABLE public.accounts IS
  'Tenant del multi-tenancy (F1). Cada usuario tiene exactamente una cuenta type=personal (id = profiles.id, creada por private.handle_new_profile); type=team se crea a pedido. Todo recurso de negocio cuelga de una account_id.';
COMMENT ON COLUMN public.accounts.id IS
  'Clave primaria UUID. Para cuentas personales, es IGUAL a profiles.id/auth.users.id por convención (no por FK formal) -- ver private.handle_new_profile().';
COMMENT ON COLUMN public.accounts.type IS
  'personal (1:1 con un usuario, sin transferencia de ownership posible) o team (multi-usuario, con owner(s)).';
COMMENT ON COLUMN public.accounts.name IS
  'Nombre mostrado de la cuenta/organización.';
COMMENT ON COLUMN public.accounts.slug IS
  'Identificador público de la cuenta: su UUID en texto, asignado al crearla e inmutable (private.enforce_account_identifier).';
COMMENT ON COLUMN public.accounts.logo_url IS
  'Path relativo dentro del bucket org-assets. NULL = sin logo (fallback a iniciales en la UI).';
COMMENT ON COLUMN public.accounts.billing_email IS
  'Email de contacto para facturación, independiente del email de auth del owner.';
COMMENT ON COLUMN public.accounts.metadata IS
  'jsonb libre para datos auxiliares que no ameritan columna propia.';
COMMENT ON COLUMN public.accounts.created_by IS
  'Usuario que creó la cuenta. ON DELETE SET NULL: la cuenta sobrevive si ese usuario se borra.';
COMMENT ON COLUMN public.accounts.created_at IS
  'Timestamp de creación (inmutable).';
COMMENT ON COLUMN public.accounts.updated_at IS
  'Timestamp de última modificación.';
COMMENT ON COLUMN public.accounts.deleted_at IS
  'NULL = activa. Soft-delete: se setea en request_account_deletion()/delete_my_account(); el hard-delete real corre 90 días después vía cron hard-delete-old-accounts.';

COMMENT ON INDEX public.accounts_slug_key IS
  'El slug es único en toda la plataforma (namespace global de URLs).';
COMMENT ON INDEX public.idx_accounts_created_by IS
  'Soporte del FK created_by.';
COMMENT ON INDEX public.idx_accounts_slug IS
  'Lookup de cuenta por slug (resolución de rutas /org/{slug}).';
COMMENT ON INDEX public.idx_accounts_type IS
  'Soporte de queries que filtran por type (ej. cron hard-delete-old-accounts, listados de admin).';

-- ============================================================================
-- public.accounts_memberships
-- ============================================================================
COMMENT ON TABLE public.accounts_memberships IS
  'Relación N:M usuario-cuenta con rol (F1). Es la tabla de RBAC del multi-tenancy: RLS y RPCs de negocio verifican membership+role acá, no en accounts directo.';
COMMENT ON COLUMN public.accounts_memberships.account_id IS
  'Cuenta de la membership. Parte de la PK compuesta (account_id, user_id).';
COMMENT ON COLUMN public.accounts_memberships.user_id IS
  'Usuario miembro. Parte de la PK compuesta (account_id, user_id).';
COMMENT ON COLUMN public.accounts_memberships.role IS
  'owner, admin o member. El trigger enforce_single_owner_per_account impide dejar una cuenta type=team sin owner.';
COMMENT ON COLUMN public.accounts_memberships.invited_by IS
  'Usuario que invitó a este miembro. NULL si no vino de una invitación (ej. el creador de la cuenta).';
COMMENT ON COLUMN public.accounts_memberships.created_at IS
  'Timestamp en que el usuario se unió a la cuenta (inmutable).';
COMMENT ON COLUMN public.accounts_memberships.updated_at IS
  'Timestamp de última modificación (ej. cambio de rol).';

COMMENT ON INDEX public.idx_memberships_invited_by IS
  'Soporte del FK invited_by.';
COMMENT ON INDEX public.idx_memberships_user_id IS
  'Soporte de "cuentas a las que pertenece este usuario" (ej. get_my_accounts()).';

-- ============================================================================
-- public.profiles
-- ============================================================================
COMMENT ON TABLE public.profiles IS
  'Perfil de usuario 1:1 con auth.users (F1) -- separa datos editables por el propio usuario de la tabla auth.users, que no es accesible directo por authenticated.';
COMMENT ON COLUMN public.profiles.id IS
  'Clave primaria, igual a auth.users.id (FK ON DELETE CASCADE).';
COMMENT ON COLUMN public.profiles.given_name IS
  'Nombre de pila.';
COMMENT ON COLUMN public.profiles.family_name IS
  'Apellido.';
COMMENT ON COLUMN public.profiles.display_name IS
  'Columna generada (given_name || '' '' || family_name, con fallback a cualquiera de los dos) -- no se escribe directo.';
COMMENT ON COLUMN public.profiles.avatar_url IS
  'Path relativo dentro del bucket avatars. NULL = sin avatar (fallback a iniciales).';
COMMENT ON COLUMN public.profiles.locale IS
  'Idioma preferido (en/es/pt/fr). Valida contra src/i18n/routing-config.ts vía trigger.';
COMMENT ON COLUMN public.profiles.timezone IS
  'Zona horaria IANA (ej. America/Santiago). Valida contra pg_timezone_names vía trigger.';
COMMENT ON COLUMN public.profiles.phone_number IS
  'Teléfono en formato E.164, opcional.';
COMMENT ON COLUMN public.profiles.onboarding_completed IS
  'false = el edge gate redirige al wizard de /dashboard/onboarding (F3-C4). Claim espejado en el JWT vía custom_access_token_hook.';
COMMENT ON COLUMN public.profiles.metadata IS
  'jsonb libre para datos auxiliares. Excluido explícitamente de export_my_data() (puede contener datos internos, no solo del usuario).';
COMMENT ON COLUMN public.profiles.created_at IS
  'Timestamp de creación (inmutable).';
COMMENT ON COLUMN public.profiles.updated_at IS
  'Timestamp de última modificación.';
COMMENT ON COLUMN public.profiles.deleted_at IS
  'NULL = activo. Soft-delete GDPR, ver accounts.deleted_at (mismo ciclo de vida de 90 días).';
COMMENT ON COLUMN public.profiles.birth_date IS
  'Fecha de nacimiento, opcional. Campo clearable: '''' (string vacío) limpia el valor, NULL lo deja sin cambios en update_my_profile().';
COMMENT ON COLUMN public.profiles.bio IS
  'Biografía corta, máx 500 caracteres. Campo clearable, ver birth_date.';
COMMENT ON COLUMN public.profiles.website_url IS
  'URL del sitio personal, máx 255 caracteres. Campo clearable, ver birth_date.';
COMMENT ON COLUMN public.profiles.company IS
  'Empresa/organización declarada por el usuario, máx 100 caracteres. Campo clearable, ver birth_date.';
COMMENT ON COLUMN public.profiles.pending_deletion IS
  'true = marcado para hard-delete GDPR (Art. 17). Consumido por el cron purge-deleted-identities (F3-C3) a los 90 días de deleted_at.';

COMMENT ON INDEX public.idx_profiles_pending_deletion IS
  'Soporte del cron purge-deleted-identities: filtra perfiles pendientes de purga por fecha.';

-- ============================================================================
-- public.projects
-- ============================================================================
COMMENT ON TABLE public.projects IS
  'Recurso de ejemplo del vertical de demo (F1) -- ilustra el patrón account_id + RLS + soft-delete que cualquier recurso de negocio real debería seguir.';
COMMENT ON COLUMN public.projects.id IS
  'Clave primaria UUID generada automáticamente.';
COMMENT ON COLUMN public.projects.account_id IS
  'Cuenta dueña del proyecto.';
COMMENT ON COLUMN public.projects.name IS
  'Nombre del proyecto.';
COMMENT ON COLUMN public.projects.slug IS
  'Identificador único dentro de la cuenta (UNIQUE junto con account_id), usado en URLs.';
COMMENT ON COLUMN public.projects.description IS
  'Descripción libre, opcional.';
COMMENT ON COLUMN public.projects.status IS
  'Estado del ciclo de vida del proyecto (ej. active/archived).';
COMMENT ON COLUMN public.projects.color IS
  'Color de acento para diferenciarlo visualmente en la UI (hex o token), opcional.';
COMMENT ON COLUMN public.projects.metadata IS
  'jsonb libre para datos auxiliares que no ameritan columna propia.';
COMMENT ON COLUMN public.projects.created_by IS
  'Usuario que creó el proyecto. ON DELETE SET NULL: el proyecto sobrevive si ese usuario se borra.';
COMMENT ON COLUMN public.projects.created_at IS
  'Timestamp de creación (inmutable).';
COMMENT ON COLUMN public.projects.updated_at IS
  'Timestamp de última modificación.';
COMMENT ON COLUMN public.projects.deleted_at IS
  'NULL = activo. Soft-delete del recurso.';
COMMENT ON COLUMN public.projects.type IS
  'Tipo de proyecto (ej. docs) -- distingue variantes del recurso de ejemplo.';

COMMENT ON INDEX public.idx_projects_account_id IS
  'Soporte del FK account_id: listar proyectos de una cuenta.';
COMMENT ON INDEX public.idx_projects_created_by IS
  'Soporte del FK created_by.';
COMMENT ON INDEX public.idx_projects_status IS
  'Soporte de queries filtrando por status (ej. solo proyectos activos).';
COMMENT ON INDEX public.projects_account_id_slug_key IS
  'El slug del proyecto es único dentro de su cuenta (no globalmente).';

-- ============================================================================
-- public.documents
-- ============================================================================
COMMENT ON TABLE public.documents IS
  'Recurso de ejemplo del vertical de demo (F1), hijo de projects -- mismo propósito ilustrativo que projects.';
COMMENT ON COLUMN public.documents.id IS
  'Clave primaria UUID generada automáticamente.';
COMMENT ON COLUMN public.documents.project_id IS
  'Proyecto dueño del documento.';
COMMENT ON COLUMN public.documents.account_id IS
  'Cuenta dueña del documento (denormalizado desde project_id para simplificar RLS sin join).';
COMMENT ON COLUMN public.documents.name IS
  'Nombre del documento.';
COMMENT ON COLUMN public.documents.description IS
  'Descripción libre, opcional.';
COMMENT ON COLUMN public.documents.content IS
  'Contenido del documento. Límite de 10MB (CHECK documents_content_max_size).';
COMMENT ON COLUMN public.documents.created_by IS
  'Usuario que creó el documento. ON DELETE SET NULL: el documento sobrevive si ese usuario se borra.';
COMMENT ON COLUMN public.documents.created_at IS
  'Timestamp de creación (inmutable).';
COMMENT ON COLUMN public.documents.updated_at IS
  'Timestamp de última modificación.';
COMMENT ON COLUMN public.documents.deleted_at IS
  'NULL = activo. Soft-delete del recurso.';

COMMENT ON INDEX public.idx_documents_account_id IS
  'Soporte del FK account_id (y de RLS, que filtra por cuenta sin pasar por project_id).';
COMMENT ON INDEX public.idx_documents_created_by IS
  'Soporte del FK created_by.';
COMMENT ON INDEX public.idx_documents_project_id IS
  'Soporte del FK project_id: listar documentos de un proyecto.';

-- ============================================================================
-- public.invitations
-- ============================================================================
COMMENT ON TABLE public.invitations IS
  'Invitaciones pendientes a una cuenta type=team (F1). token_hash es el único secreto compartido con el invitado -- el token en claro nunca se persiste.';
COMMENT ON COLUMN public.invitations.id IS
  'Clave primaria UUID generada automáticamente.';
COMMENT ON COLUMN public.invitations.account_id IS
  'Cuenta a la que se invita.';
COMMENT ON COLUMN public.invitations.email IS
  'Email del invitado. No requiere que ya tenga cuenta en la plataforma.';
COMMENT ON COLUMN public.invitations.role IS
  'Rol que tendrá el invitado al aceptar (member por defecto).';
COMMENT ON COLUMN public.invitations.token_hash IS
  'Hash del token de invitación enviado por email. El token en claro solo existe en el link, nunca en DB.';
COMMENT ON COLUMN public.invitations.status IS
  'pending/accepted/expired/revoked -- ciclo de vida de la invitación.';
COMMENT ON COLUMN public.invitations.invited_by IS
  'Usuario que envió la invitación. ON DELETE SET NULL: la invitación sobrevive si ese usuario se borra.';
COMMENT ON COLUMN public.invitations.expires_at IS
  'Vencimiento de la invitación, 7 días desde su creación por defecto.';
COMMENT ON COLUMN public.invitations.created_at IS
  'Timestamp de creación (inmutable).';
COMMENT ON COLUMN public.invitations.updated_at IS
  'Timestamp de última modificación (ej. al aceptar/expirar).';

COMMENT ON INDEX public.idx_invitations_account_id IS
  'Soporte del FK account_id: listar invitaciones de una cuenta.';
COMMENT ON INDEX public.idx_invitations_invited_by IS
  'Soporte del FK invited_by.';
COMMENT ON INDEX public.idx_invitations_pending_unique IS
  'Evita invitaciones duplicadas: un mismo email no puede tener más de una invitación pending activa por cuenta.';
COMMENT ON INDEX public.idx_invitations_token_hash_pending IS
  'Lookup rápido del token al aceptar una invitación, acotado a las que siguen pending.';

-- ============================================================================
-- public.memberships_history
-- ============================================================================
COMMENT ON TABLE public.memberships_history IS
  'Log append-only de cambios de membership (F1, SOC2 CC6.2/CC6.3) -- auditoría de quién entró/salió/cambió de rol en una cuenta, independiente de audit.logs.';
COMMENT ON COLUMN public.memberships_history.id IS
  'Identity autoincremental (cursor de orden interno).';
COMMENT ON COLUMN public.memberships_history.account_id IS
  'Cuenta donde ocurrió el cambio.';
COMMENT ON COLUMN public.memberships_history.user_id IS
  'Usuario afectado por el cambio (el miembro, no quien lo ejecutó).';
COMMENT ON COLUMN public.memberships_history.role IS
  'Rol del usuario en el momento del evento.';
COMMENT ON COLUMN public.memberships_history.action IS
  'Tipo de evento: joined/left/removed/role_upgraded/role_downgraded/invited.';
COMMENT ON COLUMN public.memberships_history.actor_id IS
  'Usuario que ejecutó la acción (puede ser distinto de user_id, ej. un admin removiendo a otro miembro). NULL si fue automático.';
COMMENT ON COLUMN public.memberships_history.metadata IS
  'jsonb libre para contexto adicional del evento.';
COMMENT ON COLUMN public.memberships_history.created_at IS
  'Timestamp del evento (inmutable, append-only).';

COMMENT ON INDEX public.idx_memberships_history_account IS
  'Soporte de "historial de membership de una cuenta", ordenado por fecha.';
COMMENT ON INDEX public.idx_memberships_history_user IS
  'Soporte de "historial de membership de un usuario", ordenado por fecha.';
COMMENT ON INDEX public.idx_memberships_history_created_brin IS
  'Índice BRIN: created_at crece de forma monótona en una tabla append-only, más liviano que un B-tree para rangos de fecha.';

-- ============================================================================
-- public.auth_recovery_codes
-- ============================================================================
COMMENT ON TABLE public.auth_recovery_codes IS
  'Códigos de recuperación de un solo uso para MFA (F1) -- se generan de a 10 al habilitar 2FA, cada uno se consume una vez si el usuario pierde su dispositivo TOTP.';
COMMENT ON COLUMN public.auth_recovery_codes.id IS
  'Clave primaria UUID generada automáticamente.';
COMMENT ON COLUMN public.auth_recovery_codes.user_id IS
  'Usuario dueño del código.';
COMMENT ON COLUMN public.auth_recovery_codes.code_hash IS
  'Hash del código. El código en claro solo se muestra una vez, al generarlo.';
COMMENT ON COLUMN public.auth_recovery_codes.used_at IS
  'NULL = código disponible. Se setea al consumirlo -- cada código es de un solo uso.';
COMMENT ON COLUMN public.auth_recovery_codes.created_at IS
  'Timestamp de generación (inmutable). generate_recovery_codes() borra el lote anterior antes de crear uno nuevo.';

COMMENT ON INDEX public.idx_recovery_codes_user_id IS
  'Soporte del FK user_id: contar/listar los códigos de un usuario.';

-- ============================================================================
-- Huecos de columnas genéricas en tablas de F3 (ya tenían comentarios de
-- negocio, faltaban las columnas "genéricas" id/created_at/etc).
-- ============================================================================

COMMENT ON COLUMN public.api_keys.id IS
  'Clave primaria UUID generada automáticamente.';
COMMENT ON COLUMN public.api_keys.account_id IS
  'Cuenta dueña de la clave.';
COMMENT ON COLUMN public.api_keys.created_by IS
  'Usuario que creó la clave. ON DELETE SET NULL: la clave sobrevive si ese usuario se borra.';
COMMENT ON COLUMN public.api_keys.created_at IS
  'Timestamp de creación (inmutable).';

COMMENT ON COLUMN public.impersonation_sessions.id IS
  'Clave primaria UUID generada automáticamente.';
COMMENT ON COLUMN public.impersonation_sessions.admin_id IS
  'Platform admin que inicia la impersonation.';
COMMENT ON COLUMN public.impersonation_sessions.target_user_id IS
  'Usuario impersonado ("ver como").';
COMMENT ON COLUMN public.impersonation_sessions.reason IS
  'Motivo de la impersonation, ingresado por el admin (mínimo 3 caracteres), queda en audit.logs.';
COMMENT ON COLUMN public.impersonation_sessions.started_at IS
  'Timestamp de inicio de la sesión (inmutable).';
COMMENT ON COLUMN public.impersonation_sessions.expires_at IS
  'Cap duro de 30 minutos desde started_at, chequeado en el edge contra el claim impersonation_expires_at.';
COMMENT ON COLUMN public.impersonation_sessions.ended_at IS
  'NULL = sesión activa. Se setea al salir (manual, expiración, o cierre forzado).';
COMMENT ON COLUMN public.impersonation_sessions.ended_reason IS
  'Cómo terminó: manual/expired/etc.';
COMMENT ON COLUMN public.impersonation_sessions.ip_address IS
  'IP del admin al iniciar la sesión, para auditoría.';
COMMENT ON COLUMN public.impersonation_sessions.user_agent IS
  'User-Agent del admin al iniciar la sesión, para auditoría.';

COMMENT ON COLUMN public.platform_admins.user_id IS
  'Usuario en la whitelist de super-admins. PK y FK a auth.users (ON DELETE CASCADE).';
COMMENT ON COLUMN public.platform_admins.created_at IS
  'Timestamp del alta en la whitelist (inmutable).';

COMMENT ON COLUMN public.webhook_endpoints.id IS
  'Clave primaria UUID generada automáticamente.';
COMMENT ON COLUMN public.webhook_endpoints.account_id IS
  'Cuenta dueña del endpoint.';
COMMENT ON COLUMN public.webhook_endpoints.description IS
  'Descripción libre del endpoint, opcional (máx 200 caracteres).';
COMMENT ON COLUMN public.webhook_endpoints.enabled IS
  'false = el endpoint no recibe entregas nuevas (pausado), sin borrarlo.';
COMMENT ON COLUMN public.webhook_endpoints.created_at IS
  'Timestamp de creación (inmutable).';
COMMENT ON COLUMN public.webhook_endpoints.updated_at IS
  'Timestamp de última modificación.';

COMMENT ON COLUMN public.webhook_deliveries.id IS
  'Clave primaria UUID generada automáticamente.';
COMMENT ON COLUMN public.webhook_deliveries.endpoint_id IS
  'Endpoint destino de esta entrega.';
COMMENT ON COLUMN public.webhook_deliveries.account_id IS
  'Cuenta dueña de la entrega (denormalizado desde endpoint_id para simplificar RLS).';
COMMENT ON COLUMN public.webhook_deliveries.event_type IS
  'Evento que originó esta entrega, subset de private.webhook_event_catalog().';
COMMENT ON COLUMN public.webhook_deliveries.status IS
  'pending/success/failed/exhausted -- ver comentario de tabla para el ciclo de reintentos.';
COMMENT ON COLUMN public.webhook_deliveries.attempts IS
  'Cantidad de intentos de entrega realizados hasta ahora.';
COMMENT ON COLUMN public.webhook_deliveries.next_retry_at IS
  'Próximo intento programado (backoff 1m/5m/30m). NULL si no hay reintento pendiente.';
COMMENT ON COLUMN public.webhook_deliveries.last_status_code IS
  'Código HTTP de la última respuesta recibida del endpoint destino.';
COMMENT ON COLUMN public.webhook_deliveries.last_error IS
  'Mensaje de error del último intento fallido, para debug.';
COMMENT ON COLUMN public.webhook_deliveries.created_at IS
  'Timestamp de creación de la entrega (inmutable).';
COMMENT ON COLUMN public.webhook_deliveries.delivered_at IS
  'Timestamp en que se confirmó la entrega exitosa. NULL si todavía no se entregó.';

-- Session assurance for the example "robot" tables (IRO-29).
CREATE POLICY require_session_assurance ON public.robot_contacts
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

CREATE POLICY require_session_assurance ON public.robot_memories
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

CREATE POLICY require_session_assurance ON public.robot_routines
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT private.session_meets_mfa()))
  WITH CHECK ((SELECT private.session_meets_mfa()));

-- Columnas genéricas faltantes en las tablas del vertical de ejemplo "robot"
-- (F1, ya tenían comentarios de negocio en sus columnas específicas).
COMMENT ON COLUMN public.robot_routines.id IS
  'Clave primaria UUID generada automáticamente.';
COMMENT ON COLUMN public.robot_routines.account_id IS
  'Cuenta dueña de la rutina.';
COMMENT ON COLUMN public.robot_routines.description IS
  'Descripción libre de la rutina, opcional (distinta de message, que es lo que el robot dice en voz alta).';
COMMENT ON COLUMN public.robot_routines.created_at IS
  'Timestamp de creación (inmutable).';
COMMENT ON COLUMN public.robot_routines.updated_at IS
  'Timestamp de última modificación.';

COMMENT ON COLUMN public.robot_contacts.id IS
  'Clave primaria UUID generada automáticamente.';
COMMENT ON COLUMN public.robot_contacts.account_id IS
  'Cuenta dueña del contacto.';
COMMENT ON COLUMN public.robot_contacts.name IS
  'Nombre del contacto.';
COMMENT ON COLUMN public.robot_contacts.relationship IS
  'Relación con el usuario (ej. Hijo, Médico), opcional.';
COMMENT ON COLUMN public.robot_contacts.phone IS
  'Teléfono del contacto.';
COMMENT ON COLUMN public.robot_contacts.created_at IS
  'Timestamp de creación (inmutable).';
COMMENT ON COLUMN public.robot_contacts.updated_at IS
  'Timestamp de última modificación.';

COMMENT ON COLUMN public.robot_memories.id IS
  'Clave primaria UUID generada automáticamente.';
COMMENT ON COLUMN public.robot_memories.account_id IS
  'Cuenta dueña del recuerdo.';
COMMENT ON COLUMN public.robot_memories.name IS
  'Nombre propio de la entidad (ej. el nombre del nieto, la mascota).';
COMMENT ON COLUMN public.robot_memories.created_at IS
  'Timestamp de creación (inmutable).';
COMMENT ON COLUMN public.robot_memories.updated_at IS
  'Timestamp de última modificación.';

-- ============================================================================
-- Índices sin comentario en flags.sql (tablas ya documentadas por completo,
-- solo faltaban estos dos)
-- ============================================================================
COMMENT ON INDEX public.feature_flags_name_key IS
  'El slug del flag es único en todo el catálogo.';
COMMENT ON INDEX public.feature_flag_overrides_flag_account_key IS
  'Un mismo flag tiene como máximo un override por cuenta.';
COMMENT ON INDEX public.idx_feature_flag_overrides_account_flag IS
  'Soporte de private.resolve_flag(): lookup de overrides por cuenta+flag.';

-- ============================================================================
-- Índices restantes sin comentario en tablas ya documentadas (F2/F3) --
-- ninguna de estas tablas tenía sus índices cubiertos todavía.
-- ============================================================================

COMMENT ON INDEX public.idx_announcements_created_at IS
  'Historial ordenado por fecha desc, para la carga inicial de la campana.';
COMMENT ON INDEX public.idx_announcements_created_by IS
  'Soporte del FK created_by.';

COMMENT ON INDEX public.api_keys_key_hash_key IS
  'Lookup O(1) del hash de la clave en verify_api_key() -- es el índice crítico de performance de autenticación por API key.';
COMMENT ON INDEX public.idx_api_keys_account_created IS
  'Soporte de "listar claves de una cuenta" ordenado por fecha.';
COMMENT ON INDEX public.idx_api_keys_created_by IS
  'Soporte del FK created_by.';

COMMENT ON INDEX public.idx_impersonation_active_target IS
  'Soporte de "¿este usuario está siendo impersonado ahora mismo?" -- parcial, solo sesiones sin ended_at.';
COMMENT ON INDEX public.idx_impersonation_one_active_per_admin IS
  'UNIQUE parcial: un admin no puede tener más de una sesión de impersonation activa a la vez.';

COMMENT ON INDEX public.idx_notifications_user_created IS
  'Soporte del listado principal de la campana: notificaciones de un usuario ordenadas por fecha.';
COMMENT ON INDEX public.idx_notifications_user_unread IS
  'Índice parcial (solo read_at IS NULL) para el conteo rápido del badge de no-leídas.';

COMMENT ON INDEX public.idx_robot_contacts_account_id IS
  'Soporte del FK account_id: listar contactos de una cuenta.';
COMMENT ON INDEX public.idx_robot_contacts_priority IS
  'Soporte de ordenar los contactos por prioridad de llamada en emergencia.';
COMMENT ON INDEX public.idx_robot_memories_account_id IS
  'Soporte del FK account_id: listar recuerdos de una cuenta.';
COMMENT ON INDEX public.idx_robot_memories_entity IS
  'Soporte de filtrar recuerdos por tipo de entidad (ej. todos los de tipo Nieto).';
COMMENT ON INDEX public.idx_robot_routines_account_id IS
  'Soporte del FK account_id: listar rutinas de una cuenta.';

COMMENT ON INDEX public.idx_webhook_deliveries_account IS
  'Soporte de "listar entregas de una cuenta" ordenado por fecha.';
COMMENT ON INDEX public.idx_webhook_deliveries_endpoint IS
  'Soporte de "listar entregas de un endpoint" ordenado por fecha.';
COMMENT ON INDEX public.idx_webhook_deliveries_open IS
  'Índice parcial (solo status pending/failed) para que el worker de reintentos no escanee entregas ya cerradas.';
COMMENT ON INDEX public.idx_webhook_endpoints_account IS
  'Soporte de "listar endpoints de una cuenta" ordenado por fecha.';


-- ────────────────────────────────────────────────────────────────────────────
-- Health check del email worker (AUD-025 / Plan 009)
--
-- Wrapper SECURITY DEFINER sobre private.email_worker_health(): `private` no
-- está en la lista de schemas expuestos por PostgREST (config.toml:
-- [api] schemas = ["public"]), así que el job nightly no puede llamarla
-- directo. Mismo patrón que admin_list_accounts / get_platform_audit_logs.
--
-- Vivía solo en la migración 20260811200000 y nunca se espejó acá — drift
-- corregido junto con 20260814213000_email_worker_health_delivery_signals.sql.
-- ────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.get_email_worker_health()
RETURNS TABLE(
  invoked_at           timestamptz,
  status_code          integer,
  error_msg            text,
  timed_out            boolean,
  queue_length         bigint,
  oldest_msg_age_sec   integer,
  dead_lettered_recent bigint
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT * FROM private.email_worker_health();
$$;

-- Solo service_role — es detalle operativo interno, no algo que
-- anon/authenticated deban poder consultar.
REVOKE ALL ON FUNCTION public.get_email_worker_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_email_worker_health() TO service_role;

COMMENT ON FUNCTION public.get_email_worker_health() IS
  'Wrapper de solo lectura sobre private.email_worker_health() para el smoke check nightly de Cloud (AUD-025). service_role only.';


-- ────────────────────────────────────────────────────────────────────────────
-- Billing Core v2: catálogo de precios server-only
--
-- billing no está expuesto por PostgREST. Estos puentes de lectura acotados
-- permiten que los adapters de servidor resuelvan checkout/webhooks sin abrir
-- las tablas internas al navegador.
-- ────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.get_billing_provider_price(
  p_plan_slug text,
  p_interval billing.plan_interval,
  p_provider text,
  p_currency char(3)
)
RETURNS TABLE(
  id uuid,
  plan_id uuid,
  plan_slug text,
  "interval" billing.plan_interval,
  provider text,
  external_price_id text,
  amount integer,
  currency char(3),
  plan_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    provider_price.id,
    provider_price.plan_id,
    plan.slug,
    plan."interval",
    provider_price.provider,
    provider_price.external_price_id,
    provider_price.amount,
    provider_price.currency,
    plan.name
  FROM billing.provider_prices AS provider_price
  INNER JOIN billing.plans AS plan ON plan.id = provider_price.plan_id
  WHERE plan.slug = p_plan_slug
    AND plan."interval" = p_interval
    AND provider_price.provider = p_provider
    AND provider_price.currency = p_currency
    AND provider_price.is_active;
$$;

COMMENT ON FUNCTION public.get_billing_provider_price(
  text, billing.plan_interval, text, char(3)
) IS
  'Server-only checkout catalog lookup. Reads billing.provider_prices without exposing the billing schema through PostgREST.';

CREATE OR REPLACE FUNCTION public.resolve_billing_plan_by_external_price(
  p_provider text,
  p_external_price_id text
)
RETURNS TABLE(
  plan_id uuid,
  plan_slug text,
  "interval" billing.plan_interval,
  plan_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    provider_price.plan_id,
    plan.slug,
    plan."interval",
    plan.name
  FROM billing.provider_prices AS provider_price
  INNER JOIN billing.plans AS plan ON plan.id = provider_price.plan_id
  WHERE provider_price.provider = p_provider
    AND provider_price.external_price_id = p_external_price_id;
$$;

COMMENT ON FUNCTION public.resolve_billing_plan_by_external_price(text, text) IS
  'Server-only webhook reverse lookup. Resolves a provider external price ID without exposing the billing schema through PostgREST.';

REVOKE ALL ON FUNCTION public.get_billing_provider_price(
  text, billing.plan_interval, text, char(3)
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_billing_provider_price(
  text, billing.plan_interval, text, char(3)
) TO service_role;

REVOKE ALL ON FUNCTION public.resolve_billing_plan_by_external_price(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_billing_plan_by_external_price(text, text)
  TO service_role;


-- ────────────────────────────────────────────────────────────────────────────
-- Lifecycle de membresías (Plan 009 / PR 4)
--
-- remove_member() ya decía "Cannot remove yourself. Use leave team instead."
-- sin que leave_team existiera. Cierran el lifecycle mínimo: cambiar de rol,
-- transferir ownership, salir del equipo, revocar una invitación pendiente.
-- ────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.leave_team(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid           uuid := (SELECT auth.uid());
  v_account_type  public.account_type;
  v_caller_role   public.membership_role;
  v_active_id     uuid;
BEGIN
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

  SELECT role INTO v_caller_role
  FROM public.accounts_memberships
  WHERE account_id = p_account_id AND user_id = v_uid;

  IF v_caller_role IS NULL THEN
    RAISE EXCEPTION 'not_a_member';
  END IF;

  IF v_caller_role = 'owner' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.accounts_memberships
      WHERE account_id = p_account_id AND role = 'owner' AND user_id <> v_uid
    ) THEN
      RAISE EXCEPTION 'last_owner_must_transfer';
    END IF;
  END IF;

  DELETE FROM public.accounts_memberships
  WHERE account_id = p_account_id AND user_id = v_uid;

  SELECT active_account_id INTO v_active_id FROM public.profiles WHERE id = v_uid;
  IF v_active_id = p_account_id THEN
    UPDATE public.profiles SET active_account_id = v_uid WHERE id = v_uid;
  END IF;
END;
$$;

ALTER FUNCTION public.leave_team(uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.leave_team(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.leave_team(uuid) TO authenticated;

COMMENT ON FUNCTION public.leave_team(uuid) IS
  'El caller deja un team del que es miembro. Rechaza cuentas personales '
  '(not_a_team) y al último owner (last_owner_must_transfer — usar '
  'transfer_ownership primero). Si el team era la cuenta activa, mueve '
  'active_account_id a la personal del caller.';


CREATE OR REPLACE FUNCTION public.change_member_role(
  p_account_id uuid,
  p_user_id    uuid,
  p_role       public.membership_role
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_role public.membership_role;
  v_target_role public.membership_role;
BEGIN
  -- Account is always locked before membership authorization or mutation.
  PERFORM 1 FROM public.accounts WHERE id=p_account_id FOR UPDATE;
  SELECT role INTO v_caller_role
  FROM public.accounts_memberships
  WHERE account_id = p_account_id AND user_id = (SELECT auth.uid());

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Only owner or admin can change member roles';
  END IF;

  IF p_user_id = (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'cannot_change_own_role';
  END IF;

  IF p_role = 'owner' THEN
    RAISE EXCEPTION 'use_transfer_ownership';
  END IF;

  SELECT role INTO v_target_role
  FROM public.accounts_memberships
  WHERE account_id = p_account_id AND user_id = p_user_id;

  IF v_target_role IS NULL THEN
    RAISE EXCEPTION 'User is not a member of this account';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'use_transfer_ownership';
  END IF;

  IF v_caller_role = 'admin' AND (v_target_role = 'admin' OR p_role = 'admin') THEN
    RAISE EXCEPTION 'Only the owner can manage admin roles';
  END IF;

  UPDATE public.accounts_memberships
  SET role = p_role
  WHERE account_id = p_account_id AND user_id = p_user_id;
END;
$$;

ALTER FUNCTION public.change_member_role(uuid, uuid, public.membership_role) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.change_member_role(uuid, uuid, public.membership_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.change_member_role(uuid, uuid, public.membership_role) TO authenticated;

COMMENT ON FUNCTION public.change_member_role(uuid, uuid, public.membership_role) IS
  'Cambia el rol de un miembro (nunca a/desde owner — ver transfer_ownership). '
  'owner puede asignar admin/member/viewer; admin solo member/viewer y nunca '
  'toca a otro admin. Rechaza que el caller se cambie su propio rol.';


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

ALTER FUNCTION public.transfer_ownership(uuid, uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.transfer_ownership(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_ownership(uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.transfer_ownership(uuid, uuid) IS
  'Transfiere el ownership de una cuenta de equipo. Solo el owner actual puede '
  'llamarla; el destinatario debe ser miembro. Promueve al nuevo owner ANTES '
  'de degradar al actual (a admin) para nunca dejar la cuenta sin owner ni '
  'siquiera a mitad de transacción — trg_enforce_account_owner lo exigiría '
  'igual, esto evita depender de ese orden por accidente.';


CREATE OR REPLACE FUNCTION public.revoke_invitation(p_invitation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_invitation  public.invitations%ROWTYPE;
  v_caller_role public.membership_role;
  v_account_id uuid;
BEGIN
  SELECT account_id INTO v_account_id FROM public.invitations WHERE id=p_invitation_id;
  PERFORM 1 FROM public.accounts WHERE id=v_account_id FOR UPDATE;
  SELECT * INTO v_invitation
  FROM public.invitations
  WHERE id = p_invitation_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation_not_found';
  END IF;

  IF v_invitation.status <> 'pending' THEN
    RAISE EXCEPTION 'invitation_not_pending';
  END IF;

  SELECT role INTO v_caller_role
  FROM public.accounts_memberships
  WHERE account_id = v_invitation.account_id AND user_id = (SELECT auth.uid());

  IF v_caller_role IS NULL OR v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Only owner or admin can revoke invitations';
  END IF;

  UPDATE public.invitations
  SET status = 'revoked', updated_at = now()
  WHERE id = p_invitation_id;
END;
$$;

ALTER FUNCTION public.revoke_invitation(uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.revoke_invitation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revoke_invitation(uuid) TO authenticated;

COMMENT ON FUNCTION public.revoke_invitation(uuid) IS
  'Revoca una invitación pending (deja de poder aceptarse). Solo owner/admin '
  'de la cuenta de la invitación. Idempotente en el sentido de que una '
  'invitación ya no-pending lanza invitation_not_pending en vez de silenciarse.';


-- Billing Core v2 reducer helpers and narrow mutation RPCs.
CREATE OR REPLACE FUNCTION billing.reserve_provider_event(
  p_customer_id uuid, p_event_type text, p_provider text, p_external_event_id text, p_payload jsonb
) RETURNS boolean
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO billing.events (customer_id, event_type, provider, external_event_id, payload, processed_at)
  VALUES (p_customer_id, p_event_type, p_provider, p_external_event_id,
          COALESCE(p_payload, '{}'::jsonb), now())
  ON CONFLICT (provider, external_event_id) DO NOTHING;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_subscription_updated(
  p_provider text,
  p_external_event_id text,
  p_account_id uuid,
  p_external_subscription_id text,
  p_plan_id uuid,
  p_status billing.subscription_status,
  p_current_period_start timestamptz,
  p_current_period_end timestamptz,
  p_cancel_at_period_end boolean,
  p_external_customer_id text,
  p_payload jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id uuid;
  v_subscription_id uuid;
  v_subscription_account_id uuid;
BEGIN
  SELECT subscription.id, subscription.customer_id, customer.account_id
  INTO v_subscription_id, v_customer_id, v_subscription_account_id
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id;

  IF v_subscription_id IS NULL THEN
    RAISE EXCEPTION 'billing_subscription_not_found';
  END IF;
  IF v_subscription_account_id IS DISTINCT FROM p_account_id THEN
    RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  IF NOT billing.reserve_provider_event(
    v_customer_id,
    'subscription_updated',
    p_provider,
    p_external_event_id,
    p_payload
  ) THEN
    RETURN 'duplicate';
  END IF;

  UPDATE billing.subscriptions AS subscription
  SET plan_id = COALESCE(p_plan_id, plan_id),
      -- Notices can arrive late or together: a canceled subscription never comes back,
      -- and a pending notice never undoes an authorization.
      status = CASE
        WHEN subscription.status = 'canceled' THEN subscription.status
        WHEN p_status = 'incomplete' THEN subscription.status
        ELSE p_status
      END,
      canceled_at = CASE
        WHEN p_status = 'canceled' THEN COALESCE(subscription.canceled_at, now())
        ELSE subscription.canceled_at
      END,
      current_period_start = CASE
        WHEN p_current_period_start IS NOT NULL
          AND p_current_period_end IS NOT NULL
          AND p_current_period_end > p_current_period_start
          AND (
            subscription.current_period_end IS NULL
            OR p_current_period_end > subscription.current_period_end
          )
          THEN p_current_period_start
        ELSE subscription.current_period_start
      END,
      current_period_end = CASE
        WHEN p_current_period_start IS NOT NULL
          AND p_current_period_end IS NOT NULL
          AND p_current_period_end > p_current_period_start
          AND (
            subscription.current_period_end IS NULL
            OR p_current_period_end > subscription.current_period_end
          )
          THEN p_current_period_end
        ELSE subscription.current_period_end
      END,
      cancel_at_period_end = p_cancel_at_period_end
  WHERE subscription.id = v_subscription_id;

  UPDATE billing.customers
  SET external_id = COALESCE(NULLIF(btrim(p_external_customer_id), ''), external_id)
  WHERE id = v_customer_id;

  RETURN 'applied';
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_subscription_canceled(
  p_provider text,
  p_external_event_id text,
  p_account_id uuid,
  p_external_subscription_id text,
  p_canceled_at timestamptz,
  p_access_until timestamptz,
  p_payload jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id uuid;
  v_subscription_id uuid;
  v_subscription_account_id uuid;
BEGIN
  SELECT subscription.id, subscription.customer_id, customer.account_id
  INTO v_subscription_id, v_customer_id, v_subscription_account_id
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id;

  IF v_subscription_id IS NULL THEN
    RAISE EXCEPTION 'billing_subscription_not_found';
  END IF;
  IF v_subscription_account_id IS DISTINCT FROM p_account_id THEN
    RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  IF NOT billing.reserve_provider_event(
    v_customer_id,
    'subscription_canceled',
    p_provider,
    p_external_event_id,
    p_payload
  ) THEN
    RETURN 'duplicate';
  END IF;

  UPDATE billing.subscriptions AS subscription
  SET status = 'canceled',
      canceled_at = COALESCE(p_canceled_at, subscription.canceled_at, now()),
      current_period_end = CASE
        WHEN p_access_until IS NOT NULL
          AND (
            subscription.current_period_end IS NULL
            OR p_access_until > subscription.current_period_end
          )
          THEN p_access_until
        ELSE subscription.current_period_end
      END,
      cancel_at_period_end = false
  WHERE subscription.id = v_subscription_id;

  RETURN 'applied';
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_invoice_payment_failed(
  p_provider text,
  p_external_event_id text,
  p_account_id uuid,
  p_external_subscription_id text,
  p_external_invoice_id text,
  p_external_payment_id text,
  p_status text,
  p_amount integer,
  p_currency char(3),
  p_attempted_at timestamptz,
  p_failure_code text,
  p_failure_message text,
  p_payload jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id uuid;
  v_subscription_id uuid;
  v_subscription_account_id uuid;
  v_invoice_id uuid;
  v_invoice_customer_id uuid;
  v_invoice_subscription_id uuid;
BEGIN
  IF p_status <> 'failed' THEN RAISE EXCEPTION 'billing_invalid_payment_attempt_status'; END IF;
  SELECT subscription.id, subscription.customer_id, customer.account_id
  INTO v_subscription_id, v_customer_id, v_subscription_account_id
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id;
  IF v_subscription_id IS NULL THEN RAISE EXCEPTION 'billing_subscription_not_found'; END IF;
  IF v_subscription_account_id IS DISTINCT FROM p_account_id THEN
    RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  IF NOT billing.reserve_provider_event(
    v_customer_id, 'invoice_payment_failed', p_provider, p_external_event_id, p_payload
  ) THEN RETURN 'duplicate'; END IF;

  PERFORM billing.assert_event_invoice_identity(p_provider, p_external_invoice_id, v_subscription_id);

  SELECT id, customer_id, subscription_id INTO v_invoice_id, v_invoice_customer_id, v_invoice_subscription_id
  FROM billing.invoices
  WHERE provider = p_provider AND external_invoice_id = p_external_invoice_id;

  IF FOUND AND (v_invoice_customer_id <> v_customer_id
    OR (v_invoice_subscription_id IS NOT NULL AND v_invoice_subscription_id <> v_subscription_id)) THEN
    RAISE EXCEPTION 'billing_invoice_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  INSERT INTO billing.payment_attempts (
    provider, subscription_id, invoice_id, external_payment_id, external_invoice_id,
    status, amount, currency, failure_code, failure_message, attempted_at, metadata
  ) VALUES (
    p_provider, v_subscription_id, v_invoice_id, NULLIF(btrim(p_external_payment_id), ''),
    p_external_invoice_id, 'failed', p_amount, p_currency, p_failure_code,
    p_failure_message, p_attempted_at, COALESCE(p_payload, '{}'::jsonb)
  ) ON CONFLICT (provider, external_payment_id)
    WHERE external_payment_id IS NOT NULL
  DO UPDATE SET status = EXCLUDED.status, amount = EXCLUDED.amount,
    currency = EXCLUDED.currency, failure_code = EXCLUDED.failure_code,
    failure_message = EXCLUDED.failure_message, attempted_at = EXCLUDED.attempted_at,
    metadata = EXCLUDED.metadata
  WHERE billing.payment_attempts.subscription_id = EXCLUDED.subscription_id
    AND (billing.payment_attempts.invoice_id IS NULL
      OR EXCLUDED.invoice_id IS NULL
      OR billing.payment_attempts.invoice_id = EXCLUDED.invoice_id)
    AND (billing.payment_attempts.external_invoice_id IS NULL
      OR EXCLUDED.external_invoice_id IS NULL
      OR billing.payment_attempts.external_invoice_id = EXCLUDED.external_invoice_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_payment_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;
  RETURN 'applied';
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_payment_recovered(
  p_provider text,
  p_external_event_id text,
  p_account_id uuid,
  p_external_subscription_id text,
  p_external_invoice_id text,
  p_external_payment_id text,
  p_status text,
  p_amount integer,
  p_currency char(3),
  p_recovered_at timestamptz,
  p_payload jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id uuid;
  v_subscription_id uuid;
  v_subscription_account_id uuid;
  v_invoice_id uuid;
  v_invoice_customer_id uuid;
  v_invoice_subscription_id uuid;
BEGIN
  IF p_status <> 'recovered' THEN RAISE EXCEPTION 'billing_invalid_payment_attempt_status'; END IF;
  SELECT subscription.id, subscription.customer_id, customer.account_id
  INTO v_subscription_id, v_customer_id, v_subscription_account_id
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id;
  IF v_subscription_id IS NULL THEN RAISE EXCEPTION 'billing_subscription_not_found'; END IF;
  IF v_subscription_account_id IS DISTINCT FROM p_account_id THEN
    RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  IF NOT billing.reserve_provider_event(
    v_customer_id, 'payment_recovered', p_provider, p_external_event_id, p_payload
  ) THEN RETURN 'duplicate'; END IF;

  PERFORM billing.assert_event_invoice_identity(p_provider, p_external_invoice_id, v_subscription_id);

  SELECT id, customer_id, subscription_id INTO v_invoice_id, v_invoice_customer_id, v_invoice_subscription_id
  FROM billing.invoices
  WHERE provider = p_provider AND external_invoice_id = p_external_invoice_id;

  IF FOUND AND (v_invoice_customer_id <> v_customer_id
    OR (v_invoice_subscription_id IS NOT NULL AND v_invoice_subscription_id <> v_subscription_id)) THEN
    RAISE EXCEPTION 'billing_invoice_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;

  INSERT INTO billing.payment_attempts (
    provider, subscription_id, invoice_id, external_payment_id, external_invoice_id,
    status, amount, currency, attempted_at, metadata
  ) VALUES (
    p_provider, v_subscription_id, v_invoice_id, NULLIF(btrim(p_external_payment_id), ''),
    p_external_invoice_id, 'recovered', p_amount, p_currency, p_recovered_at,
    COALESCE(p_payload, '{}'::jsonb)
  ) ON CONFLICT (provider, external_payment_id)
    WHERE external_payment_id IS NOT NULL
  DO UPDATE SET status = EXCLUDED.status, amount = EXCLUDED.amount,
    currency = EXCLUDED.currency, attempted_at = EXCLUDED.attempted_at,
    metadata = EXCLUDED.metadata
  WHERE billing.payment_attempts.subscription_id = EXCLUDED.subscription_id
    AND (billing.payment_attempts.invoice_id IS NULL
      OR EXCLUDED.invoice_id IS NULL
      OR billing.payment_attempts.invoice_id = EXCLUDED.invoice_id)
    AND (billing.payment_attempts.external_invoice_id IS NULL
      OR EXCLUDED.external_invoice_id IS NULL
      OR billing.payment_attempts.external_invoice_id = EXCLUDED.external_invoice_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_payment_identity_conflict' USING ERRCODE = 'P4B01';
  END IF;
  RETURN 'applied';
END;
$$;

REVOKE ALL ON FUNCTION billing.reserve_provider_event(uuid, text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.apply_subscription_updated(text, text, uuid, text, uuid, billing.subscription_status, timestamptz, timestamptz, boolean, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_subscription_updated(text, text, uuid, text, uuid, billing.subscription_status, timestamptz, timestamptz, boolean, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.apply_subscription_canceled(text, text, uuid, text, timestamptz, timestamptz, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_subscription_canceled(text, text, uuid, text, timestamptz, timestamptz, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.apply_invoice_payment_failed(text, text, uuid, text, text, text, text, integer, char(3), timestamptz, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_invoice_payment_failed(text, text, uuid, text, text, text, text, integer, char(3), timestamptz, text, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.apply_payment_recovered(text, text, uuid, text, text, text, text, integer, char(3), timestamptz, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_payment_recovered(text, text, uuid, text, text, text, text, integer, char(3), timestamptz, jsonb) TO service_role;

-- Mercado Pago pending-preapproval checkout state. This is deliberately not a
-- reducer: no provider event has arrived and Mercado Pago has no reusable
-- provider price in this flow.
CREATE OR REPLACE FUNCTION public.create_billing_provisional_subscription(
  p_account_id uuid,
  p_plan_id uuid,
  p_external_preapproval_id text
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id uuid;
  v_external_preapproval_id text;
BEGIN
  v_external_preapproval_id := NULLIF(btrim(p_external_preapproval_id), '');

  IF v_external_preapproval_id IS NULL THEN
    RAISE EXCEPTION 'billing_required_external_preapproval_id_missing';
  END IF;

  INSERT INTO billing.customers (account_id, provider)
  VALUES (p_account_id, 'mercadopago')
  ON CONFLICT (account_id, provider) DO UPDATE
  SET updated_at = now()
  RETURNING id INTO v_customer_id;

  INSERT INTO billing.subscriptions (
    customer_id,
    plan_id,
    status,
    current_period_start,
    current_period_end,
    cancel_at_period_end,
    canceled_at,
    provider,
    external_subscription_id
  )
  VALUES (
    v_customer_id,
    p_plan_id,
    'incomplete',
    NULL,
    NULL,
    false,
    NULL,
    'mercadopago',
    v_external_preapproval_id
  )
  ON CONFLICT (provider, external_subscription_id)
    WHERE external_subscription_id IS NOT NULL
  DO NOTHING;

  PERFORM 1
  FROM billing.subscriptions
  WHERE provider = 'mercadopago'
    AND external_subscription_id = v_external_preapproval_id
    AND customer_id = v_customer_id
    AND plan_id = p_plan_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'billing_checkout_remote_identity_already_claimed';
  END IF;

  RETURN 'applied';
END;
$$;

COMMENT ON FUNCTION public.create_billing_provisional_subscription(uuid, uuid, text) IS
  'Server-only Mercado Pago checkout write. Persists a pending-preapproval subscription as incomplete with the selected Iroko plan; it does not create a provider event or paid period.';

REVOKE ALL ON FUNCTION public.create_billing_provisional_subscription(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_billing_provisional_subscription(uuid, uuid, text)
  TO service_role;


-- Exact, authorized checkout-return confirmation for Mercado Pago.
CREATE OR REPLACE FUNCTION public.get_billing_checkout_confirmation(
  p_account_id uuid,
  p_external_subscription_id text
)
RETURNS TABLE(
  state text,
  external_subscription_id text,
  status billing.subscription_status
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_external_subscription_id text := NULLIF(btrim(p_external_subscription_id), '');
  v_status billing.subscription_status;
BEGIN
  PERFORM private.assert_account_admin(p_account_id);

  IF v_external_subscription_id IS NOT NULL THEN
    SELECT subscription.status
    INTO v_status
    FROM billing.subscriptions AS subscription
    INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
    WHERE customer.account_id = p_account_id
      AND subscription.provider = 'mercadopago'
      AND subscription.external_subscription_id = v_external_subscription_id
    LIMIT 1;
  END IF;

  RETURN QUERY
  SELECT
    CASE
      WHEN v_status = 'incomplete' THEN 'pending'
      WHEN v_status IN ('active', 'trialing', 'past_due', 'paused') THEN 'confirmed'
      WHEN v_status IN ('canceled', 'unpaid') THEN 'failed'
      ELSE 'not_found'
    END,
    COALESCE(v_external_subscription_id, p_external_subscription_id),
    v_status;
END;
$$;

ALTER FUNCTION public.get_billing_checkout_confirmation(uuid, text) OWNER TO postgres;

COMMENT ON FUNCTION public.get_billing_checkout_confirmation(uuid, text) IS
  'Returns the state of one exact Mercado Pago subscription in an owner/admin account. '
  'IDs outside the account are indistinguishable from missing IDs.';

REVOKE ALL ON FUNCTION public.get_billing_checkout_confirmation(uuid, text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_billing_checkout_confirmation(uuid, text)
  TO authenticated;

-- Service-only durable checkout coordination.
CREATE OR REPLACE FUNCTION public.reserve_billing_checkout(
  p_account_id uuid, p_plan_id uuid, p_provider text
) RETURNS TABLE(action text, intent_id uuid, url text, external_subscription_id text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_intent billing.checkout_intents%ROWTYPE;
  v_provider text := NULLIF(btrim(p_provider), '');
  -- Mercado Pago cancels pending subscriptions after three months.
  v_resume_window CONSTANT interval := interval '30 days';
  v_unknown_outcome_window CONSTANT interval := interval '30 minutes';
BEGIN
  IF v_provider IS NULL THEN RAISE EXCEPTION 'billing_provider_missing'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = p_account_id) THEN
    RAISE EXCEPTION 'billing_account_not_found';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM billing.plans WHERE id = p_plan_id AND is_active) THEN
    RAISE EXCEPTION 'billing_plan_not_found';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_account_id::text || ':' || v_provider, 0));
  -- A paused subscription grants no access but can resume charging.
  IF EXISTS (
    SELECT 1
    FROM billing.subscriptions AS subscription
    INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
    INNER JOIN billing.plans AS plan ON plan.id = subscription.plan_id
    WHERE customer.account_id = p_account_id
      AND plan.slug <> 'free'
      AND subscription.status IN ('active', 'trialing', 'past_due', 'paused')
  ) THEN
    RAISE EXCEPTION 'active_paid_subscription_exists';
  END IF;
  SELECT * INTO v_intent FROM billing.checkout_intents AS intent
  WHERE intent.account_id = p_account_id AND intent.provider = v_provider
    AND intent.status IN ('reserved', 'pending', 'needs_review')
  ORDER BY intent.created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_intent.external_subscription_id IS NOT NULL THEN
      IF v_intent.plan_id = p_plan_id AND v_intent.status = 'pending'
        AND v_intent.checkout_url IS NOT NULL
        AND v_intent.created_at > now() - v_resume_window THEN
        RETURN QUERY SELECT 'resume'::text, v_intent.id, v_intent.checkout_url,
          v_intent.external_subscription_id;
      ELSE
        -- The caller must cancel this unpaid subscription before reserving again.
        RETURN QUERY SELECT 'replace'::text, v_intent.id, NULL::text,
          v_intent.external_subscription_id;
      END IF;
      RETURN;
    END IF;
    IF v_intent.status = 'reserved' AND v_intent.lease_expires_at > now() THEN
      RETURN QUERY SELECT 'processing'::text, v_intent.id, NULL::text, NULL::text;
      RETURN;
    END IF;
    IF v_intent.created_at > now() - v_unknown_outcome_window THEN
      UPDATE billing.checkout_intents AS intent
      SET status = 'needs_review', lease_expires_at = NULL,
        failure_code = 'creation_lease_expired'
      WHERE intent.id = v_intent.id AND intent.status = 'reserved';
      RETURN QUERY SELECT 'needs_review'::text, v_intent.id, NULL::text, NULL::text;
      RETURN;
    END IF;
    -- Nobody received its payment page, so it can never charge.
    UPDATE billing.checkout_intents AS intent
    SET status = 'canceled', lease_expires_at = NULL, failure_code = 'creation_never_confirmed'
    WHERE intent.id = v_intent.id;
  END IF;
  INSERT INTO billing.checkout_intents (
    account_id, plan_id, provider, status, lease_expires_at
  ) VALUES (
    p_account_id, p_plan_id, v_provider, 'reserved', now() + interval '2 minutes'
  ) RETURNING * INTO v_intent;
  RETURN QUERY SELECT 'create'::text, v_intent.id, NULL::text, NULL::text;
END;
$$;

-- Schedules (or, with a null plan, undoes) the plan that starts with the next charge.
CREATE OR REPLACE FUNCTION public.set_billing_pending_plan(
  p_account_id uuid, p_provider text, p_external_subscription_id text,
  p_plan_id uuid DEFAULT NULL, p_amount integer DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_subscription billing.subscriptions%ROWTYPE;
BEGIN
  SELECT subscription.* INTO v_subscription
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE customer.account_id = p_account_id
    AND subscription.provider = p_provider
    AND subscription.external_subscription_id = p_external_subscription_id
  FOR UPDATE OF subscription;
  IF NOT FOUND THEN RAISE EXCEPTION 'billing_subscription_not_found'; END IF;

  IF p_plan_id IS NULL THEN
    UPDATE billing.subscriptions
    SET pending_plan_id = NULL, pending_plan_amount = NULL, pending_plan_requested_at = NULL
    WHERE id = v_subscription.id;
    RETURN 'cleared';
  END IF;

  IF v_subscription.status <> 'active' THEN
    RAISE EXCEPTION 'billing_subscription_not_active';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'billing_pending_plan_amount_invalid';
  END IF;
  IF p_plan_id = v_subscription.plan_id THEN RAISE EXCEPTION 'billing_plan_unchanged'; END IF;
  IF NOT EXISTS (SELECT 1 FROM billing.plans WHERE id = p_plan_id AND is_active) THEN
    RAISE EXCEPTION 'billing_plan_not_found';
  END IF;
  -- The provider already charges the scheduled price: replacing it here could keep
  -- a plan that is no longer being paid. It must be undone first.
  IF v_subscription.pending_plan_id IS NOT NULL THEN
    IF v_subscription.pending_plan_id = p_plan_id AND v_subscription.pending_plan_amount = p_amount THEN
      RETURN 'scheduled';
    END IF;
    RAISE EXCEPTION 'billing_plan_change_pending';
  END IF;

  UPDATE billing.subscriptions
  SET pending_plan_id = p_plan_id, pending_plan_amount = p_amount, pending_plan_requested_at = now()
  WHERE id = v_subscription.id;
  RETURN 'scheduled';
END;
$$;
COMMENT ON FUNCTION public.set_billing_pending_plan(uuid, text, text, uuid, integer) IS
  'Service-only. Stores the plan and price that start with the next paid charge; private.apply_billing_pending_plan() applies them. A null plan undoes the change.';
REVOKE ALL ON FUNCTION public.set_billing_pending_plan(uuid, text, text, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_billing_pending_plan(uuid, text, text, uuid, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.attach_billing_checkout_remote(
  p_intent_id uuid, p_external_subscription_id text, p_checkout_url text
) RETURNS text LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.attach_billing_checkout_remote(
    p_intent_id, p_external_subscription_id, p_checkout_url
  );
$$;

CREATE OR REPLACE FUNCTION public.mark_billing_checkout_failed(
  p_intent_id uuid, p_failure_code text, p_outcome_unknown boolean
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_status text;
BEGIN
  IF NULLIF(btrim(p_failure_code), '') IS NULL OR char_length(p_failure_code) > 100 THEN
    RAISE EXCEPTION 'billing_checkout_failure_code_invalid';
  END IF;
  UPDATE billing.checkout_intents
  SET status = CASE WHEN p_outcome_unknown THEN 'needs_review' ELSE 'failed' END,
    failure_code = btrim(p_failure_code), lease_expires_at = NULL
  WHERE id = p_intent_id AND status IN ('reserved', 'pending', 'needs_review')
  RETURNING status INTO v_status;
  IF v_status IS NULL THEN RAISE EXCEPTION 'billing_checkout_intent_not_open'; END IF;
  RETURN v_status;
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_billing_checkout_reference(
  p_external_reference uuid,
  p_external_subscription_id text
) RETURNS TABLE(account_id uuid, checkout_intent_id uuid, subscription_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_intent billing.checkout_intents%ROWTYPE;
  v_account_id uuid;
  v_subscription_id uuid;
BEGIN
  IF NULLIF(btrim(p_external_subscription_id), '') IS NULL THEN
    RAISE EXCEPTION 'billing_required_external_subscription_id_missing';
  END IF;

  SELECT * INTO v_intent
  FROM billing.checkout_intents
  WHERE id = p_external_reference
    AND provider = 'mercadopago'
  FOR UPDATE;

  IF FOUND THEN
    IF v_intent.external_subscription_id IS NOT NULL
      AND v_intent.external_subscription_id <> btrim(p_external_subscription_id) THEN
      RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
    END IF;
    IF v_intent.external_subscription_id IS NULL THEN
      BEGIN
        PERFORM private.attach_billing_checkout_remote(v_intent.id, p_external_subscription_id, NULL);
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'billing_checkout_remote_identity_already_claimed' THEN RAISE; END IF;
        RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
      END;
    END IF;

    SELECT customer.account_id, subscription.id INTO v_account_id, v_subscription_id
    FROM billing.subscriptions AS subscription
    INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
    WHERE subscription.provider = 'mercadopago'
      AND subscription.external_subscription_id = btrim(p_external_subscription_id);

    IF v_subscription_id IS NOT NULL THEN
      IF v_account_id IS DISTINCT FROM v_intent.account_id THEN
        RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
      END IF;
      RETURN QUERY SELECT v_intent.account_id, v_intent.id, v_subscription_id;
    END IF;
    RETURN;
  END IF;

  SELECT customer.account_id, subscription.id
  INTO v_account_id, v_subscription_id
  FROM billing.subscriptions AS subscription
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  WHERE subscription.provider = 'mercadopago'
    AND subscription.external_subscription_id = btrim(p_external_subscription_id);

  IF v_subscription_id IS NOT NULL THEN
    IF v_account_id IS DISTINCT FROM p_external_reference THEN
      RAISE EXCEPTION 'billing_subscription_identity_conflict' USING ERRCODE = 'P4B01';
    END IF;
    RETURN QUERY SELECT v_account_id, NULL::uuid, v_subscription_id;
  END IF;
END;
$$;

COMMENT ON FUNCTION public.reserve_billing_checkout(uuid, uuid, text) IS
  'Service-only atomic claim. Actions: create, resume, processing, needs_review (unknown outcome, retried after 30 minutes) and replace (the caller must cancel external_subscription_id at the provider first).';
COMMENT ON FUNCTION public.attach_billing_checkout_remote(uuid, text, text) IS
  'Service-only atomic attachment of provider identity, hosted URL and provisional subscription.';
COMMENT ON FUNCTION public.mark_billing_checkout_failed(uuid, text, boolean) IS
  'Service-only classification of deterministic failure versus unknown remote outcome.';
COMMENT ON FUNCTION public.resolve_billing_checkout_reference(uuid, text) IS
  'Service-only resolver for intent references and exact pre-intent account/subscription pairs.';

REVOKE ALL ON FUNCTION public.reserve_billing_checkout(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.attach_billing_checkout_remote(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_billing_checkout_failed(uuid, text, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolve_billing_checkout_reference(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_billing_checkout(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.attach_billing_checkout_remote(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_billing_checkout_failed(uuid, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.resolve_billing_checkout_reference(uuid, text) TO service_role;

-- Service-only recovery queue and financial anomaly persistence.
CREATE OR REPLACE FUNCTION public.enqueue_billing_recovery_job(
  p_provider text, p_resource_type text, p_resource_id text, p_reason text, p_external_event_id text
) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid;
BEGIN
  IF p_resource_type <> 'payment' OR p_reason NOT IN ('unlinked_payment','payment_pending')
    OR NULLIF(btrim(p_provider),'') IS NULL OR NULLIF(btrim(p_resource_id),'') IS NULL
    OR NULLIF(btrim(p_external_event_id),'') IS NULL THEN RAISE EXCEPTION 'billing_recovery_job_invalid'; END IF;
  INSERT INTO billing.recovery_jobs(provider,resource_type,resource_id,reason,external_event_id)
  VALUES(btrim(p_provider),p_resource_type,btrim(p_resource_id),p_reason,btrim(p_external_event_id))
  ON CONFLICT(provider,resource_type,resource_id,reason) DO UPDATE
    SET external_event_id=billing.recovery_jobs.external_event_id RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

DROP FUNCTION IF EXISTS public.upsert_billing_financial_anomaly(
  text, text, text, text, uuid, uuid
);

CREATE OR REPLACE FUNCTION public.upsert_billing_financial_anomaly(
  p_provider text, p_anomaly_type text, p_external_resource_id text,
  p_observed_status text DEFAULT NULL, p_account_id uuid DEFAULT NULL,
  p_subscription_id uuid DEFAULT NULL, p_original_amount integer DEFAULT NULL,
  p_affected_amount integer DEFAULT NULL, p_currency text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid;
BEGIN
  IF p_anomaly_type NOT IN ('refund','partial_refund','chargeback','mediation','status_divergence','unresolved_payment','claim')
    OR NULLIF(btrim(p_provider),'') IS NULL OR NULLIF(btrim(p_external_resource_id),'') IS NULL
    OR p_original_amount < 0 OR p_affected_amount < 0
    OR (p_original_amount IS NOT NULL AND p_affected_amount IS NOT NULL AND p_affected_amount > p_original_amount)
    OR (p_currency IS NOT NULL AND p_currency !~ '^[A-Z]{3}$')
    THEN RAISE EXCEPTION 'billing_financial_anomaly_invalid'; END IF;
  INSERT INTO billing.financial_anomalies(
    provider,anomaly_type,external_resource_id,observed_status,account_id,subscription_id,
    original_amount,affected_amount,currency
  ) VALUES(
    btrim(p_provider),p_anomaly_type,btrim(p_external_resource_id),left(p_observed_status,100),
    p_account_id,p_subscription_id,p_original_amount,p_affected_amount,p_currency
  )
  ON CONFLICT(provider,anomaly_type,external_resource_id) WHERE status='open' DO UPDATE SET
    last_seen_at=now(), occurrence_count=billing.financial_anomalies.occurrence_count+1,
    observed_status=COALESCE(EXCLUDED.observed_status,billing.financial_anomalies.observed_status),
    account_id=COALESCE(EXCLUDED.account_id,billing.financial_anomalies.account_id),
    subscription_id=COALESCE(EXCLUDED.subscription_id,billing.financial_anomalies.subscription_id),
    original_amount=COALESCE(EXCLUDED.original_amount,billing.financial_anomalies.original_amount),
    affected_amount=COALESCE(EXCLUDED.affected_amount,billing.financial_anomalies.affected_amount),
    currency=COALESCE(EXCLUDED.currency,billing.financial_anomalies.currency)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_billing_recovery_jobs(p_batch_size integer,p_visibility_seconds integer)
RETURNS TABLE(id uuid,provider text,resource_type text,resource_id text,reason text,attempt_count integer,lease_token uuid,lease_expires_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_batch_size IS NULL OR p_visibility_seconds IS NULL OR p_batch_size<1 OR p_batch_size>20 OR p_visibility_seconds<30 OR p_visibility_seconds>3600
    THEN RAISE EXCEPTION 'billing_recovery_claim_invalid'; END IF;
  RETURN QUERY WITH candidates AS (
    SELECT job.id FROM billing.recovery_jobs job
    WHERE (job.status='pending' AND job.next_attempt_at<=now())
       OR (job.status='processing' AND job.lease_expires_at<=clock_timestamp())
    ORDER BY job.next_attempt_at,job.created_at LIMIT p_batch_size FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE billing.recovery_jobs job SET status='processing',locked_at=now(),lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+make_interval(secs=>p_visibility_seconds),attempt_count=LEAST(job.attempt_count+1,5)
    FROM candidates WHERE job.id=candidates.id
    RETURNING job.id,job.provider,job.resource_type,job.resource_id,job.reason,job.attempt_count,job.lease_token,job.lease_expires_at
  ) SELECT * FROM claimed;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_billing_recovery_job(
  p_job_id uuid,p_outcome text,p_last_error_code text DEFAULT NULL
) RETURNS TABLE(status text,anomaly_created boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job billing.recovery_jobs%ROWTYPE; v_anomaly_id uuid; v_delay_minutes integer;
BEGIN
  IF p_outcome NOT IN ('event','unrelated','anomaly','pending','error') THEN RAISE EXCEPTION 'billing_recovery_outcome_invalid'; END IF;
  SELECT * INTO v_job FROM billing.recovery_jobs WHERE id=p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'processing' THEN RAISE EXCEPTION 'billing_recovery_job_not_processing'; END IF;
  IF p_outcome IN ('event','unrelated','anomaly') THEN
    UPDATE billing.recovery_jobs SET status='resolved',resolution=p_outcome,locked_at=NULL,
      last_error_code=left(p_last_error_code,100) WHERE id=p_job_id;
    RETURN QUERY SELECT 'resolved'::text,false; RETURN;
  END IF;
  IF v_job.attempt_count>=5 THEN
    UPDATE billing.recovery_jobs SET status='exhausted',locked_at=NULL,
      last_error_code=left(COALESCE(p_last_error_code,p_outcome),100) WHERE id=p_job_id;
    INSERT INTO billing.financial_anomalies(provider,anomaly_type,external_resource_id,observed_status)
    VALUES(v_job.provider,'unresolved_payment',v_job.resource_id,left(p_last_error_code,100))
    ON CONFLICT(provider,anomaly_type,external_resource_id)
      WHERE billing.financial_anomalies.status='open' DO NOTHING RETURNING id INTO v_anomaly_id;
    RETURN QUERY SELECT 'exhausted'::text,v_anomaly_id IS NOT NULL; RETURN;
  END IF;
  v_delay_minutes := (ARRAY[1,5,15,60,360])[GREATEST(v_job.attempt_count,1)];
  UPDATE billing.recovery_jobs SET status='pending',locked_at=NULL,
    next_attempt_at=now()+make_interval(mins=>v_delay_minutes),
    last_error_code=left(COALESCE(p_last_error_code,p_outcome),100) WHERE id=p_job_id;
  RETURN QUERY SELECT 'pending'::text,false;
END;
$$;

CREATE OR REPLACE FUNCTION private.resolve_billing_financial_anomaly(p_anomaly_id uuid,p_resolution_code text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NULLIF(btrim(p_resolution_code),'') IS NULL OR char_length(p_resolution_code)>100
    THEN RAISE EXCEPTION 'billing_anomaly_resolution_invalid'; END IF;
  UPDATE billing.financial_anomalies SET status='resolved',resolved_at=now(),resolution_code=btrim(p_resolution_code)
    WHERE id=p_anomaly_id AND status='open';
  IF NOT FOUND THEN RAISE EXCEPTION 'billing_anomaly_not_open'; END IF;
  RETURN 'resolved';
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_billing_recovery_job(text,text,text,text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.upsert_billing_financial_anomaly(text,text,text,text,uuid,uuid,integer,integer,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.claim_billing_recovery_jobs(integer,integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.complete_billing_recovery_job(uuid,text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.resolve_billing_financial_anomaly(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_billing_recovery_job(text,text,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.upsert_billing_financial_anomaly(text,text,text,text,uuid,uuid,integer,integer,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_billing_recovery_jobs(integer,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_billing_recovery_job(uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.apply_billing_reconciliation_snapshot(
  p_provider text,p_external_event_id text,p_account_id uuid,p_external_subscription_id text,p_plan_id uuid,
  p_status billing.subscription_status,p_current_period_start timestamptz,p_current_period_end timestamptz,
  p_cancel_at_period_end boolean,p_external_customer_id text,p_payload jsonb,p_expected_subscription_updated_at timestamptz
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$ DECLARE v_updated_at timestamptz; BEGIN
  SELECT s.updated_at INTO v_updated_at FROM billing.subscriptions s JOIN billing.customers c ON c.id=s.customer_id
  WHERE c.account_id=p_account_id AND s.provider=p_provider AND s.external_subscription_id=p_external_subscription_id FOR UPDATE OF s;
  IF NOT FOUND THEN RAISE EXCEPTION 'billing_subscription_not_found'; END IF;
  IF v_updated_at IS DISTINCT FROM p_expected_subscription_updated_at THEN RETURN 'stale'; END IF;
  RETURN public.apply_subscription_updated(p_provider,p_external_event_id,p_account_id,p_external_subscription_id,p_plan_id,
    p_status,p_current_period_start,p_current_period_end,p_cancel_at_period_end,p_external_customer_id,p_payload);
END;$$;
CREATE OR REPLACE FUNCTION public.record_billing_worker_result(p_mode text,p_request_id text,p_status_code integer,p_summary jsonb)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$ BEGIN
  IF p_mode NOT IN ('recovery','reconciliation','checkout_watch') OR p_status_code NOT BETWEEN 100 AND 599 OR jsonb_typeof(COALESCE(p_summary,'{}'))<>'object'
    THEN RAISE EXCEPTION 'billing_worker_result_invalid'; END IF;
  INSERT INTO private.billing_worker_health(mode,request_id,last_invoked_at,last_completed_at,last_status_code,last_summary)
  VALUES(p_mode,left(p_request_id,100),now(),now(),p_status_code,COALESCE(p_summary,'{}')) ON CONFLICT(mode) DO UPDATE SET
    request_id=EXCLUDED.request_id,last_invoked_at=EXCLUDED.last_invoked_at,last_completed_at=EXCLUDED.last_completed_at,
    last_status_code=EXCLUDED.last_status_code,last_summary=EXCLUDED.last_summary,updated_at=now(); RETURN 'recorded';
END;$$;
REVOKE ALL ON FUNCTION public.apply_billing_reconciliation_snapshot(text,text,uuid,text,uuid,billing.subscription_status,timestamptz,timestamptz,boolean,text,jsonb,timestamptz) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.record_billing_worker_result(text,text,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_billing_reconciliation_snapshot(text,text,uuid,text,uuid,billing.subscription_status,timestamptz,timestamptz,boolean,text,jsonb,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_billing_worker_result(text,text,integer,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_billing_activation_report(
  p_provider text,
  p_external_subscription_id text
)
RETURNS TABLE(account_id uuid, plan_slug text, plan_interval text)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE billing.checkout_intents AS intent
  SET activation_reported_at = now()
  FROM billing.plans AS plan
  WHERE plan.id = intent.plan_id
    AND intent.provider = p_provider
    AND intent.external_subscription_id = p_external_subscription_id
    AND intent.status = 'confirmed'
    AND intent.resolved_at IS NULL
    AND intent.activation_reported_at IS NULL
  RETURNING intent.account_id, plan.slug, plan."interval"::text;
$$;

COMMENT ON FUNCTION public.claim_billing_activation_report(text, text) IS
  'Atomically claims the activation report of a confirmed checkout. Returns one row exactly once per checkout. SECURITY DEFINER, service_role only.';

CREATE OR REPLACE FUNCTION public.get_stalled_billing_checkouts(p_batch_size integer)
RETURNS TABLE(
  intent_id uuid,
  account_id uuid,
  provider text,
  external_subscription_id text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'billing_stalled_checkouts_batch_invalid';
  END IF;
  -- Newest first: abandoned checkouts must not crowd out a fresh incident.
  RETURN QUERY
  SELECT intent.id, intent.account_id, intent.provider,
         intent.external_subscription_id, intent.created_at
  FROM billing.checkout_intents AS intent
  WHERE intent.status = 'pending'
    AND intent.external_subscription_id IS NOT NULL
    AND intent.created_at <= now() - interval '5 minutes'
    AND intent.created_at > now() - interval '24 hours'
  ORDER BY intent.created_at DESC, intent.id
  LIMIT p_batch_size;
END;
$$;

COMMENT ON FUNCTION public.get_stalled_billing_checkouts(integer) IS
  'Checkouts still pending between 5 minutes and 24 hours after creation, for the checkout_watch worker mode. SECURITY DEFINER, service_role only.';

REVOKE ALL ON FUNCTION public.claim_billing_activation_report(text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.get_stalled_billing_checkouts(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_billing_activation_report(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_stalled_billing_checkouts(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_billing_reconciliation_candidates(
  p_batch_size integer,
  p_visibility_seconds integer,
  p_worker_id text
) RETURNS TABLE(
  subscription_id uuid,
  account_id uuid,
  provider text,
  external_subscription_id text,
  subscription_updated_at timestamptz,
  invoice_watermark timestamptz,
  scan_cursor text,
  scan_watermark timestamptz
) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_worker_id text := btrim(p_worker_id);
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 20 THEN
    RAISE EXCEPTION 'billing_reconciliation_batch_invalid';
  END IF;
  IF p_visibility_seconds IS NULL OR p_visibility_seconds < 30 OR p_visibility_seconds > 1800 THEN
    RAISE EXCEPTION 'billing_reconciliation_visibility_invalid';
  END IF;
  IF NULLIF(v_worker_id, '') IS NULL OR char_length(v_worker_id) > 100 THEN
    RAISE EXCEPTION 'billing_reconciliation_worker_invalid';
  END IF;
  RETURN QUERY
  WITH candidates AS MATERIALIZED (
    SELECT state.subscription_id
    FROM billing.reconciliation_state AS state
    INNER JOIN billing.subscriptions AS subscription ON subscription.id = state.subscription_id
    WHERE state.next_scan_at <= now()
      AND (state.lease_owner IS NULL OR state.lease_expires_at <= now())
      AND subscription.status IN ('incomplete','trialing','active','past_due','paused')
      AND NULLIF(btrim(subscription.external_subscription_id), '') IS NOT NULL
    ORDER BY state.next_scan_at, state.subscription_id
    FOR UPDATE OF state SKIP LOCKED
    LIMIT p_batch_size
  ), claimed AS (
    UPDATE billing.reconciliation_state AS state
    SET lease_owner = v_worker_id,
      lease_expires_at = now() + make_interval(secs => p_visibility_seconds)
    FROM candidates
    WHERE state.subscription_id = candidates.subscription_id
    RETURNING state.subscription_id
  )
  SELECT subscription.id, customer.account_id, subscription.provider,
    subscription.external_subscription_id, subscription.updated_at,
    state.invoice_watermark, state.scan_cursor, state.scan_watermark
  FROM claimed
  INNER JOIN billing.reconciliation_state AS state ON state.subscription_id = claimed.subscription_id
  INNER JOIN billing.subscriptions AS subscription ON subscription.id = claimed.subscription_id
  INNER JOIN billing.customers AS customer ON customer.id = subscription.customer_id
  ORDER BY state.next_scan_at, state.subscription_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_billing_reconciliation_candidate(
  p_subscription_id uuid,
  p_worker_id text,
  p_outcome text,
  p_provider_watermark timestamptz,
  p_next_cursor text,
  p_error_code text
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_state billing.reconciliation_state%ROWTYPE;
  v_worker_id text := btrim(p_worker_id);
  v_error_code text := left(NULLIF(btrim(p_error_code), ''), 100);
  v_failure_delay_minutes integer;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('completed','deferred','failed','skipped') THEN
    RAISE EXCEPTION 'billing_reconciliation_outcome_invalid';
  END IF;
  IF NULLIF(v_worker_id, '') IS NULL OR char_length(v_worker_id) > 100 THEN
    RAISE EXCEPTION 'billing_reconciliation_worker_invalid';
  END IF;
  IF p_outcome = 'failed' AND NULLIF(btrim(p_error_code), '') IS NULL THEN
    RAISE EXCEPTION 'billing_reconciliation_error_code_required';
  END IF;
  SELECT state.* INTO v_state
  FROM billing.reconciliation_state AS state
  WHERE state.subscription_id = p_subscription_id
  FOR UPDATE;
  IF NOT FOUND OR v_state.lease_owner IS DISTINCT FROM v_worker_id
    OR v_state.lease_expires_at IS NULL OR v_state.lease_expires_at <= now() THEN
    RAISE EXCEPTION 'billing_reconciliation_lease_not_owned';
  END IF;
  IF p_outcome = 'completed' AND p_next_cursor IS NULL THEN
    UPDATE billing.reconciliation_state
    SET next_scan_at = now() + interval '1 hour', lease_owner = NULL, lease_expires_at = NULL,
      invoice_watermark = GREATEST(v_state.invoice_watermark, v_state.scan_watermark, p_provider_watermark),
      scan_cursor = NULL, failure_count = 0, scan_watermark = NULL, last_error_code = NULL,
      last_completed_at = now()
    WHERE subscription_id = p_subscription_id;
  ELSIF p_outcome = 'completed' THEN
    UPDATE billing.reconciliation_state
    SET next_scan_at = now() + interval '1 hour', lease_owner = NULL, lease_expires_at = NULL,
      scan_cursor = p_next_cursor,
      scan_watermark = GREATEST(v_state.scan_watermark, p_provider_watermark),
      last_error_code = v_error_code
    WHERE subscription_id = p_subscription_id;
  ELSIF p_outcome = 'deferred' THEN
    UPDATE billing.reconciliation_state
    SET next_scan_at = now() + interval '1 minute', lease_owner = NULL, lease_expires_at = NULL,
      scan_cursor = COALESCE(p_next_cursor, v_state.scan_cursor),
      scan_watermark = GREATEST(v_state.scan_watermark, p_provider_watermark),
      last_error_code = v_error_code
    WHERE subscription_id = p_subscription_id;
  ELSIF p_outcome = 'failed' THEN
    v_failure_delay_minutes := LEAST(60, power(2, v_state.failure_count + 1)::integer);
    UPDATE billing.reconciliation_state
    SET next_scan_at = now() + make_interval(mins => v_failure_delay_minutes),
      lease_owner = NULL, lease_expires_at = NULL,
      failure_count = LEAST(10, v_state.failure_count + 1), last_error_code = v_error_code
    WHERE subscription_id = p_subscription_id;
  ELSE
    UPDATE billing.reconciliation_state
    SET next_scan_at = now() + interval '6 hours', lease_owner = NULL, lease_expires_at = NULL,
      scan_cursor = NULL, failure_count = 0, scan_watermark = NULL, last_error_code = NULL,
      last_completed_at = now()
    WHERE subscription_id = p_subscription_id;
  END IF;
  RETURN p_outcome;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_billing_reconciliation_candidates(integer,integer,text)
  FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.complete_billing_reconciliation_candidate(uuid,text,text,timestamptz,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_billing_reconciliation_candidates(integer,integer,text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_billing_reconciliation_candidate(uuid,text,text,timestamptz,text,text)
  TO service_role;

-- Plan 014 T1: replace permissive membership writes in place.
-- Reads remain scoped to live tenant memberships. JWT role claims are not authority.
ALTER POLICY "Users can insert routines to their accounts" ON public.robot_routines
  TO authenticated WITH CHECK (private.get_user_role(account_id, (SELECT auth.uid())) IN ('owner', 'admin', 'member'));
ALTER POLICY "Users can update routines of their accounts" ON public.robot_routines
  TO authenticated USING (private.get_user_role(account_id, (SELECT auth.uid())) IN ('owner', 'admin', 'member')) WITH CHECK (private.get_user_role(account_id, (SELECT auth.uid())) IN ('owner', 'admin', 'member'));
ALTER POLICY "Users can delete routines of their accounts" ON public.robot_routines
  TO authenticated USING (private.get_user_role(account_id, (SELECT auth.uid())) = 'owner');

ALTER POLICY "Users can insert contacts to their accounts" ON public.robot_contacts
  TO authenticated WITH CHECK (private.get_user_role(account_id, (SELECT auth.uid())) IN ('owner', 'admin', 'member'));
ALTER POLICY "Users can update contacts of their accounts" ON public.robot_contacts
  TO authenticated USING (private.get_user_role(account_id, (SELECT auth.uid())) IN ('owner', 'admin', 'member')) WITH CHECK (private.get_user_role(account_id, (SELECT auth.uid())) IN ('owner', 'admin', 'member'));
ALTER POLICY "Users can delete contacts of their accounts" ON public.robot_contacts
  TO authenticated USING (private.get_user_role(account_id, (SELECT auth.uid())) = 'owner');

ALTER POLICY "Users can insert memories to their accounts" ON public.robot_memories
  TO authenticated WITH CHECK (private.get_user_role(account_id, (SELECT auth.uid())) IN ('owner', 'admin', 'member'));
ALTER POLICY "Users can update memories of their accounts" ON public.robot_memories
  TO authenticated USING (private.get_user_role(account_id, (SELECT auth.uid())) IN ('owner', 'admin', 'member')) WITH CHECK (private.get_user_role(account_id, (SELECT auth.uid())) IN ('owner', 'admin', 'member'));
ALTER POLICY "Users can delete memories of their accounts" ON public.robot_memories
  TO authenticated USING (private.get_user_role(account_id, (SELECT auth.uid())) = 'owner');

-- Plan 012.1: API roles keep their existing CRUD grants and RLS contracts.
REVOKE REFERENCES, TRIGGER, TRUNCATE, MAINTAIN ON TABLE
  public.accounts,
  public.accounts_memberships,
  public.announcements,
  public.api_keys,
  public.auth_recovery_codes,
  public.documents,
  public.feature_flag_overrides,
  public.feature_flags,
  public.impersonation_sessions,
  public.invitations,
  public.memberships_history,
  public.notifications,
  public.platform_admins,
  public.profiles,
  public.projects,
  public.robot_contacts,
  public.robot_memories,
  public.robot_routines,
  public.webhook_deliveries,
  public.webhook_endpoints
FROM anon, authenticated;

-- Apply the same boundary to tables created by postgres in this schema.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE REFERENCES, TRIGGER, TRUNCATE, MAINTAIN ON TABLES FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.apply_billing_recovery_result(p_job_id uuid,p_lease_token uuid,p_result jsonb)
RETURNS TABLE(status text,anomaly_created boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job billing.recovery_jobs%ROWTYPE; v_event jsonb; v_observation jsonb; v_kind text; v_plan_id uuid; v_conflict text; v_conflict_resource text; v_account_id uuid; v_correlation_failed boolean := false;
BEGIN
 SELECT * INTO v_job FROM billing.recovery_jobs WHERE id=p_job_id FOR UPDATE;
 IF NOT FOUND OR v_job.status<>'processing' OR p_lease_token IS NULL
 OR v_job.lease_token IS DISTINCT FROM p_lease_token OR v_job.lease_expires_at IS NULL
 OR v_job.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'billing_recovery_lease_not_owned'; END IF;
 v_kind:=p_result->>'kind';
 IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR v_kind IS NULL OR v_kind NOT IN ('event','anomaly','pending','unrelated','error') THEN RAISE EXCEPTION 'billing_recovery_result_invalid'; END IF;
 IF v_kind='event' THEN
 v_event:=p_result->'event';
 IF jsonb_typeof(v_event) IS DISTINCT FROM 'object' OR (v_event->>'provider') IS DISTINCT FROM v_job.provider
 OR COALESCE(v_event->>'externalPaymentId',v_event#>>'{raw,payment,id}',v_event#>>'{raw,id}') IS DISTINCT FROM v_job.resource_id
 OR NULLIF(v_event->>'accountId','') IS NULL OR NULLIF(v_event->>'externalEventId','') IS NULL
 OR NULLIF(v_event->>'externalSubscriptionId','') IS NULL THEN RAISE EXCEPTION 'billing_recovery_result_invalid'; END IF;
 IF v_event->>'type'='subscription_created' OR v_event->>'externalPriceId' IS NOT NULL THEN
 SELECT plan_id INTO v_plan_id FROM public.resolve_billing_plan_by_external_price(v_job.provider,v_event->>'externalPriceId');
 IF v_plan_id IS NULL THEN RAISE EXCEPTION 'billing_recovery_result_invalid'; END IF;
 END IF;
BEGIN
 IF v_job.provider = 'mercadopago' THEN
   SELECT resolved.account_id INTO v_account_id
   FROM public.resolve_billing_checkout_reference(
     (v_event->>'accountId')::uuid, v_event->>'externalSubscriptionId'
   ) AS resolved;
   IF v_account_id IS NULL THEN
     RAISE EXCEPTION 'billing_recovery_correlation_missing' USING ERRCODE = 'P4B02';
   END IF;
   v_event := jsonb_set(v_event, '{accountId}', to_jsonb(v_account_id));
 END IF;
IF v_event->>'type'='subscription_created' THEN
 PERFORM public.apply_subscription_created(p_provider => v_event->>'provider',
p_external_event_id => v_event->>'externalEventId',
p_account_id => (v_event->>'accountId')::uuid,
p_plan_id => v_plan_id,
p_external_subscription_id => v_event->>'externalSubscriptionId',
p_status => (v_event->>'status')::billing.subscription_status,
p_current_period_start => (v_event->>'currentPeriodStart')::timestamptz,
p_current_period_end => (v_event->>'currentPeriodEnd')::timestamptz,
p_cancel_at_period_end => (v_event->>'cancelAtPeriodEnd')::boolean,
p_external_customer_id => v_event->>'externalCustomerId',
p_payload => v_event->'raw');
ELSIF v_event->>'type'='subscription_updated' THEN
 PERFORM public.apply_subscription_updated(p_provider => v_event->>'provider',
p_external_event_id => v_event->>'externalEventId',
p_account_id => (v_event->>'accountId')::uuid,
p_external_subscription_id => v_event->>'externalSubscriptionId',
p_plan_id => v_plan_id,
p_status => (v_event->>'status')::billing.subscription_status,
p_current_period_start => (v_event->>'currentPeriodStart')::timestamptz,
p_current_period_end => (v_event->>'currentPeriodEnd')::timestamptz,
p_cancel_at_period_end => (v_event->>'cancelAtPeriodEnd')::boolean,
p_external_customer_id => v_event->>'externalCustomerId',
p_payload => v_event->'raw');
ELSIF v_event->>'type'='subscription_canceled' THEN
 PERFORM public.apply_subscription_canceled(p_provider => v_event->>'provider',
p_external_event_id => v_event->>'externalEventId',
p_account_id => (v_event->>'accountId')::uuid,
p_external_subscription_id => v_event->>'externalSubscriptionId',
p_canceled_at => (v_event->>'canceledAt')::timestamptz,
p_access_until => (v_event->>'accessUntil')::timestamptz,
p_payload => v_event->'raw');
ELSIF v_event->>'type'='invoice_paid' THEN
 PERFORM public.apply_invoice_paid(p_provider => v_event->>'provider',
p_external_event_id => v_event->>'externalEventId',
p_account_id => (v_event->>'accountId')::uuid,
p_external_subscription_id => v_event->>'externalSubscriptionId',
p_external_invoice_id => v_event->>'externalInvoiceId',
p_external_payment_id => v_event->>'externalPaymentId',
p_amount_paid => (v_event->>'amountPaid')::integer,
p_currency => v_event->>'currency',
p_period_start => (v_event->>'periodStart')::timestamptz,
p_period_end => (v_event->>'periodEnd')::timestamptz,
p_paid_at => (v_event->>'paidAt')::timestamptz,
p_hosted_url => v_event->>'hostedUrl',
p_pdf_url => v_event->>'pdfUrl',
p_payload => v_event->'raw');
ELSIF v_event->>'type'='invoice_payment_failed' THEN
 PERFORM public.apply_invoice_payment_failed(p_provider => v_event->>'provider',
p_external_event_id => v_event->>'externalEventId',
p_account_id => (v_event->>'accountId')::uuid,
p_external_subscription_id => v_event->>'externalSubscriptionId',
p_external_invoice_id => v_event->>'externalInvoiceId',
p_external_payment_id => v_event->>'externalPaymentId',
p_status => 'failed',
p_amount => (v_event->>'amountDue')::integer,
p_currency => v_event->>'currency',
p_attempted_at => (v_event->>'attemptedAt')::timestamptz,
p_failure_code => v_event->>'failureCode',
p_failure_message => v_event->>'failureMessage',
p_payload => v_event->'raw');
ELSIF v_event->>'type'='payment_recovered' THEN
 PERFORM public.apply_payment_recovered(p_provider => v_event->>'provider',
p_external_event_id => v_event->>'externalEventId',
p_account_id => (v_event->>'accountId')::uuid,
p_external_subscription_id => v_event->>'externalSubscriptionId',
p_external_invoice_id => v_event->>'externalInvoiceId',
p_external_payment_id => v_event->>'externalPaymentId',
p_status => 'recovered',
p_amount => (v_event->>'amountPaid')::integer,
p_currency => v_event->>'currency',
p_recovered_at => (v_event->>'recoveredAt')::timestamptz,
p_payload => v_event->'raw');
 ELSE RAISE EXCEPTION 'billing_recovery_result_invalid'; END IF;
 EXCEPTION
 WHEN SQLSTATE 'P4B02' THEN
   v_correlation_failed := true;
   v_kind := 'error';
 WHEN SQLSTATE 'P4B01' THEN
   GET STACKED DIAGNOSTICS v_conflict = MESSAGE_TEXT;
   v_conflict_resource := CASE v_conflict
     WHEN 'billing_subscription_identity_conflict' THEN 'subscription:' || (v_event->>'externalSubscriptionId')
     WHEN 'billing_invoice_identity_conflict' THEN 'invoice:' || (v_event->>'externalInvoiceId')
     WHEN 'billing_payment_identity_conflict' THEN 'payment:' || btrim(v_event->>'externalPaymentId')
   END;
   IF v_conflict_resource IS NULL THEN RAISE; END IF;
   PERFORM public.upsert_billing_financial_anomaly(
     v_job.provider, 'status_divergence', v_conflict_resource, 'billing_identity_conflict'
   );
   v_kind := 'anomaly';
 END;
 ELSIF v_kind='anomaly' THEN
 v_observation:=p_result->'observation';
 IF jsonb_typeof(v_observation) IS DISTINCT FROM 'object' OR (v_observation->>'externalResourceId') IS DISTINCT FROM v_job.resource_id OR v_observation->>'anomalyType' IS NULL THEN RAISE EXCEPTION 'billing_recovery_result_invalid'; END IF;
 PERFORM public.upsert_billing_financial_anomaly(v_job.provider,v_observation->>'anomalyType',v_job.resource_id,v_observation->>'observedStatus',NULL,NULL,(v_observation->>'originalAmount')::integer,(v_observation->>'affectedAmount')::integer,v_observation->>'currency');
 ELSIF v_kind='error' AND (p_result->>'errorCode' IS NULL OR (p_result->>'errorCode')!~'^[a-z_]{1,100}$') THEN RAISE EXCEPTION 'billing_recovery_result_invalid';
 END IF;
 RETURN QUERY
 SELECT completion.status, completion.anomaly_created OR v_conflict_resource IS NOT NULL
 FROM public.complete_billing_recovery_job(p_job_id, v_kind, CASE
   WHEN v_correlation_failed THEN 'provider_recovery_failed'
   WHEN v_kind = 'pending' THEN 'payment_still_pending'
   ELSE p_result->>'errorCode'
 END) AS completion;
 UPDATE billing.recovery_jobs SET lease_token=NULL,lease_expires_at=NULL WHERE id=p_job_id;
END;
$$;
REVOKE ALL ON FUNCTION public.apply_billing_recovery_result(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_billing_recovery_result(uuid,uuid,jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.complete_billing_recovery_job(uuid,text,text) FROM service_role;

-- Plan 017.4 CAS functions and trigger
CREATE OR REPLACE FUNCTION public.advance_document_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.revision := OLD.revision + 1;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.advance_document_revision() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER documents_advance_revision BEFORE UPDATE ON public.documents
FOR EACH ROW EXECUTE FUNCTION public.advance_document_revision();

CREATE OR REPLACE FUNCTION public.save_document_revision(
  p_document_id uuid, p_content text, p_expected_revision integer
) RETURNS TABLE(revision integer)
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  UPDATE public.documents AS document
  SET content = p_content
  WHERE document.id = p_document_id
    AND document.revision = p_expected_revision
    AND document.deleted_at IS NULL
  RETURNING document.revision;
$$;
REVOKE ALL ON FUNCTION public.save_document_revision(uuid,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_document_revision(uuid,text,integer) TO authenticated;
COMMENT ON FUNCTION public.save_document_revision(uuid,text,integer) IS
  'Atomic revision compare-and-swap under document RLS. No rows means conflict or unavailable; discloses no content.';

-- MFA recovery: retryable caller-bound reset via official Auth Admin API.
CREATE OR REPLACE FUNCTION public.begin_mfa_recovery(p_code text)
RETURNS TABLE(recovery_id uuid, factor_ids uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_code public.auth_recovery_codes%ROWTYPE;
  v_factors uuid[];
BEGIN
  IF v_user IS NULL THEN RETURN; END IF;
  -- Serialize with generation and with another claim by the same user.
  PERFORM 1 FROM auth.users WHERE id = v_user FOR UPDATE;
  SELECT * INTO v_code FROM public.auth_recovery_codes
    WHERE user_id = v_user
      AND code_hash = encode(extensions.digest(upper(trim(p_code)), 'sha256'), 'hex')
    FOR UPDATE;
  IF NOT FOUND OR v_code.recovery_completed_at IS NOT NULL THEN RETURN; END IF;
  IF v_code.used_at IS NOT NULL THEN
    -- A used code can resume only this reset, never target newly enrolled factors.
    IF v_code.recovery_factor_ids IS NULL OR v_code.used_at < now() - interval '15 minutes' THEN RETURN; END IF;
    RETURN QUERY SELECT v_code.id, v_code.recovery_factor_ids;
    RETURN;
  END IF;
  SELECT array_agg(id ORDER BY id) INTO v_factors FROM auth.mfa_factors
    WHERE user_id = v_user AND status = 'verified' AND factor_type = 'totp';
  IF coalesce(cardinality(v_factors), 0) = 0 THEN RETURN; END IF;
  UPDATE public.auth_recovery_codes SET used_at = now(), recovery_factor_ids = v_factors
    WHERE id = v_code.id;
  RETURN QUERY SELECT v_code.id, v_factors;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_mfa_recovery(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_mfa_recovery(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.complete_mfa_recovery(p_user_id uuid, p_recovery_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- This acknowledgement belongs exclusively to the server after Auth API reset.
  UPDATE public.auth_recovery_codes SET recovery_completed_at = coalesce(recovery_completed_at, now())
    WHERE id = p_recovery_id AND user_id = p_user_id
      AND used_at IS NOT NULL AND recovery_factor_ids IS NOT NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_mfa_recovery(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_mfa_recovery(uuid, uuid) TO service_role;

REVOKE ALL ON TABLE public.auth_recovery_codes FROM anon, authenticated;

CREATE OR REPLACE FUNCTION private.organization_limit(p_user_id uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH tier_limits (capacity) AS (
    SELECT (p.limits ->> 'teams_max')::integer FROM billing.plans p WHERE p.slug = 'free'
    UNION ALL
    SELECT (limits ->> 'teams_max')::integer FROM private.get_account_plan_row(p_user_id)
    UNION ALL
    SELECT (plan.limits ->> 'teams_max')::integer
    FROM public.accounts_memberships m
    JOIN public.accounts a ON a.id = m.account_id
    CROSS JOIN LATERAL private.get_account_plan_row(a.id) plan
    WHERE m.user_id = p_user_id AND m.role = 'owner' AND a.type = 'team'
      AND a.deleted_at IS NULL
  )
  SELECT CASE WHEN bool_or(capacity = -1) THEN -1 ELSE GREATEST(MAX(capacity), 0) END
  FROM tier_limits;
$$;
ALTER FUNCTION private.organization_limit(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.organization_limit(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ensure_initial_organization() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_state text;
  v_active uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_uid AND email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'email_not_confirmed';
  END IF;

  -- Match create_team's lock order. Invitation acceptance also serializes on the profile.
  PERFORM 1 FROM public.accounts WHERE id = v_uid AND type = 'personal' AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'personal_account_missing'; END IF;

  SELECT organization_entry_state, active_account_id INTO STRICT v_state, v_active
  FROM public.profiles WHERE id = v_uid AND deleted_at IS NULL FOR UPDATE;
  IF private.is_saml_user(v_uid) THEN
    v_active := private.saml_team_for_user(v_uid);
    IF NOT EXISTS (
      SELECT 1 FROM public.accounts_memberships WHERE account_id = v_active AND user_id = v_uid
    ) THEN RAISE EXCEPTION 'saml_admission_required' USING ERRCODE = '42501'; END IF;
    UPDATE public.profiles SET active_account_id = v_active, organization_entry_state = 'ready'
    WHERE id = v_uid;
    RETURN v_active;
  END IF;
  IF v_state <> 'pending' THEN RETURN v_active; END IF;

  SELECT a.id INTO v_active
  FROM public.accounts_memberships m JOIN public.accounts a ON a.id = m.account_id
  WHERE m.user_id = v_uid AND a.type = 'team' AND a.deleted_at IS NULL
  ORDER BY (a.id = v_active) DESC NULLS LAST, m.created_at DESC, a.id DESC LIMIT 1;

  IF v_active IS NULL THEN v_active := public.create_team('Mi organización'); END IF;
  UPDATE public.profiles SET active_account_id = v_active, organization_entry_state = 'ready'
  WHERE id = v_uid;
  RETURN v_active;
END;
$$;
ALTER FUNCTION public.ensure_initial_organization() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.ensure_initial_organization() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.ensure_initial_organization() TO authenticated;

REVOKE UPDATE ON public.profiles FROM authenticated;

-- Table-level REVOKE does not remove the earlier column grants.
REVOKE UPDATE (
  id, given_name, family_name, display_name, avatar_url, locale, timezone,
  phone_number, created_at, updated_at, metadata, deleted_at, active_account_id,
  onboarding_completed, pending_deletion, analytics_consent, birth_date, bio,
  website_url, company, organization_entry_state
) ON public.profiles FROM authenticated;

GRANT UPDATE (
  given_name, family_name, avatar_url, locale, timezone, phone_number,
  birth_date, bio, website_url, company, analytics_consent
) ON public.profiles TO authenticated;

CREATE FUNCTION public.get_my_organization_quota()
RETURNS TABLE (owned_count integer, organization_limit integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (
    SELECT count(*)::integer
    FROM public.accounts_memberships AS m
    JOIN public.accounts AS a ON a.id = m.account_id
    WHERE m.user_id = actor.id AND m.role = 'owner' AND a.type = 'team'
      AND a.deleted_at IS NULL
  ), private.organization_limit(actor.id)
  FROM (SELECT (SELECT auth.uid()) AS id) AS actor
  WHERE actor.id IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.get_my_organization_quota() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_organization_quota() TO authenticated;

create or replace function public.invitation_recipient_exists(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users
    where lower(email) = lower(p_email) and deleted_at is null
  );
$$;

revoke all on function public.invitation_recipient_exists(text) from public, anon, authenticated;
grant execute on function public.invitation_recipient_exists(text) to service_role;

CREATE TRIGGER trg_profiles_sync_locale_to_auth
  AFTER INSERT OR UPDATE OF locale ON public.profiles
  FOR EACH ROW WHEN (NEW.locale IS NOT NULL)
  EXECUTE FUNCTION private.sync_profile_locale_to_auth();

CREATE OR REPLACE FUNCTION public.email_recipient_locale(p_email text) RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.locale
  FROM auth.users u
  JOIN public.profiles p ON p.id = u.id
  WHERE lower(u.email) = lower(p_email) AND u.deleted_at IS NULL AND p.deleted_at IS NULL
  LIMIT 1;
$$;

ALTER FUNCTION public.email_recipient_locale(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.email_recipient_locale(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_recipient_locale(text) TO service_role;

COMMENT ON FUNCTION public.email_recipient_locale(text) IS
  'Language of an existing account, or NULL. Server only: its answer reveals whether the address is registered.';

CREATE OR REPLACE FUNCTION public.email_auth_recipient_state(p_email text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT CASE WHEN email_confirmed_at IS NULL THEN 'pending' ELSE 'confirmed' END
    FROM auth.users
    WHERE lower(email) = lower(p_email)
      AND aud = 'authenticated'
      AND NOT is_sso_user
      AND deleted_at IS NULL
  ), 'missing');
$$;

REVOKE ALL ON FUNCTION public.email_auth_recipient_state(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_auth_recipient_state(text) TO service_role;

CREATE OR REPLACE FUNCTION public.phone_auth_recipient(p_phone text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT recipient.id
  FROM auth.users AS recipient
  WHERE p_phone ~ '^\+[1-9][0-9]{7,14}$'
    AND phone = substring(p_phone FROM 2)
    AND phone_confirmed_at IS NOT NULL
    AND email_confirmed_at IS NOT NULL
    AND email IS NOT NULL
    AND aud = 'authenticated'
    AND NOT is_sso_user
    AND NOT is_anonymous
    AND deleted_at IS NULL
    AND (banned_until IS NULL OR banned_until <= now())
    -- Using the same number for both steps would collapse them into one factor.
    AND NOT EXISTS (
      SELECT 1 FROM auth.mfa_factors AS factor
      WHERE factor.user_id = recipient.id
        AND factor.factor_type = 'phone'
        AND factor.status = 'verified'
        AND ltrim(factor.phone, '+') = recipient.phone
    );
$$;

REVOKE ALL ON FUNCTION public.phone_auth_recipient(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.phone_auth_recipient(text) TO service_role;

CREATE TRIGGER guard_saml_team_creation
BEFORE INSERT ON public.accounts
FOR EACH ROW EXECUTE FUNCTION private.guard_saml_team_creation();

CREATE TRIGGER guard_saml_membership
BEFORE INSERT OR UPDATE OF account_id, user_id ON public.accounts_memberships
FOR EACH ROW EXECUTE FUNCTION private.guard_saml_membership();

CREATE FUNCTION public.saml_provider_for_organization(p_slug text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.provider_id
  FROM private.saml_organization_providers p
  JOIN public.accounts a ON a.id = p.account_id
  WHERE a.slug = p_slug AND a.type = 'team' AND a.deleted_at IS NULL AND p.enabled;
$$;

CREATE FUNCTION public.saml_admission_status(p_invitation_token text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_team uuid := private.saml_team_for_user(v_uid);
BEGIN
  IF v_team IS NULL THEN RETURN 'denied'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.accounts_memberships WHERE account_id = v_team AND user_id = v_uid
  ) THEN RETURN 'member'; END IF;

  IF p_invitation_token ~ '^[0-9a-f]{64}$' AND EXISTS (
    SELECT 1 FROM public.invitations i
    JOIN auth.users u ON u.id = v_uid
    WHERE i.account_id = v_team AND i.status = 'pending'
      AND i.expires_at > clock_timestamp()
      AND i.token_hash = encode(extensions.digest(p_invitation_token, 'sha256'), 'hex')
      AND lower(btrim(i.email)) = lower(btrim(u.email))
  ) THEN RETURN 'invited'; END IF;

  RETURN 'denied';
END;
$$;

REVOKE ALL ON FUNCTION public.saml_provider_for_organization(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.saml_provider_for_organization(text) TO service_role;
REVOKE ALL ON FUNCTION public.saml_admission_status(text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.saml_admission_status(text) TO authenticated;

-- O2T-19: welcome email claim (mirror of 20261221120000_welcome_email_claim.sql).
COMMENT ON COLUMN public.profiles.welcome_email_sent_at IS
  'When the welcome email was claimed for this account (O2T-19). Set once by public.claim_welcome_email(); not updatable by authenticated (column grants).';

CREATE OR REPLACE FUNCTION public.claim_welcome_email()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.profiles
  SET welcome_email_sent_at = now()
  WHERE id = v_uid
    AND deleted_at IS NULL
    AND welcome_email_sent_at IS NULL;

  RETURN FOUND;
END;
$$;

ALTER FUNCTION public.claim_welcome_email() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_welcome_email() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.claim_welcome_email() TO authenticated;

COMMENT ON FUNCTION public.claim_welcome_email() IS
  'O2T-19: atomically claims the welcome email for the calling user. Returns true exactly once per account; false on recurring logins, retries or without a session. SECURITY DEFINER.';
