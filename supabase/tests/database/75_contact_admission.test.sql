-- Contact's email budget is reserved before the application calls its provider.
BEGIN;
SELECT plan(16);

SELECT ok(NOT has_function_privilege('anon', 'public.admit_contact_submission(inet)', 'EXECUTE'),
  'anon cannot call contact admission');
SELECT ok(NOT has_function_privilege('authenticated', 'public.admit_contact_submission(inet)', 'EXECUTE'),
  'authenticated cannot call contact admission directly');
SELECT ok(has_function_privilege('service_role', 'public.admit_contact_submission(inet)', 'EXECUTE'),
  'the application can reserve contact budget');
SELECT ok(NOT has_table_privilege('service_role', 'private.contact_admissions', 'SELECT,INSERT'),
  'the application cannot read or insert reservations directly');

DELETE FROM private.contact_admissions;
SET LOCAL ROLE service_role;
SELECT ok(public.admit_contact_submission('192.0.2.1'), 'first submission is admitted');
SELECT ok(public.admit_contact_submission('192.0.2.1'), 'second submission is admitted');
SELECT ok(public.admit_contact_submission('192.0.2.1'), 'third submission is admitted');
SELECT ok(NOT public.admit_contact_submission('192.0.2.1'), 'fourth submission in the IP window is denied');
SELECT ok(public.admit_contact_submission('192.0.2.2'), 'another IP can still submit');
SELECT ok(NOT public.admit_contact_submission(NULL), 'missing IP is denied');
SELECT ok(NOT public.admit_contact_submission('192.0.2.0/24'), 'a network is not an individual IP');
RESET ROLE;

INSERT INTO private.contact_admissions (client_ip, admitted_at)
SELECT '192.0.2.3', clock_timestamp() - interval '16 minutes'
FROM generate_series(1, 3);
SELECT ok(public.admit_contact_submission('192.0.2.3'), 'expired IP slots can be used again');

INSERT INTO private.contact_admissions (client_ip, admitted_at)
SELECT '192.0.2.4', clock_timestamp()
FROM generate_series(1, 20 - (SELECT count(*)::integer FROM private.contact_admissions));
SELECT ok(NOT public.admit_contact_submission('192.0.2.5'), 'the global cap applies to a fresh IP');
SELECT is((SELECT count(*) FROM private.contact_admissions), 20::bigint, 'denials consume no extra slots');

INSERT INTO private.contact_admissions (client_ip, admitted_at)
VALUES ('192.0.2.6', clock_timestamp() - interval '25 hours');
SELECT private.cleanup_contact_admissions();
SELECT ok(
  NOT EXISTS (SELECT 1 FROM private.contact_admissions WHERE client_ip = '192.0.2.6')
  AND (SELECT count(*) FROM private.contact_admissions) = 20,
  'cleanup removes only expired reservations'
);
SELECT ok(EXISTS (
  SELECT 1 FROM cron.job
  WHERE jobname = 'cleanup-rate-limits'
    AND strpos(command, 'SELECT private.cleanup_contact_admissions();') > 0
), 'existing cron invokes contact cleanup');

SELECT * FROM finish();
ROLLBACK;
