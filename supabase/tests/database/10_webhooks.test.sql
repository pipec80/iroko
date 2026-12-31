-- pgTAP test: webhooks salientes (F2-2D) — RPCs gated a owner/admin, secret
-- solo en create, emit_webhook_event genera una delivery por endpoint
-- suscrito+enabled y el trigger de envío incrementa attempts.
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(30);

-- ── Seed: owner (0821) y member (0822) en el team 0920 ──────────────────────
INSERT INTO auth.users (id, email, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_confirmed_at, recovery_token, aud, role)
VALUES
  ('00000000-0000-0000-0000-000000000821', 'webhooks-owner@example.com',
   '{"given_name":"Owner","family_name":"A"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000822', 'webhooks-member@example.com',
   '{"given_name":"Member","family_name":"B"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-000000000823', 'webhooks-other-owner@example.com',
   '{"given_name":"Other","family_name":"Owner"}'::jsonb, now(), now(), '', now(), '',
   'authenticated', 'authenticated');

INSERT INTO public.accounts (id, type, name, slug, created_by)
VALUES ('00000000-0000-0000-0000-000000000920', 'team', 'Team Webhooks', 'team-webhooks',
        '00000000-0000-0000-0000-000000000821'),
       ('00000000-0000-0000-0000-000000000921', 'team', 'Other Webhooks', 'other-webhooks',
        '00000000-0000-0000-0000-000000000823');

INSERT INTO public.accounts_memberships (account_id, user_id, role)
VALUES
  ('00000000-0000-0000-0000-000000000920', '00000000-0000-0000-0000-000000000821', 'owner'),
  ('00000000-0000-0000-0000-000000000920', '00000000-0000-0000-0000-000000000822', 'member'),
  ('00000000-0000-0000-0000-000000000921', '00000000-0000-0000-0000-000000000823', 'owner');

-- Sub pro (F3-3H-1: create_webhook_endpoint/send_webhook_delivery gatean por
-- feature webhooks_enabled del plan; este suite no testea ese gate en sí,
-- así que la cuenta necesita el feature activo, patrón de 11_billing.test.sql).
SELECT set_config(
  'app.test_pro_plan_id',
  (SELECT id::text FROM billing.plans WHERE slug = 'pro' AND "interval" = 'month'),
  true
);
SET LOCAL role service_role;
SELECT public.apply_subscription_created(
  'mock', 'evt_webhooks_test_1', '00000000-0000-0000-0000-000000000920',
  current_setting('app.test_pro_plan_id')::uuid,
  'sub_webhooks_test', 'active', now(), now() + interval '30 days', false,
  NULL, '{}'::jsonb);
RESET role;

-- ── 1. Member no puede crear endpoints ──────────────────────────────────────
SELECT set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000000822', 'role', 'authenticated')::text,
  true
);
SELECT throws_ok(
  $$SELECT * FROM public.create_webhook_endpoint('00000000-0000-0000-0000-000000000920',
      'https://example.com/hook', ARRAY['member.joined'])$$,
  'not_authorized',
  'member no puede crear endpoints'
);

-- ── 2-3. Validaciones de URL y catálogo (como owner) ────────────────────────
SELECT set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-000000000821', 'role', 'authenticated')::text,
  true
);

SELECT throws_ok(
  $$SELECT * FROM public.create_webhook_endpoint('00000000-0000-0000-0000-000000000920',
      'http://insecure.com/hook', ARRAY['member.joined'])$$,
  'unsafe_webhook_url',
  'URL http:// es rechazada'
);


SELECT throws_ok(
  $$SELECT * FROM public.create_webhook_endpoint('00000000-0000-0000-0000-000000000920',
      'https://127.0.0.1/hook', ARRAY['member.joined'])$$,
  'unsafe_webhook_url',
  'la RPC rechaza loopback IPv4 aunque se llame sin Zod'
);

SELECT throws_ok(
  $$SELECT * FROM public.create_webhook_endpoint('00000000-0000-0000-0000-000000000920',
      'https://169.254.169.254/latest/meta-data', ARRAY['member.joined'])$$,
  'unsafe_webhook_url',
  'la RPC rechaza link-local de metadata aunque se llame sin Zod'
);

SELECT throws_ok(
  $$SELECT * FROM public.create_webhook_endpoint('00000000-0000-0000-0000-000000000920',
      'https://[::1]/hook', ARRAY['member.joined'])$$,
  'unsafe_webhook_url',
  'la RPC rechaza literales IPv6'
);

SELECT throws_ok(
  $$SELECT * FROM public.create_webhook_endpoint('00000000-0000-0000-0000-000000000920',
      'https://metadata.internal/hook', ARRAY['member.joined'])$$,
  'unsafe_webhook_url',
  'la RPC rechaza dominios internos'
);
SELECT throws_ok(
  $$SELECT * FROM public.create_webhook_endpoint('00000000-0000-0000-0000-000000000920',
      'https://example.com/hook', ARRAY['no.such.event'])$$,
  'invalid_events',
  'evento fuera del catálogo es rechazado'
);

-- ── 4. Crear devuelve el secret una única vez ───────────────────────────────
CREATE TEMP TABLE registration_ticket AS
SELECT public.reserve_webhook_url_validation(
  '00000000-0000-0000-0000-000000000920',
  '00000000-0000-0000-0000-000000000821', 'create', NULL, NULL,
  'https://example.com/hook') AS id;
SELECT public.issue_webhook_url_validation((SELECT id FROM registration_ticket));
CREATE TEMP TABLE ep AS
SELECT * FROM public.create_webhook_endpoint_validated('00000000-0000-0000-0000-000000000920',
  'https://example.com/hook', ARRAY['member.joined', 'member.removed'], 'test endpoint',
  (SELECT id FROM registration_ticket));

SELECT ok(
  (SELECT secret LIKE 'whsec\_%' ESCAPE '\' FROM ep),
  'el secret devuelto tiene prefijo whsec_'
);

-- ── 4b. El secret vive en Vault, no en texto plano en la tabla ──────────────
SELECT is(
  (SELECT count(*)::int FROM public.webhook_endpoints e
   WHERE e.id = (SELECT ep.id FROM ep) AND e.secret_id IS NOT NULL),
  1, 'el endpoint creado tiene secret_id poblado (no secret en texto plano)');

SET LOCAL role authenticated;
SELECT throws_like(
  $$SELECT decrypted_secret FROM vault.decrypted_secrets
    WHERE id = (SELECT secret_id FROM public.webhook_endpoints
                WHERE id = (SELECT id FROM ep))$$,
  '%permission denied%',
  'authenticated no tiene grant sobre vault.decrypted_secrets');
RESET role;

SELECT is(
  (SELECT decrypted_secret LIKE 'whsec\_%' ESCAPE '\' FROM vault.decrypted_secrets
   WHERE id = (SELECT secret_id FROM public.webhook_endpoints WHERE id = (SELECT id FROM ep))),
  true, 'el secreto en Vault tiene el mismo prefijo whsec_ (worker puede leerlo)');

-- ── 5. La tabla es invisible para authenticated ─────────────────────────────
SET LOCAL role authenticated;
SELECT throws_like(
  $$SELECT * FROM public.webhook_endpoints$$,
  '%permission denied%',
  'authenticated no puede leer webhook_endpoints directamente'
);
RESET role;

-- ── 6-7. Emisión: solo el evento suscrito genera delivery, con envío ────────
SELECT private.emit_webhook_event('00000000-0000-0000-0000-000000000920',
  'member.joined', '{"user_id":"u1"}'::jsonb);
SELECT private.emit_webhook_event('00000000-0000-0000-0000-000000000920',
  'account.updated', '{}'::jsonb);  -- NO suscrito

SELECT is(
  (SELECT count(*)::int FROM public.webhook_deliveries
   WHERE endpoint_id = (SELECT ep.id FROM ep)),
  1,
  'solo el evento suscrito generó una delivery'
);

SELECT is(
  (SELECT d.attempts FROM public.webhook_deliveries d
   WHERE d.endpoint_id = (SELECT ep.id FROM ep)),
  0,
  'business trigger leaves delivery for Node worker'
);

-- ── 8. Endpoint deshabilitado no recibe nuevas deliveries ───────────────────
CREATE TEMP TABLE edit_ticket AS SELECT public.reserve_webhook_url_validation(
  '00000000-0000-0000-0000-000000000920',
  '00000000-0000-0000-0000-000000000821', 'update', (SELECT ep.id FROM ep), 1,
  'https://example.com/hook') AS id;
SELECT public.issue_webhook_url_validation((SELECT id FROM edit_ticket));
SELECT public.update_webhook_endpoint_validated((SELECT ep.id FROM ep),
  'https://example.com/hook', ARRAY['member.joined'], false, 'test endpoint', 1,
  (SELECT id FROM edit_ticket));

SELECT private.emit_webhook_event('00000000-0000-0000-0000-000000000920',
  'member.joined', '{}'::jsonb);

SELECT is(
  (SELECT count(*)::int FROM public.webhook_deliveries
   WHERE endpoint_id = (SELECT ep.id FROM ep)),
  1,
  'endpoint disabled no genera nuevas deliveries'
);

SELECT set_config('app.test_endpoint_id', (SELECT id::text FROM ep), true);
SET LOCAL role authenticated;
SELECT is(
  (SELECT count(*) FROM public.list_webhook_endpoints('00000000-0000-0000-0000-000000000920')
   WHERE id = current_setting('app.test_endpoint_id')::uuid),
  1::bigint, 'owner can list the endpoint'
);
SELECT is(
  (SELECT count(*) FROM public.list_webhook_deliveries('00000000-0000-0000-0000-000000000920',
    current_setting('app.test_endpoint_id')::uuid)),
  1::bigint, 'owner can list delivery history'
);
SELECT throws_ok(
  $$SELECT public.update_webhook_endpoint(current_setting('app.test_endpoint_id')::uuid,
    'https://example.com/hook', ARRAY['member.joined'], false)$$,
  'P0001', 'webhook_validation_required', 'legacy update still requires a validation ticket'
);
RESET role;

UPDATE public.accounts_memberships SET role = 'admin'
WHERE account_id = '00000000-0000-0000-0000-000000000920'
  AND user_id = '00000000-0000-0000-0000-000000000822';
SELECT set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000822","role":"authenticated"}', true);
SET LOCAL role authenticated;
SELECT is(
  (SELECT count(*) FROM public.list_webhook_endpoints('00000000-0000-0000-0000-000000000920')),
  1::bigint, 'admin can list the endpoint before demotion'
);
RESET role;
UPDATE public.accounts_memberships SET role = 'member'
WHERE account_id = '00000000-0000-0000-0000-000000000920'
  AND user_id = '00000000-0000-0000-0000-000000000822';
SET LOCAL role authenticated;
SELECT throws_ok(
  $$SELECT public.list_webhook_endpoints('00000000-0000-0000-0000-000000000920')$$,
  '42501', 'not_authorized', 'same session loses access to endpoints after demotion'
);
SELECT throws_ok(
  $$SELECT public.list_webhook_deliveries('00000000-0000-0000-0000-000000000920')$$,
  '42501', 'not_authorized', 'same session loses access to deliveries after demotion'
);
SELECT throws_ok(
  $$SELECT public.update_webhook_endpoint(current_setting('app.test_endpoint_id')::uuid,
    'https://example.com/hook', ARRAY['member.joined'], false)$$,
  '42501', 'not_authorized', 'same session loses update access after demotion'
);
SELECT throws_ok(
  $$SELECT public.delete_webhook_endpoint(current_setting('app.test_endpoint_id')::uuid)$$,
  '42501', 'not_authorized', 'same session loses delete access after demotion'
);
SELECT set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000823","role":"authenticated"}', true);
SELECT is(
  (SELECT count(*) FROM public.list_webhook_endpoints('00000000-0000-0000-0000-000000000921')),
  0::bigint, 'other owner can list endpoints for their own team'
);
SELECT throws_ok(
  $$SELECT public.list_webhook_endpoints('00000000-0000-0000-0000-000000000920')$$,
  '42501', 'not_authorized', 'other team owner cannot list these endpoints'
);
SELECT throws_ok(
  $$SELECT public.list_webhook_deliveries('00000000-0000-0000-0000-000000000920')$$,
  '42501', 'not_authorized', 'other team owner cannot list this delivery history'
);
SELECT throws_ok(
  $$SELECT public.delete_webhook_endpoint(current_setting('app.test_endpoint_id')::uuid)$$,
  '42501', 'not_authorized', 'other team owner cannot delete the endpoint'
);
SELECT set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-000000000821","role":"authenticated"}', true);
SELECT lives_ok(
  $$SELECT public.delete_webhook_endpoint(current_setting('app.test_endpoint_id')::uuid)$$,
  'owner can delete the endpoint'
);
SELECT is(
  (SELECT count(*) FROM public.list_webhook_endpoints('00000000-0000-0000-0000-000000000920')
   WHERE id = current_setting('app.test_endpoint_id')::uuid),
  0::bigint, 'deleted endpoint is absent from the list'
);
SELECT is(
  (SELECT count(*) FROM public.list_webhook_deliveries('00000000-0000-0000-0000-000000000920',
    current_setting('app.test_endpoint_id')::uuid)),
  0::bigint, 'deleting the endpoint removes its delivery history'
);
RESET role;

SELECT * FROM finish();
ROLLBACK;
