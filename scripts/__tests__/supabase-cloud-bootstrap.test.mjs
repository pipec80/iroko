import assert from 'node:assert/strict';
import test from 'node:test';

import { commandsFor, planBootstrap, STEPS } from '../supabase-cloud-bootstrap.mjs';

const prodEnv = {
  GOOGLE_CLIENT_ID: 'x',
  SUPABASE_AUTH_CAPTCHA_SECRET: 'x',
  SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET: 'x',
  IROKO_PROD_RESEND_SMTP_PASS: 'x',
  IROKO_PROD_EMAIL_WORKER_SECRET: 'x',
  IROKO_PROD_WEBHOOK_WORKER_SECRET: 'x',
  IROKO_PROD_BILLING_RECONCILIATION_SECRET: 'x',
};

test('plan completo de producción sin faltantes', () => {
  const plan = planBootstrap('iroko', STEPS, prodEnv);
  assert.equal(plan.ref, 'rgrxlygtmvavqzkjyywg');
  assert.deepEqual(plan.steps, STEPS);
  assert.deepEqual(plan.missing, []);
});

test('QA exige solo sus dos secretos de Vault, no los de workers de producción', () => {
  const plan = planBootstrap('qa', ['db'], {});
  assert.deepEqual(plan.missing, ['IROKO_QA_EMAIL_WORKER_SECRET']);
});

test('reporta cada variable faltante una sola vez y respeta el orden canónico', () => {
  const plan = planBootstrap('qa', ['config', 'secrets'], {});
  assert.deepEqual(plan.steps, ['secrets', 'config']);
  assert.deepEqual(plan.missing, [
    'IROKO_QA_EMAIL_WORKER_SECRET',
    'IROKO_QA_RESEND_API_KEY',
    'GOOGLE_CLIENT_ID',
    'SUPABASE_AUTH_CAPTCHA_SECRET',
    'SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET',
  ]);
});

test('rechaza destinos y pasos desconocidos', () => {
  assert.throws(() => planBootstrap('prod', STEPS, {}), /Destino desconocido/);
  assert.throws(() => planBootstrap('qa', ['reset'], {}), /Pasos desconocidos/);
});

test('todos los comandos apuntan al proyecto explícito y los secretos van por archivo', () => {
  for (const step of STEPS) {
    for (const args of commandsFor(step, 'abcdefghijklmnopqrst', 'edge.env')) {
      assert.ok(args.includes('--remote=abcdefghijklmnopqrst'), `${step} sin --remote`);
      assert.ok(
        !args.some((arg) => /SECRET=|KEY=/.test(arg)),
        `${step} pasa un secreto como argumento`,
      );
    }
  }
  assert.deepEqual(commandsFor('secrets', 'r', 'edge.env')[0].slice(-2), [
    '--env-file',
    'edge.env',
  ]);
});

test('el ajuste de Postgres incluye el flag requerido por Supabase CLI 3.6', () => {
  const [command] = commandsFor('postgres', 'abcdefghijklmnopqrst', '');
  assert.ok(command.includes('--experimental'));
});
