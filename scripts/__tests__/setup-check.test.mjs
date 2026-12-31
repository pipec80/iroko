import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';

const script = resolve('scripts/setup-check.mjs');
const directory = mkdtempSync(join(tmpdir(), 'setup-check-'));
after(() => rmSync(directory, { recursive: true, force: true }));

const required = [
  'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321',
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=do-not-print',
  'SUPABASE_SECRET_KEY=do-not-print',
  `IMPERSONATION_COOKIE_SECRET=${'ab'.repeat(32)}`,
  'SITE_URL=http://localhost:3000',
];

function check(lines, extraEnv = {}) {
  writeFileSync(join(directory, '.env.local'), lines.join('\n'));
  const { PATH, SystemRoot } = process.env;
  const result = spawnSync(process.execPath, [script], {
    cwd: directory,
    env: { PATH, SystemRoot, ...extraEnv },
    encoding: 'utf8',
  });
  assert.equal(result.stderr, '');
  assert.doesNotMatch(result.stdout, /do-not-print/);
  return { code: result.status, output: result.stdout };
}

test('a basic installation is complete, with its optional services off', () => {
  const { code, output } = check(required);
  assert.equal(code, 0);
  assert.match(output, /^\s+activo\s+Supabase$/m);
  assert.match(output, /^\s+apagado\s+Correos de la app$/m);
  assert.match(output, /^\s+apagado\s+Pagos$/m);
  assert.match(output, /^\s+revisar a mano\s+Captcha/m);
  assert.match(output, /^\s+revisar a mano\s+Correos de acceso/m);
});

test('a half configured service fails and explains what is missing', () => {
  const { code, output } = check([...required, 'RESEND_API_KEY=do-not-print']);
  assert.equal(code, 1);
  assert.match(output, /^\s+incompleto\s+Correos de la app$/m);
  assert.match(output, /FROM_EMAIL: falta/);
  assert.match(output, /Dónde conseguirla:/);
});

test('Stripe is never shown as active', () => {
  const { output } = check([
    ...required,
    'BILLING_DEFAULT_PROVIDER=stripe',
    'STRIPE_SECRET_KEY=do-not-print',
    'STRIPE_WEBHOOK_SECRET=do-not-print',
  ]);
  assert.match(output, /^\s+en desarrollo\s+Pagos$/m);
});

test('reports a badly written value with the rules of src/env.ts', () => {
  const { code, output } = check(
    required.map((line) =>
      line.startsWith('IMPERSONATION') ? 'IMPERSONATION_COOKIE_SECRET=do-not-print' : line,
    ),
  );
  assert.equal(code, 1);
  assert.match(output, /valor no válido[\s\S]*IMPERSONATION_COOKIE_SECRET:/i);
});

test('a missing required variable is reported once', () => {
  const { code, output } = check(required.filter((line) => !line.startsWith('SUPABASE_SECRET')));
  assert.equal(code, 1);
  assert.equal(output.split('SUPABASE_SECRET_KEY:').length - 1, 1);
});

test('the shell wins over the files, as in Next.js', () => {
  const { code } = check([...required, 'RESEND_API_KEY=do-not-print'], {
    FROM_EMAIL: 'do-not-print@example.test',
  });
  assert.equal(code, 0);
});

test('Google is off in the base Supabase configuration and on in the Cloud project', () => {
  const toml = readFileSync('supabase/config.toml', 'utf8').replaceAll('\r\n', '\n');
  const block = (name) => toml.split(`\n[${name}]\n`)[1]?.split('\n[')[0] ?? '';
  assert.match(block('auth.external.google'), /^enabled = false$/m);
  assert.match(block('remotes.iroko.auth.external.google'), /^enabled = true$/m);
});
