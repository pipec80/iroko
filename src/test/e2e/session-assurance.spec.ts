import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test } from '@playwright/test';

import { isCloudBrowserTarget } from '../cloud-protection';
import { requireUserUuid, withAuthCleanup } from '../local-auth-cleanup';
import { generateTotp } from '../totp';
import { createConfirmedUser, execSqlAsPostgres, SUPABASE_URL, uniqueEmail } from './helpers';

const PASSWORD = 'Assurance.Local-1234!';
const FORBIDDEN = 403;
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

async function signIn(email: string): Promise<SupabaseClient> {
  const client = createClient(
    SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '',
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  expect((await client.auth.signInWithPassword({ email, password: PASSWORD })).error).toBeNull();
  return client;
}

/** Uploads one owned avatar and returns the refusal, if any. */
async function uploadAvatar(client: SupabaseClient, userId: string, name: string) {
  const { error } = await client.storage
    .from('avatars')
    .upload(`${userId}/${name}.png`, png, { contentType: 'image/png' });
  return error;
}

/** Joins the person's private notification channel and reports the first answer. */
async function joinPrivateChannel(client: SupabaseClient, userId: string): Promise<string> {
  await client.realtime.setAuth();
  const channel = client.channel(`user:${userId}:notifications`, { config: { private: true } });
  try {
    return await new Promise<string>((resolve) => {
      channel.subscribe((status) => resolve(status));
    });
  } finally {
    await client.removeChannel(channel);
  }
}

async function expectFullAccess(client: SupabaseClient, userId: string, name: string) {
  const profile = await client.from('profiles').select('id').eq('id', userId);
  expect(profile.error).toBeNull();
  expect(profile.data).toHaveLength(1);
  expect(await uploadAvatar(client, userId, name)).toBeNull();
  expect((await client.storage.from('avatars').remove([`${userId}/${name}.png`])).error).toBeNull();
  expect(await joinPrivateChannel(client, userId)).toBe('SUBSCRIBED');
}

test('a verified second factor is required by the API, not only by the dashboard', async ({
  request,
  baseURL,
}) => {
  test.skip(
    isCloudBrowserTarget(baseURL),
    'Owned local Auth fixture; Cloud acceptance is separate',
  );
  const key = process.env.SUPABASE_SECRET_KEY ?? '';
  expect(key.length > 0).toBe(true);
  const email = uniqueEmail('session-assurance');
  const id = requireUserUuid(await createConfirmedUser(request, email, PASSWORD, key));

  await withAuthCleanup(
    async () => {
      const verifiedSession = await signIn(email);
      const earlierSession = await signIn(email);
      await expectFullAccess(verifiedSession, id, 'before-enrollment');

      const enrolled = await verifiedSession.auth.mfa.enroll({ factorType: 'totp' });
      if (!enrolled.data) throw new Error('Owned fixture TOTP enrollment failed');
      // An unfinished enrollment must not lock the person out.
      await expectFullAccess(earlierSession, id, 'unfinished-enrollment');
      const verified = await verifiedSession.auth.mfa.challengeAndVerify({
        factorId: enrolled.data.id,
        code: generateTotp(enrolled.data.totp.secret),
      });
      expect(verified.error).toBeNull();

      // The earlier token predates the factor; the later one skipped the code.
      const passwordOnlySession = await signIn(email);
      for (const [name, client] of [
        ['earlier', earlierSession],
        ['password-only', passwordOnlySession],
      ] as const) {
        const refusals = {
          readProfile: await client.from('profiles').select('id').eq('id', id),
          updateProfile: await client.from('profiles').update({ given_name: 'X' }).eq('id', id),
          exportData: await client.rpc('export_my_data'),
          listSessions: await client.rpc('list_my_sessions'),
          deleteAccount: await client.rpc('delete_my_account'),
        };
        for (const [operation, { status, error }] of Object.entries(refusals)) {
          expect.soft({ operation, status, message: error?.message }, name).toEqual({
            operation,
            status: FORBIDDEN,
            message: 'mfa_required',
          });
        }
        expect.soft(await uploadAvatar(client, id, name), name).not.toBeNull();
        expect.soft(await joinPrivateChannel(client, id), name).toBe('CHANNEL_ERROR');
        expect.soft((await client.rpc('get_active_plans')).error, name).toBeNull();
      }

      await expectFullAccess(verifiedSession, id, 'after-code');
    },
    () =>
      execSqlAsPostgres(
        `DELETE FROM public.accounts WHERE (id='${id}' AND type='personal') OR (created_by='${id}' AND type='team')`,
      ),
    async () => {
      const deleted = await request.delete(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      });
      if (!deleted.ok())
        throw new Error(`Owned assurance fixture cleanup failed (${deleted.status()})`);
    },
    () => {
      throw new Error('Owned assurance fixture cleanup failed after test failure');
    },
  );
});
