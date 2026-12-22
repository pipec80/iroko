-- pgTAP: el catálogo de precios de billing permanece interno y se accede
-- únicamente desde los adapters server-side mediante RPCs de service_role.
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(7);

SELECT ok(
  to_regprocedure(
    'public.get_billing_provider_price(text,billing.plan_interval,text,character)'
  ) IS NOT NULL,
  'checkout price lookup is exposed through a narrow public RPC'
);

SELECT ok(
  to_regprocedure(
    'public.resolve_billing_plan_by_external_price(text,text)'
  ) IS NOT NULL,
  'webhook price reverse lookup is exposed through a narrow public RPC'
);

SELECT ok(
  EXISTS (
    SELECT 1
    FROM pg_proc AS procedure
    WHERE procedure.oid = to_regprocedure(
      'public.get_billing_provider_price(text,billing.plan_interval,text,character)'
    )
      AND has_function_privilege('service_role', procedure.oid, 'EXECUTE')
      AND NOT has_function_privilege('authenticated', procedure.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', procedure.oid, 'EXECUTE')
  ),
  'checkout price lookup is executable only by service_role'
);

SELECT ok(
  EXISTS (
    SELECT 1
    FROM pg_proc AS procedure
    WHERE procedure.oid = to_regprocedure(
      'public.resolve_billing_plan_by_external_price(text,text)'
    )
      AND has_function_privilege('service_role', procedure.oid, 'EXECUTE')
      AND NOT has_function_privilege('authenticated', procedure.oid, 'EXECUTE')
      AND NOT has_function_privilege('anon', procedure.oid, 'EXECUTE')
  ),
  'webhook price reverse lookup is executable only by service_role'
);

-- El cliente ve este nombre en Mercado Pago: debe ser el del catálogo, no el slug.
SELECT results_eq(
  $$SELECT plan_slug, plan_name FROM public.get_billing_provider_price('pro','month','mercadopago','CLP')$$,
  $$SELECT slug, name FROM billing.plans WHERE slug = 'pro' AND "interval" = 'month'$$,
  'checkout price lookup returns the catalog plan name'
);

UPDATE billing.plans SET name = 'Renamed 33' WHERE slug = 'pro' AND "interval" = 'month';
SELECT is(
  (SELECT plan_name FROM public.get_billing_provider_price('pro','month','mercadopago','CLP')),
  'Renamed 33',
  'renaming the plan changes the checkout name without a deploy'
);

UPDATE billing.provider_prices SET external_price_id = 'price-33'
WHERE provider = 'mercadopago'
  AND plan_id = (SELECT id FROM billing.plans WHERE slug = 'pro' AND "interval" = 'month');
SELECT is(
  (SELECT plan_name FROM public.resolve_billing_plan_by_external_price('mercadopago', 'price-33')),
  'Renamed 33',
  'webhook price reverse lookup returns the catalog plan name'
);

SELECT * FROM finish();
ROLLBACK;
