-- Billing catalog: return the plan name together with its price, so the text
-- Mercado Pago shows to the subscriber comes from billing.plans and not from
-- the internal slug. The result shape changes, so both functions are dropped
-- and recreated with the same service_role-only grants. The new column is last:
-- an application version that ignores it keeps working.
DROP FUNCTION public.get_billing_provider_price(text, billing.plan_interval, text, char(3));

CREATE FUNCTION public.get_billing_provider_price(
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

DROP FUNCTION public.resolve_billing_plan_by_external_price(text, text);

CREATE FUNCTION public.resolve_billing_plan_by_external_price(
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

COMMENT ON FUNCTION public.get_billing_provider_price(
  text, billing.plan_interval, text, char(3)
) IS
  'Server-only checkout catalog lookup. Reads billing.provider_prices without exposing the billing schema through PostgREST.';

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
