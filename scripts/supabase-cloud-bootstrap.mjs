import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Deja un proyecto Supabase Cloud igual a los demás usando solo el repo:
// migraciones + Vault, buckets, Edge Function con sus secretos, configuración
// de Auth/API/DB y ajustes de Postgres. Cada paso remoto lo confirma el
// propietario en el prompt de la CLI. Los secretos se leen del entorno y nunca
// se imprimen. Procedimiento: docs/runbooks/supabase-cloud-restore.md.

// Única fuente de la referencia, el remitente y los nombres de secretos.
const CONFIG_FILE = new URL('../supabase/config.toml', import.meta.url);
const EDGE_FUNCTION = 'process-email-queue';
// Overrides de Postgres de producción que no tienen clave en config.toml.
const POSTGRES_OVERRIDES = ['log_connections=true', 'log_disconnections=true'];
const SHARED_ENV = [
  'GOOGLE_CLIENT_ID',
  'SUPABASE_AUTH_CAPTCHA_SECRET',
  'SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET',
];

/** Lee las claves de texto de una línea; config.toml no necesita más que eso aquí. */
function readSections(toml) {
  const sections = {};
  let current = {};
  for (const line of toml.split(/\r?\n/)) {
    const header = /^\[([^[\]]+)\]\s*(?:#.*)?$/.exec(line);
    if (header) current = sections[header[1]] ??= {};
    const entry = /^(\w+)\s*=\s*"([^"]*)"\s*(?:#.*)?$/.exec(line);
    if (entry) current[entry[1]] = entry[2];
  }
  return sections;
}

const envName = (value) => /^env\((\w+)\)$/.exec(value ?? '')?.[1];

/** Destinos declarados en los bloques [remotes.<nombre>] de config.toml. */
export function readTargets(toml) {
  const sections = readSections(toml);
  const names = Object.keys(sections)
    .map((section) => /^remotes\.([\w-]+)$/.exec(section)?.[1])
    .filter(Boolean);
  return Object.fromEntries(
    names.map((name) => {
      const block = `remotes.${name}`;
      const vault = sections[`${block}.db.vault`] ?? {};
      const smtp = sections[`${block}.auth.email.smtp`] ?? {};
      const required = (value, key) => {
        if (!value) throw new Error(`Falta en [${block}] de config.toml: ${key}`);
        return value;
      };
      return [
        name,
        {
          ref: required(sections[block].project_id, 'project_id'),
          fromEmail: required(smtp.admin_email, 'auth.email.smtp.admin_email'),
          resendKey: required(envName(smtp.pass), 'auth.email.smtp.pass = "env(...)"'),
          emailWorkerSecret: required(
            envName(vault.email_worker_secret),
            'db.vault.email_worker_secret = "env(...)"',
          ),
          vaultSecrets: Object.values(vault).map(envName).filter(Boolean),
        },
      ];
    }),
  );
}

export const STEPS = ['db', 'buckets', 'functions', 'secrets', 'config', 'postgres'];

/** Variables de entorno que exige cada paso para un destino. */
function requiredEnv(target, step) {
  switch (step) {
    case 'db':
      return target.vaultSecrets;
    case 'secrets':
      return [target.emailWorkerSecret, target.resendKey];
    case 'config':
      return [...SHARED_ENV, target.resendKey];
    default:
      return [];
  }
}

/** Arma el plan y lista las variables faltantes, sin ejecutar nada. */
export function planBootstrap(targets, name, steps, env) {
  const target = targets[name];
  if (!target)
    throw new Error(`Destino desconocido: ${name}. Usa: ${Object.keys(targets).join(', ')}`);
  const unknown = steps.filter((step) => !STEPS.includes(step));
  if (unknown.length > 0)
    throw new Error(`Pasos desconocidos: ${unknown.join(', ')}. Usa: ${STEPS.join(', ')}`);
  const ordered = STEPS.filter((step) => steps.includes(step));
  const missing = [...new Set(ordered.flatMap((step) => requiredEnv(target, step)))].filter(
    (name) => !env[name],
  );
  return { ref: target.ref, steps: ordered, missing };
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
  if (!options.target)
    throw new Error('Falta --target=<nombre>, el de un bloque [remotes.<nombre>] de config.toml');
  return options;
}

/** Líneas del archivo de secretos de la Edge Function. */
export function edgeSecrets(target, env) {
  return [
    `CRON_SECRET=${env[target.emailWorkerSecret]}`,
    `RESEND_API_KEY=${env[target.resendKey]}`,
    `FROM_EMAIL=${target.fromEmail}`,
  ];
}

function writeSecretsFile(target, env) {
  const dir = mkdtempSync(join(tmpdir(), 'iroko-edge-'));
  const file = join(dir, 'edge.env');
  writeFileSync(file, `${edgeSecrets(target, env).join('\n')}\n`, { mode: 0o600 });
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
  const targets = readTargets(readFileSync(CONFIG_FILE, 'utf8'));
  const plan = planBootstrap(targets, options.target, options.steps, process.env);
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
    const secrets =
      step === 'secrets' ? writeSecretsFile(targets[options.target], process.env) : undefined;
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
