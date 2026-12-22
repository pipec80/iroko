-- pgTAP: late notices never revive or demote a subscription, abandoned checkouts can be
-- replaced, plan readers agree on the current plan, and unused lookups are gone.
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(33);

INSERT INTO auth.users(id,email,raw_user_meta_data,created_at,updated_at,confirmation_token,email_confirmed_at,recovery_token,aud,role)
VALUES('00000000-0000-0000-0000-000000007301','closeout-owner@example.com','{}',now(),now(),'',now(),'','authenticated','authenticated');
INSERT INTO public.accounts(id,type,name,slug,created_by)
VALUES
  ('00000000-0000-0000-0000-000000007310','team','Closeout A','closeout-73-a','00000000-0000-0000-0000-000000007301'),
  ('00000000-0000-0000-0000-000000007311','team','Closeout B','closeout-73-b','00000000-0000-0000-0000-000000007301'),
  ('00000000-0000-0000-0000-000000007312','team','Closeout C','closeout-73-c','00000000-0000-0000-0000-000000007301');
INSERT INTO public.accounts_memberships(account_id,user_id,role)
VALUES
  ('00000000-0000-0000-0000-000000007310','00000000-0000-0000-0000-000000007301','owner'),
  ('00000000-0000-0000-0000-000000007311','00000000-0000-0000-0000-000000007301','owner'),
  ('00000000-0000-0000-0000-000000007312','00000000-0000-0000-0000-000000007301','owner');
INSERT INTO billing.customers(id,account_id,provider)
VALUES
  ('00000000-0000-0000-0000-000000007320','00000000-0000-0000-0000-000000007310','mercadopago'),
  ('00000000-0000-0000-0000-000000007321','00000000-0000-0000-0000-000000007311','mercadopago');
SELECT set_config('app.pro',(SELECT id::text FROM billing.plans WHERE slug='pro' AND "interval"='month'),true);
SELECT set_config('app.scale',(SELECT id::text FROM billing.plans WHERE slug='scale' AND "interval"='month'),true);
SELECT set_config('request.jwt.claims',json_build_object('sub','00000000-0000-0000-0000-000000007301','role','authenticated')::text,true);

-- Late notices
INSERT INTO billing.subscriptions(id,customer_id,plan_id,status,provider,external_subscription_id,current_period_start,current_period_end,created_at)
VALUES('00000000-0000-0000-0000-000000007330','00000000-0000-0000-0000-000000007320',current_setting('app.pro')::uuid,'active','mercadopago','pre-73-a',
  now()-interval '5 days',now()+interval '25 days',now()-interval '5 days');
SELECT is(public.apply_subscription_updated('mercadopago','late-pending-73','00000000-0000-0000-0000-000000007310','pre-73-a',NULL,'incomplete',NULL,NULL,false,NULL,'{}'::jsonb),
  'applied','a late pending notice is accepted');
SELECT is((SELECT status::text FROM billing.subscriptions WHERE external_subscription_id='pre-73-a'),'active','a late pending notice does not remove access');
SELECT is(public.apply_subscription_updated('mercadopago','reconciled-cancel-73','00000000-0000-0000-0000-000000007310','pre-73-a',NULL,'canceled',NULL,NULL,false,NULL,'{}'::jsonb),
  'applied','a reconciled cancellation is applied');
SELECT ok((SELECT status='canceled' AND canceled_at IS NOT NULL FROM billing.subscriptions WHERE external_subscription_id='pre-73-a'),'a reconciled cancellation records when it happened');
SELECT is(public.apply_subscription_updated('mercadopago','late-active-73','00000000-0000-0000-0000-000000007310','pre-73-a',NULL,'active',NULL,NULL,false,NULL,'{}'::jsonb),
  'applied','a late active notice is accepted');
SELECT is((SELECT status::text FROM billing.subscriptions WHERE external_subscription_id='pre-73-a'),'canceled','a late active notice does not revive a canceled subscription');
SELECT is((SELECT count(*)::int FROM billing.events WHERE external_event_id IN ('late-pending-73','late-active-73')),2,'ignored states stay in the audit trail');

-- Every reader picks the same current plan
INSERT INTO billing.subscriptions(id,customer_id,plan_id,status,provider,external_subscription_id,current_period_start,current_period_end,created_at)
VALUES
  ('00000000-0000-0000-0000-000000007331','00000000-0000-0000-0000-000000007321',current_setting('app.scale')::uuid,'active','mercadopago','pre-73-old',now()-interval '9 days',now()+interval '20 days',now()-interval '9 days'),
  ('00000000-0000-0000-0000-000000007332','00000000-0000-0000-0000-000000007321',current_setting('app.pro')::uuid,'canceled','mercadopago','pre-73-new',now()-interval '1 day',now()+interval '29 days',now()-interval '1 day');
SELECT is((SELECT plan_slug FROM public.get_billing_overview('00000000-0000-0000-0000-000000007311')),'scale','the overview shows the active plan');
SELECT is((SELECT plan_slug FROM public.get_account_entitlements('00000000-0000-0000-0000-000000007311')),'scale','permissions follow the active plan, not a newer canceled one');
SELECT is((SELECT plan_slug FROM public.get_account_subscription('00000000-0000-0000-0000-000000007311')),'scale','members see the active plan too');

-- The payment warning belongs to the active subscription, not to a newer canceled one
INSERT INTO billing.payment_attempts(provider,subscription_id,external_payment_id,external_invoice_id,status,amount,currency,failure_code,attempted_at)
VALUES('mercadopago','00000000-0000-0000-0000-000000007331','pay-73','inv-73','failed',19990,'CLP','cc_rejected_other_reason',now());
SELECT is((SELECT state FROM public.get_billing_payment_health('00000000-0000-0000-0000-000000007311')),'attention_required','a rejected charge of the active subscription is reported');

-- Abandoned checkouts
SELECT is((SELECT action FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007312',current_setting('app.pro')::uuid,'mercadopago')),'create','the first plan reserves a checkout');
SELECT is((SELECT action FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007312',current_setting('app.scale')::uuid,'mercadopago')),'processing','another plan waits while the first checkout is being created');
SELECT is(public.attach_billing_checkout_remote((SELECT id FROM billing.checkout_intents WHERE account_id='00000000-0000-0000-0000-000000007312'),'pre-73-c','https://www.mercadopago.cl/checkout/73'),'attached','the first checkout is attached');
SELECT results_eq($$SELECT action,url,external_subscription_id FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007312',current_setting('app.pro')::uuid,'mercadopago')$$,
  $$VALUES ('resume'::text,'https://www.mercadopago.cl/checkout/73'::text,'pre-73-c'::text)$$,'the same plan resumes its checkout');
SELECT results_eq($$SELECT action,url,external_subscription_id FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007312',current_setting('app.scale')::uuid,'mercadopago')$$,
  $$VALUES ('replace'::text,NULL::text,'pre-73-c'::text)$$,'another plan asks to replace the abandoned checkout');
SELECT is((SELECT count(*)::int FROM billing.checkout_intents WHERE account_id='00000000-0000-0000-0000-000000007312'),1,'asking to replace creates nothing by itself');
SELECT is(public.apply_subscription_canceled('mercadopago','replace-73','00000000-0000-0000-0000-000000007312','pre-73-c',now(),NULL,'{}'::jsonb),'applied','the abandoned subscription is canceled');
SELECT is((SELECT action FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007312',current_setting('app.scale')::uuid,'mercadopago')),'create','the new plan can then start its own checkout');
SELECT is(public.mark_billing_checkout_failed((SELECT id FROM billing.checkout_intents WHERE account_id='00000000-0000-0000-0000-000000007312' AND status='reserved'),'provider_outcome_unknown',true),'needs_review','an unknown outcome needs review');
SELECT is((SELECT action FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007312',current_setting('app.scale')::uuid,'mercadopago')),'needs_review','an unknown outcome without remote id still authorizes nothing');
SELECT ok((SELECT subscription_id IS NOT NULL FROM public.resolve_billing_checkout_reference((SELECT id FROM billing.checkout_intents WHERE account_id='00000000-0000-0000-0000-000000007312' AND status='needs_review'),'pre-73-d')),'a notice links the checkout that never answered');
SELECT results_eq($$SELECT action,external_subscription_id FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007312',current_setting('app.scale')::uuid,'mercadopago')$$,
  $$VALUES ('replace'::text,'pre-73-d'::text)$$,'a linked checkout without a payment page is replaced instead of blocking forever');

UPDATE billing.checkout_intents SET checkout_url='https://www.mercadopago.cl/checkout/73d', created_at=now()-interval '31 days'
WHERE external_subscription_id='pre-73-d';
SELECT is((SELECT action FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007312',current_setting('app.scale')::uuid,'mercadopago')),'replace','an old payment page is replaced instead of resumed');
SELECT is(public.apply_subscription_canceled('mercadopago','replace-73-d','00000000-0000-0000-0000-000000007312','pre-73-d',now(),NULL,'{}'::jsonb),'applied','the old checkout is canceled');

-- A creation that never answered stops blocking, and a late notice is still linked
INSERT INTO billing.checkout_intents(id,account_id,plan_id,provider,status,failure_code,created_at)
VALUES('00000000-0000-0000-0000-000000007340','00000000-0000-0000-0000-000000007312',current_setting('app.pro')::uuid,'mercadopago','needs_review','provider_outcome_unknown',now()-interval '31 minutes');
SELECT is((SELECT action FROM public.reserve_billing_checkout('00000000-0000-0000-0000-000000007312',current_setting('app.scale')::uuid,'mercadopago')),'create','a creation unconfirmed for 30 minutes stops blocking');
SELECT ok((SELECT subscription_id IS NOT NULL FROM public.resolve_billing_checkout_reference('00000000-0000-0000-0000-000000007340','pre-73-late')),'a late notice is still linked to its account');
SELECT is((SELECT status FROM billing.checkout_intents WHERE id='00000000-0000-0000-0000-000000007340'),'canceled','linking it does not reopen the abandoned checkout');
SELECT is((SELECT count(*)::int FROM billing.checkout_intents WHERE account_id='00000000-0000-0000-0000-000000007312' AND status='reserved'),1,'the new checkout keeps its reservation');

-- Grants
SELECT ok(has_function_privilege('service_role','public.reserve_billing_checkout(uuid,uuid,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.reserve_billing_checkout(uuid,uuid,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.reserve_billing_checkout(uuid,uuid,text)','EXECUTE'),'only the server can reserve a checkout');
SELECT hasnt_function('public','get_plan_provider_id','the unused provider price lookup is gone');
SELECT hasnt_function('public','get_account_id_by_external_subscription','the unused subscription lookup is gone');
SELECT ok(NOT has_function_privilege('anon','billing.assert_provider_price_matches_plan()','EXECUTE')
  AND NOT has_function_privilege('authenticated','billing.assert_provider_price_matches_plan()','EXECUTE'),'the price trigger is not callable by API roles');

SELECT * FROM finish();
ROLLBACK;
