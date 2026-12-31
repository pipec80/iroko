import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, type APIRequestContext } from '@playwright/test';

import { requireUserUuid, withAuthCleanup } from '../local-auth-cleanup';
import { createConfirmedUser, execSqlAsPostgres, SUPABASE_URL, uniqueEmail } from './helpers';

export const PERSON_PASSWORD = 'Assurance.Local-1234!';
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

/** Runs with one owned person and always removes that person and their accounts. */
export async function withPerson(
  request: APIRequestContext,
  run: (person: { id: string; email: string }) => Promise<void>,
): Promise<void> {
  const key = process.env.SUPABASE_SECRET_KEY ?? '';
  expect(key.length > 0).toBe(true);
  const email = uniqueEmail('owned-person');
  const id = requireUserUuid(await createConfirmedUser(request, email, PERSON_PASSWORD, key));
  await withAuthCleanup(
    () => run({ id, email }),
    () =>
      execSqlAsPostgres(
        `DELETE FROM public.accounts WHERE (id='${id}' AND type='personal') OR (created_by='${id}' AND type='team')`,
      ),
    async () => {
      const deleted = await request.delete(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      });
      if (!deleted.ok())
        throw new Error(`Owned person fixture cleanup failed (${deleted.status()})`);
    },
    () => {
      throw new Error('Owned person fixture cleanup failed after test failure');
    },
  );
}

/** Opens an API session for this person, independent of any browser. */
export async function signIn(email: string): Promise<SupabaseClient> {
  const client = createClient(
    SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '',
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  expect(
    (await client.auth.signInWithPassword({ email, password: PERSON_PASSWORD })).error,
  ).toBeNull();
  return client;
}
