import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const result = spawnSync(
  'supabase',
  ['gen', 'types', '--lang', 'typescript', '--schema', 'public,billing,audit'],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
);
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

const generated = result.stdout
  .replace(/\r\n/g, '\n')
  .replace(/[ \t]+$/gm, '')
  .trim();
if (!generated.startsWith('export type Json') || !generated.includes('export type Database')) {
  throw new Error('Supabase CLI did not return TypeScript database types');
}
writeFileSync(new URL('../src/types/database.ts', import.meta.url), `${generated}\n`);
