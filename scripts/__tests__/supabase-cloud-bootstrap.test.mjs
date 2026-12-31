import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  commandsFor,
  edgeSecrets,
  planBootstrap,
  readTarget,
  STEPS,
} from '../supabase-cloud-bootstrap.mjs';

const config = readFileSync(new URL('../../supabase/config.toml', import.meta.url), 'utf8');
const iroko = readTarget(config, 'iroko');
const buyerToml = `
[remotes.tienda-prod]
project_id = "abcdefghijklmnopqrst" # comentario

[remotes.tienda-prod.db.vault]
project_url = "https://abcdefghijklmnopqrst.supabase.co"
email_worker_secret = "env(TIENDA_EMAIL_WORKER)"
  webhook_worker_secret = 'env(TIENDA_WEBHOOK_WORKER)'

[remotes.tienda-prod.auth]
additional_redirect_urls = [
  "https://tienda.example/**",
]

[remotes.tienda-prod.auth.email.smtp]
pass = "env(TIENDA_RESEND)"
admin_email = "hola@tienda.example"
`;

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
  const plan = planBootstrap(iroko, STEPS, prodEnv);
  assert.equal(plan.ref, 'rgrxlygtmvavqzkjyywg');
  assert.deepEqual(plan.steps, STEPS);
  assert.deepEqual(plan.missing, []);
});

test('solo existe el destino iroko desde que se retiró iroko-qa', () => {
  assert.throws(() => readTarget(config, 'qa'), /Destino desconocido/);
});

test('reporta cada variable faltante una sola vez y respeta el orden canónico', () => {
  const plan = planBootstrap(iroko, ['config', 'secrets'], {});
  assert.deepEqual(plan.steps, ['secrets', 'config']);
  assert.deepEqual(plan.missing, [
    'IROKO_PROD_EMAIL_WORKER_SECRET',
    'IROKO_PROD_RESEND_SMTP_PASS',
    'GOOGLE_CLIENT_ID',
    'SUPABASE_AUTH_CAPTCHA_SECRET',
    'SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET',
  ]);
});

test('rechaza destinos y pasos desconocidos', () => {
  assert.throws(() => readTarget(config, 'prod'), /Destino desconocido/);
  assert.throws(() => planBootstrap(iroko, ['reset'], {}), /Pasos desconocidos/);
});

test('toma la referencia, el remitente y los secretos del bloque del comprador', () => {
  const buyer = readTarget(buyerToml.replaceAll('\n', '\r\n'), 'tienda-prod');
  const plan = planBootstrap(buyer, ['db', 'secrets'], {});
  assert.equal(plan.ref, 'abcdefghijklmnopqrst');
  assert.deepEqual(plan.missing, ['TIENDA_EMAIL_WORKER', 'TIENDA_WEBHOOK_WORKER', 'TIENDA_RESEND']);
  assert.deepEqual(edgeSecrets(buyer, { TIENDA_EMAIL_WORKER: 'a', TIENDA_RESEND: 'b' }), [
    'CRON_SECRET=a',
    'RESEND_API_KEY=b',
    'FROM_EMAIL=hola@tienda.example',
  ]);
});

test('un bloque incompleto no bloquea a los demás destinos', () => {
  const toml = `${buyerToml}\n[remotes.borrador]\nproject_id = "zzzzzzzzzzzzzzzzzzzz"\n`;
  assert.equal(readTarget(toml, 'tienda-prod').ref, 'abcdefghijklmnopqrst');
  assert.throws(() => readTarget(toml, 'borrador'), /remotes\.borrador/);
});

test('los secretos de la función conservan el remitente de iroko', () => {
  assert.equal(edgeSecrets(iroko, prodEnv).at(-1), 'FROM_EMAIL=no-reply@chelipe.com');
});

for (const [clave, linea] of [
  ['project_id', 'project_id = "abcdefghijklmnopqrst" # comentario'],
  ['admin_email', 'admin_email = "hola@tienda.example"'],
  ['pass', 'pass = "env(TIENDA_RESEND)"'],
  ['email_worker_secret', 'email_worker_secret = "env(TIENDA_EMAIL_WORKER)"'],
])
  test(`nombra la clave que falta en el bloque: ${clave}`, () => {
    assert.throws(
      () => readTarget(buyerToml.replace(linea, ''), 'tienda-prod'),
      new RegExp(`tienda-prod.*${clave}`),
    );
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
