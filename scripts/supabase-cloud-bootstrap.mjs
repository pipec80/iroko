import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Deja un proyecto Supabase Cloud igual a los demás usando solo el repo:
// migraciones + Vault, buckets, Edge Function con sus secretos, configuración
// de Auth/API/DB y ajustes de Postgres. Cada paso remoto lo confirma el
// propietario en el prompt de la CLI. Los secretos se leen del entorno y nunca
// se imprimen. Procedimiento: docs/runbooks/supabase-cloud-restore.md.

const FROM_EMAIL = 'no-reply@chelipe.com';
const EDGE_FUNCTION = 'process-email-queue';
// Overrides de Postgres de producción que no tienen clave en config.toml.
const POSTGRES_OVERRIDES = ['log_connections=true', 'log_disconnections=true'];
const SHARED_ENV = [
  'GOOGLE_CLIENT_ID',
  'SUPABASE_AUTH_CAPTCHA_SECRET',
  'SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET',
];

export const TARGETS = {
  iroko: {
    ref: 'rgrxlygtmvavqzkjyywg',
    resendKey: 'IROKO_PROD_RESEND_SMTP_PASS',
    emailWorkerSecret: 'IROKO_PROD_EMAIL_WORKER_SECRET',
    extraVault: ['IROKO_PROD_WEBHOOK_WORKER_SECRET', 'IROKO_PROD_BILLING_RECONCILIATION_SECRET'],
  },
  qa: {
    ref: 'knkrbghxyrlgmnvylqrv',
    resendKey: 'IROKO_QA_RESEND_API_KEY',
    emailWorkerSecret: 'IROKO_QA_EMAIL_WORKER_SECRET',
    extraVault: [],
  },
};

export const STEPS = ['db', 'buckets', 'functions', 'secrets', 'config', 'postgres'];

/** Variables de entorno que exige cada paso para un destino. */
export function requiredEnv(target, step) {
  const t = TARGETS[target];
  switch (step) {
    case 'db':
      return [t.emailWorkerSecret, ...t.extraVault];
    case 'secrets':
      return [t.emailWorkerSecret, t.resendKey];
    case 'config':
      return [...SHARED_ENV, t.resendKey];
    default:
      return [];
  }
}

/** Arma el plan y lista las variables faltantes, sin ejecutar nada. */
export function planBootstrap(target, steps, env) {
  if (!TARGETS[target])
    throw new Error(`Destino desconocido: ${target}. Usa: ${Object.keys(TARGETS).join(', ')}`);
  const unknown = steps.filter((step) => !STEPS.includes(step));
  if (unknown.length > 0)
    throw new Error(`Pasos desconocidos: ${unknown.join(', ')}. Usa: ${STEPS.join(', ')}`);
  const ordered = STEPS.filter((step) => steps.includes(step));
  const missing = [...new Set(ordered.flatMap((step) => requiredEnv(target, step)))].filter(
    (name) => !env[name],
  );
  return { ref: TARGETS[target].ref, steps: ordered, missing };
}

/** Comandos de la CLI de un paso; los secretos solo viajan en el archivo temporal. */
export function commandsFor(step, ref, envFile) {
  const remote = `--remote=${ref}`;
  switch (step) {
    case 'db':
      return [['db', 'push', remote]];
    case 'buckets':
      return [['seed', 'buckets', remote]];
    case 'functions':
      // verify_jwt = false sale de [functions.process-email-queue] en config.toml.
      return [['functions', 'deploy', EDGE_FUNCTION, remote]];
    case 'secrets':
      return [['secrets', 'set', remote, '--env-file', envFile]];
    case 'config':
      return [
        ['config', 'diff', remote],
        ['config', 'push', remote],
      ];
    case 'postgres':
      return [
        [
          'postgres-config',
          'update',
          remote,
          '--experimental',
          ...POSTGRES_OVERRIDES.flatMap((pair) => ['--config', pair]),
        ],
      ];
    default:
      throw new Error(`Paso sin comandos: ${step}`);
  }
}

function parseArgs(argv) {
  const options = { target: '', steps: STEPS, dryRun: false };
  for (const arg of argv) {
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg.startsWith('--target=')) options.target = arg.slice('--target='.length);
    else if (arg.startsWith('--steps='))
      options.steps = arg.slice('--steps='.length).split(',').filter(Boolean);
    else throw new Error(`Argumento desconocido: ${arg}`);
  }
  if (!options.target) throw new Error('Falta --target=iroko|qa');
  return options;
}

function writeSecretsFile(target, env) {
  const t = TARGETS[target];
  const dir = mkdtempSync(join(tmpdir(), 'iroko-edge-'));
  const file = join(dir, 'edge.env');
  const lines = [
    `CRON_SECRET=${env[t.emailWorkerSecret]}`,
    `RESEND_API_KEY=${env[t.resendKey]}`,
    `FROM_EMAIL=${FROM_EMAIL}`,
  ];
  writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600 });
  return { file, dir };
}

function runCli(args) {
  process.stdout.write(`\n> supabase ${args.join(' ')}\n`);
  const result = spawnSync('supabase', args, { stdio: 'inherit', shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`supabase ${args.slice(0, 2).join(' ')} terminó con código ${result.status}`);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const plan = planBootstrap(options.target, options.steps, process.env);
  process.stdout.write(
    `Destino: ${options.target} (${plan.ref})\nPasos: ${plan.steps.join(' → ')}\n`,
  );
  if (plan.missing.length > 0) {
    process.stdout.write(
      `Faltan en la shell (cárgalas con Read-Host -MaskInput): ${plan.missing.join(', ')}\n`,
    );
    process.exitCode = 1;
    return;
  }
  if (options.dryRun) {
    for (const step of plan.steps)
      for (const args of commandsFor(step, plan.ref, '<archivo temporal>'))
        process.stdout.write(`  supabase ${args.join(' ')}\n`);
    return;
  }
  for (const step of plan.steps) {
    const secrets = step === 'secrets' ? writeSecretsFile(options.target, process.env) : undefined;
    try {
      for (const args of commandsFor(step, plan.ref, secrets?.file ?? '')) runCli(args);
    } finally {
      if (secrets) rmSync(secrets.dir, { recursive: true, force: true });
    }
  }
  process.stdout.write(
    '\nListo. Quedan los pasos fuera de Supabase del runbook (Vercel, Google, crons de billing).\n',
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
