import { expect, test, type APIRequestContext } from '@playwright/test';

import { isCloudBrowserTarget } from '../cloud-protection';
import { requireUserUuid, withAuthCleanup } from '../local-auth-cleanup';
import {
  createConfirmedUser,
  execSqlAsPostgres,
  fetchLatestMessageTo,
  loginViaUi,
  SUPABASE_URL,
  uniqueEmail,
} from './helpers';

test.skip(({ baseURL }) => isCloudBrowserTarget(baseURL), 'Requires owned local Auth fixtures');

async function deleteFixtureUser(request: APIRequestContext, id: string, serviceKey: string) {
  const response = await request.delete(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!response.ok() && response.status() !== 404) {
    throw new Error(`Owned Auth fixture cleanup failed (${response.status()})`);
  }
}

function deleteFixtureAccounts(id: string) {
  execSqlAsPostgres(`DELETE FROM public.accounts WHERE id = '${id}' OR created_by = '${id}'`);
}

test('returns to login on navigation when its Auth user was removed without Realtime', async ({
  page,
  request,
}, testInfo) => {
  const email = uniqueEmail('e2e-stale-session');
  const password = 'Owned.Session-4521!';
  const key = process.env.SUPABASE_SECRET_KEY ?? '';
  const id = requireUserUuid(await createConfirmedUser(request, email, password, key));
  const destination = '/es/dashboard/account';
  await withAuthCleanup(
    async () => {
      await page.routeWebSocket('**/realtime/v1/websocket**', (socket) => socket.close());
      await loginViaUi(page, email, password);
      await page.goto(destination);
      await expect(page).toHaveURL(new RegExp(`${destination}$`));
      deleteFixtureAccounts(id);
      await deleteFixtureUser(request, id, key);
      await page.goto(destination);
      await expect(page).toHaveURL(/\/es\/login/);
      expect(new URL(page.url()).searchParams.get('next')).toBe(destination);
    },
    () => deleteFixtureAccounts(id),
    () => deleteFixtureUser(request, id, key),
    (error) => testInfo.annotations.push({ type: 'fixture cleanup', description: error.message }),
  );
});

for (const mode of ['single', 'all others'] as const) {
  test(`closes a live dashboard when another session revokes it (${mode})`, async ({
    browser,
    page,
    request,
  }, testInfo) => {
    const email = uniqueEmail('e2e-live-session');
    const password = 'Owned.Session-4521!';
    const key = process.env.SUPABASE_SECRET_KEY ?? '';
    const id = requireUserUuid(await createConfirmedUser(request, email, password, key));
    const other = await browser.newContext();

    await withAuthCleanup(
      async () => {
        let notificationSnapshots = 0;
        let realtimeConnections = 0;
        page.on('websocket', (socket) => {
          if (new URL(socket.url()).pathname !== '/realtime/v1/websocket') return;
          realtimeConnections++;
          socket.on('close', () => realtimeConnections--);
        });
        // The initial snapshot and the snapshot after SUBSCRIBED prove the private channel joined.
        page.on('response', (response) => {
          if (response.ok() && new URL(response.url()).pathname === '/rest/v1/notifications') {
            notificationSnapshots++;
          }
        });
        await loginViaUi(page, email, password);
        await expect.poll(() => notificationSnapshots).toBeGreaterThanOrEqual(2);
        await expect.poll(() => realtimeConnections).toBeGreaterThan(0);

        const owner = await other.newPage();
        await loginViaUi(owner, email, password);
        await owner.goto('/es/dashboard/account?tab=sessions');
        const sessions = owner.getByTestId('session-item');
        await expect(sessions).toHaveCount(2);
        const revokeButton =
          mode === 'single' ?
            sessions
              .filter({ hasNotText: 'Esta sesión' })
              .getByRole('button', { name: 'Cerrar sesión', exact: true })
          : owner.getByRole('button', { name: 'Cerrar todas las otras sesiones' });
        await revokeButton.click();
        await expect(sessions).toHaveCount(1);
        await expect(sessions.first()).toContainText('Esta sesión');
        await expect(page).toHaveURL(/\/es\/login/, { timeout: 10_000 });
        await expect(page.getByRole('button', { name: /^notificaciones$/i })).toHaveCount(0);
        await expect.poll(() => realtimeConnections).toBe(0);
      },
      async () => {
        await other.close();
        deleteFixtureAccounts(id);
      },
      () => deleteFixtureUser(request, id, key),
      (error) => testInfo.annotations.push({ type: 'fixture cleanup', description: error.message }),
    );
  });
}

test('keeps the requested locale through both email change confirmations', async ({
  page,
  request,
}, testInfo) => {
  const oldEmail = uniqueEmail('e2e-email-old');
  const newEmail = uniqueEmail('e2e-email-new');
  const password = 'Owned.Email-4521!';
  const key = process.env.SUPABASE_SECRET_KEY ?? '';
  const id = requireUserUuid(await createConfirmedUser(request, oldEmail, password, key));

  await withAuthCleanup(
    async () => {
      await loginViaUi(page, oldEmail, password);
      await page.goto('/pt/dashboard/account?tab=security');
      const input = page.locator('#new_email');
      const submit = page.locator('form').filter({ has: input }).getByRole('button');
      // The server-rendered control is visible before React can mark it dirty.
      await expect(async () => {
        await input.fill('');
        await input.fill(newEmail);
        await expect(submit).toBeEnabled({ timeout: 1_000 });
      }).toPass({ timeout: 15_000 });
      await submit.click();
      await expect(
        page.getByText('Enviamos e-mails de confirmação para ambos os endereços.'),
      ).toBeVisible();

      for (const [email, status] of [
        [oldEmail, 'pending'],
        [newEmail, 'complete'],
      ] as const) {
        const { confirmUrl } = await fetchLatestMessageTo(request, email, 15_000, 'link');
        if (!confirmUrl) throw new Error('No email-change confirmation URL in Mailpit');
        const confirmation = new URL(confirmUrl);
        expect(confirmation.origin).toBe(new URL(page.url()).origin);
        expect(confirmation.searchParams.get('redirect_to')).toBe(
          `${confirmation.origin}/pt/auth/confirm`,
        );
        await page.goto(confirmUrl);
        const confirmationLink = page.locator('a[href^="/pt/auth/confirm?"]');
        await page.getByRole('link').and(confirmationLink).click();
        await expect(page).toHaveURL(new RegExp(`/pt/dashboard/account.*emailChange=${status}`));
      }
      await expect(page.getByText('Seu endereço de e-mail foi atualizado.')).toBeVisible();
      await expect(page.getByText(newEmail, { exact: true }).first()).toBeVisible();
      await page.request.post('/es/auth/logout');
      await loginViaUi(page, newEmail, password);
    },
    () => deleteFixtureAccounts(id),
    () => deleteFixtureUser(request, id, key),
    (error) => testInfo.annotations.push({ type: 'fixture cleanup', description: error.message }),
  );
});
