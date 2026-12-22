-- pgTAP: list_account_invoices exposes the payment number of the successful charge.
-- Run with: pnpm supa:test

BEGIN;
SELECT plan(7);

SELECT ok(has_function_privilege('authenticated','public.list_account_invoices(uuid,integer,timestamptz,uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.list_account_invoices(uuid,integer,timestamptz,uuid)','EXECUTE'),'recreated function keeps its least-privilege grants');
SELECT ok((SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc
  WHERE oid='public.list_account_invoices(uuid,integer,timestamptz,uuid)'::regprocedure),'recreated function keeps definer hardening');

INSERT INTO auth.users(id,email,raw_user_meta_data,created_at,updated_at,confirmation_token,email_confirmed_at,recovery_token,aud,role)
VALUES
  ('00000000-0000-0000-0000-000000007101','receipt-owner@example.com','{}',now(),now(),'',now(),'','authenticated','authenticated'),
  ('00000000-0000-0000-0000-000000007102','receipt-member@example.com','{}',now(),now(),'',now(),'','authenticated','authenticated');
INSERT INTO public.accounts(id,type,name,slug,created_by)
VALUES('00000000-0000-0000-0000-000000007110','team','Receipts','receipts-71','00000000-0000-0000-0000-000000007101');
INSERT INTO public.accounts_memberships(account_id,user_id,role)
VALUES
  ('00000000-0000-0000-0000-000000007110','00000000-0000-0000-0000-000000007101','owner'),
  ('00000000-0000-0000-0000-000000007110','00000000-0000-0000-0000-000000007102','member');
INSERT INTO billing.customers(id,account_id,provider,external_id)
VALUES('00000000-0000-0000-0000-000000007120','00000000-0000-0000-0000-000000007110','mercadopago','cus-71');

-- 1: rejected first, then paid; 2: only rejected; 3: no attempt recorded.
INSERT INTO billing.invoices(id,customer_id,provider,external_invoice_id,status,currency,total,amount_paid)
SELECT ('00000000-0000-0000-0000-00000000713'||n)::uuid,'00000000-0000-0000-0000-000000007120','mercadopago','inv-71-'||n,
  (CASE WHEN n=2 THEN 'open' ELSE 'paid' END)::billing.invoice_status,'CLP',19990,19990
FROM generate_series(1,3) AS n;
INSERT INTO billing.payment_attempts(provider,invoice_id,external_payment_id,status,attempted_at)
VALUES
  ('mercadopago','00000000-0000-0000-0000-000000007131','pay-71-ok','paid',now()-interval '1 hour'),
  ('mercadopago','00000000-0000-0000-0000-000000007131','pay-71-late-failure','failed',now()),
  ('mercadopago','00000000-0000-0000-0000-000000007132','pay-71-rejected','failed',now());

SELECT set_config('request.jwt.claims',json_build_object('sub','00000000-0000-0000-0000-000000007101','role','authenticated')::text,true);
SELECT is((SELECT count(*)::int FROM public.list_account_invoices('00000000-0000-0000-0000-000000007110')),3,'attempts do not duplicate invoices');
SELECT is((SELECT payment_reference FROM public.list_account_invoices('00000000-0000-0000-0000-000000007110') WHERE id='00000000-0000-0000-0000-000000007131'),'pay-71-ok','a paid invoice shows its successful payment');
SELECT is((SELECT payment_reference FROM public.list_account_invoices('00000000-0000-0000-0000-000000007110') WHERE id='00000000-0000-0000-0000-000000007132'),NULL,'a rejected payment is never shown as a receipt');
SELECT is((SELECT payment_reference FROM public.list_account_invoices('00000000-0000-0000-0000-000000007110') WHERE id='00000000-0000-0000-0000-000000007133'),NULL,'an invoice without attempts has no reference');

SELECT set_config('request.jwt.claims',json_build_object('sub','00000000-0000-0000-0000-000000007102','role','authenticated')::text,true);
SELECT throws_ok($$SELECT * FROM public.list_account_invoices('00000000-0000-0000-0000-000000007110')$$,'not_authorized','a member still cannot read invoices');

SELECT * FROM finish();
ROLLBACK;
