/** Shows which services are on, off or half configured; it never prints a value. */
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { parseEnv } from 'node:util';

// Lets Node load the TypeScript of the app: the `@/` alias and the module type.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const target =
      specifier.startsWith('@/') ?
        new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href
      : specifier;
    const resolved = nextResolve(target, context);
    return resolved.url.endsWith('.ts') ? { ...resolved, format: 'module-typescript' } : resolved;
  },
});
const { describeProblem, inspectServices } = await import('../src/lib/config/services.ts');

const STATE_LABELS = {
  active: 'activo',
  off: 'apagado',
  incomplete: 'incompleto',
  manual: 'revisar a mano',
  unfinished: 'en desarrollo',
};
const LABEL_WIDTH = 16;
const NOTE_INDENT = ' '.repeat(LABEL_WIDTH + 2);

/** Same files and priority as Next.js; the shell always wins. */
function loadEnvironment() {
  const mode = process.env.NODE_ENV || 'development';
  const files = [`.env.${mode}.local`, '.env.local', `.env.${mode}`, '.env'].filter((file) =>
    existsSync(file),
  );
  for (const file of files) {
    for (const [name, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
      process.env[name] ??= value;
    }
  }
  return files;
}

/** Runs src/env.ts itself, so the format of each value has a single definition. */
async function findInvalidValues(alreadyReported) {
  delete process.env.SKIP_ENV_VALIDATION;
  try {
    await import('../src/env.ts');
    return [];
  } catch (error) {
    const lines = String(error.message).match(/^ {2}[A-Z][A-Z0-9_]+: .*$/gmu);
    if (!lines) throw error;
    return lines.filter((line) => !alreadyReported.has(line.trim().split(':', 1)[0]));
  }
}

const files = loadEnvironment();
const services = inspectServices(process.env);
const problems = services.flatMap((service) => service.problems);
const invalid = await findInvalidValues(new Set(problems.map(({ variable }) => variable)));

const output = [
  files.length > 0 ?
    `Servicios según ${files.join(', ')}`
  : 'No hay .env.local: copia .env.example con ese nombre y llena lo básico',
  '',
];
for (const { name, state, note, problems: missing } of services) {
  output.push(`  ${STATE_LABELS[state].padEnd(LABEL_WIDTH)}${name}`);
  if (note) output.push(`${NOTE_INDENT}${note}`);
  for (const problem of missing)
    output.push(describeProblem(problem).replaceAll(/^/gmu, NOTE_INDENT));
}
if (invalid.length > 0) output.push('', 'Variables con un valor no válido:', ...invalid);

const isReady = problems.length === 0 && invalid.length === 0;
output.push(
  '',
  isReady ?
    'La configuración está completa. Lo apagado es voluntario.'
  : 'Corrige lo anterior: complétalo o borra las variables del servicio que no uses.',
);
process.stdout.write(`${output.join('\n')}\n`);
process.exitCode = isReady ? 0 : 1;
