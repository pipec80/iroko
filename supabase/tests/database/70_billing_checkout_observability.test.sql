BEGIN;
SELECT plan(14);

SELECT ok(has_function_privilege('service_role','public.claim_billing_activation_report(text,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.claim_billing_activation_report(text,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.claim_billing_activation_report(text,text)','EXECUTE'),'activation claim is service only');
SELECT ok(has_function_privilege('service_role','public.get_stalled_billing_checkouts(integer)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.get_stalled_billing_checkouts(integer)','EXECUTE')
  AND NOT has_function_privilege('anon','public.get_stalled_billing_checkouts(integer)','EXECUTE'),'stalled read is service only');
SELECT ok(NOT has_function_privilege('service_role','private.invoke_billing_worker(text)','EXECUTE'),'dispatcher keeps no application grant');

INSERT INTO auth.users(id,email,raw_user_meta_data,created_at,updated_at,confirmation_token,email_confirmed_at,recovery_token,aud,role)
VALUES('00000000-0000-0000-0000-000000007001','observability@example.com','{}',now(),now(),'',now(),'','authenticated','authenticated');
INSERT INTO public.accounts(id,type,name,slug,created_by)
SELECT ('00000000-0000-0000-0000-00000000701'||n)::uuid,'team','Watch '||n,'watch-70-'||n,'00000000-0000-0000-0000-000000007001'
FROM generate_series(1,5) AS n;

-- 1: stalled; 2: too recent; 3: older than a day; 4: confirmed; 5: no remote id yet.
INSERT INTO billing.checkout_intents(id,account_id,plan_id,provider,status,external_subscription_id,created_at)
SELECT ('00000000-0000-0000-0000-00000000702'||row.n)::uuid,('00000000-0000-0000-0000-00000000701'||row.n)::uuid,
  (SELECT id FROM billing.plans WHERE slug='pro' AND "interval"='month'),'mercadopago',row.status,row.remote,now()-row.age
FROM (VALUES
  (1,'pending','pa-70-1',interval '6 minutes'),
  (2,'pending','pa-70-2',interval '1 minute'),
  (3,'pending','pa-70-3',interval '25 hours'),
  (4,'confirmed','pa-70-4',interval '6 minutes'),
  (5,'pending',NULL,interval '6 minutes')
) AS row(n,status,remote,age);

SELECT results_eq(
  $$SELECT external_subscription_id FROM public.get_stalled_billing_checkouts(20) WHERE external_subscription_id LIKE 'pa-70-%'$$,
  $$VALUES ('pa-70-1'::text)$$,'only pending checkouts between 5 minutes and 24 hours are stalled');
SELECT throws_ok($$SELECT * FROM public.get_stalled_billing_checkouts(21)$$,'P0001','billing_stalled_checkouts_batch_invalid','batch is bounded');
SELECT throws_ok($$SELECT * FROM public.get_stalled_billing_checkouts(NULL)$$,'P0001','billing_stalled_checkouts_batch_invalid','null batch fails closed');

SELECT results_eq(
  $$SELECT account_id,plan_slug,plan_interval FROM public.claim_billing_activation_report('mercadopago','pa-70-4')$$,
  $$VALUES ('00000000-0000-0000-0000-000000007014'::uuid,'pro'::text,'month'::text)$$,'first claim returns the plan');
SELECT is_empty($$SELECT * FROM public.claim_billing_activation_report('mercadopago','pa-70-4')$$,'second claim returns nothing');
SELECT is_empty($$SELECT * FROM public.claim_billing_activation_report('mercadopago','pa-70-1')$$,'a pending checkout is not an activation');
SELECT is((SELECT activation_reported_at FROM billing.checkout_intents WHERE external_subscription_id='pa-70-1'),NULL,'a rejected claim leaves no marker');
SELECT is_empty($$SELECT * FROM public.claim_billing_activation_report('stripe','pa-70-4')$$,'provider is part of the identity');

SELECT is(public.record_billing_worker_result('checkout_watch','request-70',200,'{"alerted":0}'::jsonb),'recorded','checkout watch health is recorded');
SELECT throws_ok($$SELECT public.record_billing_worker_result('other','request-70',200,'{}'::jsonb)$$,'P0001','billing_worker_result_invalid','unknown modes stay rejected');
SELECT is((SELECT count(*) FROM cron.job WHERE command LIKE '%checkout_watch%'),0::bigint,'the migration does not schedule the watch');

SELECT * FROM finish();
ROLLBACK;
