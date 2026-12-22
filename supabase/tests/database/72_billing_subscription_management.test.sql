-- pgTAP: paused subscriptions stay visible and blocking, plan changes apply only
-- once the new price is charged, and claims are accepted as financial anomalies.
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(36);

SELECT ok(has_function_privilege('authenticated','public.get_billing_overview(uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.get_billing_overview(uuid)','EXECUTE'),'recreated overview keeps its least-privilege grants');
SELECT ok(has_function_privilege('service_role','public.set_billing_pending_plan(uuid,text,text,uuid,integer)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.set_billing_pending_plan(uuid,text,text,uuid,integer)','EXECUTE')
  AND NOT has_function_privilege('anon','public.set_billing_pending_plan(uuid,text,text,uuid,integer)','EXECUTE'),'only the server can schedule a plan change');
SELECT is((SELECT count(*)::int FROM pg_proc WHERE prosecdef AND proconfig @> ARRAY['search_path=""']
  AND oid IN ('public.get_billing_overview(uuid)'::regprocedure,
              'public.set_billing_pending_plan(uuid,text,text,uuid,integer)'::regprocedure,
              'private.apply_billing_pending_plan()'::regprocedure)),3,'every function keeps definer hardening');

INSERT INTO auth.users(id,email,raw_user_meta_data,created_at,updated_at,confirmation_token,email_confirmed_at,recovery_token,aud,role)
VALUES('00000000-0000-0000-0000-000000007201','manage-owner@example.com','{}',now(),now(),'',now(),'','authenticated','authenticated');
INSERT INTO public.accounts(id,type,name,slug,created_by)
VALUES
  ('00000000-0000-0000-0000-000000007210','team','Manage A','manage-72-a','00000000-0000-0000-0000-000000007201'),
  ('00000000-0000-0000-0000-000000007211','team','Manage B','manage-72-b','00000000-0000-0000-0000-000000007201');
INSERT INTO public.accounts_memberships(account_id,user_id,role)
VALUES
  ('00000000-0000-0000-0000-000000007210','00000000-0000-0000-0000-000000007201','owner'),
  ('00000000-0000-0000-0000-000000007211','00000000-0000-0000-0000-000000007201','owner');
INSERT INTO billing.customers(id,account_id,provider)
VALUES
  ('00000000-0000-0000-0000-000000007220','00000000-0000-0000-0000-000000007210','mercadopago'),
  ('00000000-0000-0000-0000-000000007221','00000000-0000-0000-0000-000000007211','mercadopago');
INSERT INTO billing.subscriptions(id,customer_id,plan_id,status,provider,external_subscription_id,current_period_start,current_period_end,created_at)
SELECT '00000000-0000-0000-0000-000000007230','00000000-0000-0000-0000-000000007220',id,'paused','mercadopago','pre-72-a',
  now()-interval '40 days',now()-interval '10 days',now()-interval '40 days'
FROM billing.plans WHERE slug='pro' AND "interval"='month';

SELECT set_config('app.pro',(SELECT id::text FROM billing.plans WHERE slug='pro' AND "interval"='month'),true);
SELECT set_config('app.scale',(SELECT id::text FROM billing.plans WHERE slug='scale' AND "interval"='month'),true);
SELECT set_config('request.jwt.claims',json_build_object('sub','00000000-0000-0000-0000-000000007201','role','authenticated')::text,true);

-- Paused
SELECT results_eq($$SELECT plan_slug,status::text FROM public.get_billing_overview('00000000-0000-0000-0000-000000007210')$$,
  $$VALUES ('pro'::text,'paused'::text)$$,'a paused subscription stays visible so it can be canceled');
SELECT is((SELECT plan_slug FROM public.get_account_entitlements('00000000-0000-0000-0000-000000007210')),'free','a paused subscription grants no paid access');
SELECT throws_ok($$SELECT * FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007210',current_setting('app.scale')::uuid,'mercadopago')$$,
  'active_paid_subscription_exists','a paused subscription blocks a second checkout');
SELECT is((SELECT count(*)::int FROM billing.checkout_intents WHERE account_id='00000000-0000-0000-0000-000000007210'
  AND status IN ('reserved','pending')),0,'a blocked checkout leaves no reservation');
UPDATE billing.subscriptions SET status='active' WHERE id='00000000-0000-0000-0000-000000007230';
SELECT throws_ok($$SELECT * FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007210',current_setting('app.scale')::uuid,'mercadopago')$$,
  'active_paid_subscription_exists','an active subscription blocks a second checkout');
UPDATE billing.subscriptions SET status='canceled' WHERE id='00000000-0000-0000-0000-000000007230';
SELECT is((SELECT action FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007210',current_setting('app.scale')::uuid,'mercadopago')),
  'create','a canceled subscription allows a new checkout');
SELECT is((SELECT count(*)::int FROM public.get_billing_overview('00000000-0000-0000-0000-000000007210')),0,'a canceled subscription past its period is not shown');

-- Pausing and reactivating are separate changes, even when the status repeats.
UPDATE billing.subscriptions SET status='active' WHERE id='00000000-0000-0000-0000-000000007230';
SELECT is(public.apply_subscription_updated('mercadopago','pre-72-a_paused_2027-01-22','00000000-0000-0000-0000-000000007210','pre-72-a',NULL,'paused',NULL,NULL,false,NULL,'{}'::jsonb),'applied','a pause is applied');
SELECT is(public.apply_subscription_updated('mercadopago','pre-72-a_authorized_2027-01-25','00000000-0000-0000-0000-000000007210','pre-72-a',NULL,'active',NULL,NULL,false,NULL,'{}'::jsonb),'applied','a later reactivation is applied');
SELECT is((SELECT status::text FROM billing.subscriptions WHERE id='00000000-0000-0000-0000-000000007230'),'active','a reactivated subscription is active again');
UPDATE billing.subscriptions SET status='canceled' WHERE id='00000000-0000-0000-0000-000000007230';

-- An access-granting subscription wins over a newer paused one.
INSERT INTO billing.subscriptions(id,customer_id,plan_id,status,provider,external_subscription_id,current_period_start,current_period_end,created_at)
VALUES
  ('00000000-0000-0000-0000-000000007231','00000000-0000-0000-0000-000000007221',current_setting('app.pro')::uuid,'active','mercadopago','pre-72-b',now()-interval '5 days',now()+interval '25 days',now()-interval '5 days'),
  ('00000000-0000-0000-0000-000000007232','00000000-0000-0000-0000-000000007221',current_setting('app.scale')::uuid,'paused','mercadopago','pre-72-c',NULL,NULL,now());
SELECT is((SELECT external_subscription_id FROM public.get_billing_overview('00000000-0000-0000-0000-000000007211')),'pre-72-b','the active subscription wins over a newer paused one');
UPDATE billing.subscriptions SET status='canceled' WHERE id='00000000-0000-0000-0000-000000007232';

-- Plan change
SELECT throws_ok($$SELECT public.set_billing_pending_plan('00000000-0000-0000-0000-000000007210','mercadopago','pre-72-b',current_setting('app.scale')::uuid,102990)$$,
  'billing_subscription_not_found','a subscription of another account cannot be changed');
SELECT throws_ok($$SELECT public.set_billing_pending_plan('00000000-0000-0000-0000-000000007211','mercadopago','pre-72-b',current_setting('app.pro')::uuid,19990)$$,
  'billing_plan_unchanged','the current plan cannot be scheduled');
SELECT throws_ok($$SELECT public.set_billing_pending_plan('00000000-0000-0000-0000-000000007211','mercadopago','pre-72-b',current_setting('app.scale')::uuid,0)$$,
  'billing_pending_plan_amount_invalid','a scheduled plan needs a positive price');
SELECT is(public.set_billing_pending_plan('00000000-0000-0000-0000-000000007211','mercadopago','pre-72-b',current_setting('app.scale')::uuid,102990),
  'scheduled','a plan change is scheduled');
SELECT results_eq($$SELECT plan_slug,pending_plan_slug,pending_plan_name FROM public.get_billing_overview('00000000-0000-0000-0000-000000007211')$$,
  $$SELECT 'pro'::text,'scale'::text,name FROM billing.plans WHERE id=current_setting('app.scale')::uuid$$,'the overview shows the current and the scheduled plan');
SELECT is((SELECT plan_slug FROM public.get_account_entitlements('00000000-0000-0000-0000-000000007211')),'pro','scheduling grants nothing before the new price is paid');

-- The provider keeps charging the first scheduled price, so it cannot be replaced or moved.
INSERT INTO billing.plans(id,slug,name,"interval",price,currency,is_active)
VALUES('00000000-0000-0000-0000-000000007240','other-72','Other','month',50000,'CLP',true);
SELECT throws_ok($$SELECT public.set_billing_pending_plan('00000000-0000-0000-0000-000000007211','mercadopago','pre-72-b','00000000-0000-0000-0000-000000007240',50000)$$,
  'billing_plan_change_pending','another plan cannot replace a scheduled change');
SELECT throws_ok($$SELECT public.set_billing_pending_plan('00000000-0000-0000-0000-000000007211','mercadopago','pre-72-b',current_setting('app.scale')::uuid,109990)$$,
  'billing_plan_change_pending','the price of a scheduled change cannot be replaced');
UPDATE billing.subscriptions SET pending_plan_requested_at=now()-interval '1 day' WHERE id='00000000-0000-0000-0000-000000007231';
SELECT is(public.set_billing_pending_plan('00000000-0000-0000-0000-000000007211','mercadopago','pre-72-b',current_setting('app.scale')::uuid,102990),'scheduled','repeating a scheduled change is accepted');
SELECT is((SELECT pending_plan_requested_at FROM billing.subscriptions WHERE id='00000000-0000-0000-0000-000000007231'),now()-interval '1 day','repeating it keeps the original request time');

INSERT INTO billing.invoices(customer_id,subscription_id,provider,external_invoice_id,status,currency,total,amount_paid,paid_at)
VALUES('00000000-0000-0000-0000-000000007221','00000000-0000-0000-0000-000000007231','mercadopago','inv-72-old','paid','CLP',19990,19990,now()+interval '1 hour');
SELECT is((SELECT plan_slug FROM public.get_account_entitlements('00000000-0000-0000-0000-000000007211')),'pro','a charge at the old price keeps the old plan');
INSERT INTO billing.invoices(customer_id,subscription_id,provider,external_invoice_id,status,currency,total,amount_paid)
VALUES('00000000-0000-0000-0000-000000007221','00000000-0000-0000-0000-000000007231','mercadopago','inv-72-new','open','CLP',102990,0);
SELECT is((SELECT plan_slug FROM public.get_account_entitlements('00000000-0000-0000-0000-000000007211')),'pro','an unpaid charge at the new price keeps the old plan');
UPDATE billing.invoices SET status='paid',amount_paid=102990,paid_at=now()+interval '1 hour' WHERE external_invoice_id='inv-72-new';
SELECT is((SELECT plan_slug FROM public.get_account_entitlements('00000000-0000-0000-0000-000000007211')),'scale','the paid charge at the new price applies the plan');
SELECT is((SELECT pending_plan_slug FROM public.get_billing_overview('00000000-0000-0000-0000-000000007211')),NULL,'an applied change is no longer pending');

-- Downgrade: an old invoice at the target price must not apply it early.
SELECT is(public.set_billing_pending_plan('00000000-0000-0000-0000-000000007211','mercadopago','pre-72-b',current_setting('app.pro')::uuid,19990),
  'scheduled','a downgrade is scheduled');
UPDATE billing.invoices SET paid_at=now()-interval '30 days' WHERE external_invoice_id='inv-72-old';
SELECT is((SELECT plan_slug FROM public.get_account_entitlements('00000000-0000-0000-0000-000000007211')),'scale','a payment older than the request does not apply the downgrade');
SELECT is(public.set_billing_pending_plan('00000000-0000-0000-0000-000000007211','mercadopago','pre-72-b',NULL,NULL),'cleared','a scheduled change can be undone');
UPDATE billing.invoices SET paid_at=now()+interval '2 hours' WHERE external_invoice_id='inv-72-old';
SELECT is((SELECT plan_slug FROM public.get_account_entitlements('00000000-0000-0000-0000-000000007211')),'scale','an undone change is never applied');
UPDATE billing.subscriptions SET status='paused' WHERE id='00000000-0000-0000-0000-000000007231';
SELECT throws_ok($$SELECT public.set_billing_pending_plan('00000000-0000-0000-0000-000000007211','mercadopago','pre-72-b',current_setting('app.pro')::uuid,19990)$$,
  'billing_subscription_not_active','a paused subscription cannot change plan');

-- Claims
SELECT ok(public.upsert_billing_financial_anomaly('mercadopago','claim','claim-72','opened:claim','00000000-0000-0000-0000-000000007211','00000000-0000-0000-0000-000000007231') IS NOT NULL,'a claim is recorded');
SELECT is(public.upsert_billing_financial_anomaly('mercadopago','claim','claim-72','closed:dispute'),
  (SELECT id FROM billing.financial_anomalies WHERE external_resource_id='claim-72'),'an update of the same claim reuses its record');
SELECT results_eq($$SELECT observed_status,occurrence_count,account_id FROM billing.financial_anomalies WHERE external_resource_id='claim-72'$$,
  $$VALUES ('closed:dispute'::text,2,'00000000-0000-0000-0000-000000007211'::uuid)$$,'the record keeps the latest status and its account');

SELECT * FROM finish();
ROLLBACK;
