import type { APIRequestContext } from '@playwright/test';

import { isCloudBrowserTarget } from '../cloud-protection';
import { requireUserUuid, withAuthCleanup } from '../local-auth-cleanup';
import { expect, test } from './fixtures/auth';
import {
  createConfirmedUser,
  createTeamViaUi,
  deleteUserByEmail,
  deleteUserById,
  execSqlAsPostgres,
  fetchInvitationLinkTo,
  fetchLatestMessageTo,
  MAILPIT_BASE,
  querySqlAsPostgres,
  uniqueEmail,
} from './helpers';

test.skip(({ baseURL }) => isCloudBrowserTarget(baseURL), 'Requires owned local Auth fixtures');

const PASSWORD = 'Owned.Email-4521!';
const EMAILS = {
  es: {
    signup: 'Confirma tu cuenta',
    recovery: 'Restablece tu contraseña',
    change: 'Confirma el cambio de correo de tu cuenta',
    invitation: 'Te han invitado a unirte a',
  },
  en: {
    signup: 'Confirm your account',
    recovery: 'Reset your password',
    change: 'Confirm the email change for your account',
    invitation: 'You have been invited to join',
  },
  pt: {
    signup: 'Confirme sua conta',
    recovery: 'Redefina sua senha',
    change: 'Confirme a alteração de e-mail da sua conta',
    invitation: 'Você recebeu um convite para entrar no',
  },
  fr: {
    signup: 'Confirmez votre compte',
    recovery: 'Réinitialisez votre mot de passe',
    change: 'Confirmez le changement d’e-mail de votre compte',
    invitation: 'Vous êtes invité à rejoindre',
  },
} as const;

/** Waits for one exact subject, since the same inbox receives several emails. */
async function expectEmail(
  request: APIRequestContext,
  recipient: string,
  subject: string,
  locale: string,
) {
  await expect(async () => {
    const found = await request.get(`${MAILPIT_BASE}/api/v1/search?query=to:${recipient}`);
    const { messages }: { messages: { ID: string; Subject: string }[] } = await found.json();
    const message = messages.find((item) => item.Subject.startsWith(subject));
    expect(messages.map((item) => item.Subject)).toContainEqual(expect.stringContaining(subject));
    const detail = await request.get(`${MAILPIT_BASE}/api/v1/message/${message?.ID}`);
    const { HTML }: { HTML: string } = await detail.json();
    expect(HTML).toContain(`lang="${locale}"`);
  }).toPass({ timeout: 15_000 });
}

function deleteAccounts(id: string) {
  execSqlAsPostgres(`DELETE FROM public.accounts WHERE id = '${id}' OR created_by = '${id}'`);
}

for (const locale of ['es', 'en', 'pt', 'fr'] as const) {
  const expected = EMAILS[locale];

  test(`sends sign-up, recovery and email change messages in ${locale}`, async ({
    page,
    request,
  }, testInfo) => {
    test.setTimeout(90_000);
    const key = process.env.SUPABASE_SECRET_KEY ?? '';
    const email = uniqueEmail(`e2e-mail-${locale}`);
    const newEmail = uniqueEmail(`e2e-mail-new-${locale}`);
    let id = '';

    await withAuthCleanup(
      async () => {
        await page.goto(`/${locale}/signup`);
        await page.locator('input[name="first_name"]').fill('Ada');
        await page.locator('input[name="last_name"]').fill('Lovelace');
        await page.locator('input[name="email"]').fill(email);
        await page.locator('input[name="password"]').fill(PASSWORD);
        await page.locator('form button[type="submit"]').click();
        await page.waitForURL(new RegExp(`/${locale}/signup/confirmation`), { timeout: 20_000 });
        id = requireUserUuid(
          querySqlAsPostgres(`SELECT id FROM auth.users WHERE email = '${email}'`).trim(),
        );
        await expectEmail(request, email, expected.signup, locale);

        const { confirmUrl } = await fetchLatestMessageTo(request, email, 15_000, 'link');
        await page.goto(confirmUrl ?? '');
        await page.locator(`a[href^="/${locale}/auth/confirm?"]`).click();
        await page.waitForURL(new RegExp(`/${locale}/dashboard`), { timeout: 20_000 });
        execSqlAsPostgres(
          `UPDATE public.profiles SET onboarding_completed = true WHERE id = '${id}'`,
        );

        await page.goto(`/${locale}/dashboard/account?tab=security`);
        const input = page.locator('#new_email');
        const submit = page.locator('form').filter({ has: input }).getByRole('button');
        await expect(async () => {
          await input.fill('');
          await input.fill(newEmail);
          await expect(submit).toBeEnabled({ timeout: 1_000 });
        }).toPass({ timeout: 15_000 });
        await submit.click();
        await expectEmail(request, email, expected.change, locale);
        await expectEmail(request, newEmail, expected.change, locale);

        await page.request.post(`/${locale}/auth/logout`);
        // The account keeps its language even when another page asks for the email.
        await page.goto('/es/forgot-password');
        await page.locator('input[name="email"]').fill(email);
        await page.getByRole('button', { name: /enviar enlace/i }).click();
        await expectEmail(request, email, expected.recovery, locale);
      },
      () => {
        if (id) deleteAccounts(id);
      },
      () => deleteUserByEmail(request, email, key),
      (error) => testInfo.annotations.push({ type: 'fixture cleanup', description: error.message }),
    );
  });
}

// The free plan seats one guest per team, so each case owns its team.
for (const guest of ['es', 'en', 'pt', 'fr', 'no account'] as const) {
  test(`invites a person in the language of their account: ${guest}`, async ({
    authenticatedPage: page,
    request,
  }, testInfo) => {
    const key = process.env.SUPABASE_SECRET_KEY ?? '';
    const email = uniqueEmail('e2e-mail-guest');
    // Someone without an account reads the language of the person who invites.
    const locale = guest === 'no account' ? 'es' : guest;
    const id =
      guest === 'no account' ? null : (
        requireUserUuid(await createConfirmedUser(request, email, PASSWORD, key))
      );

    await withAuthCleanup(
      async () => {
        if (id)
          execSqlAsPostgres(`UPDATE public.profiles SET locale = '${locale}' WHERE id = '${id}'`);

        await createTeamViaUi(page, `Equipo Idiomas ${Date.now()}`);
        await page.goto('/es/dashboard/members');
        const dialog = page.getByRole('dialog');
        await expect(async () => {
          if (!(await dialog.isVisible()))
            await page.getByRole('button', { name: /invitar miembro/i }).click();
          await expect(dialog).toBeVisible({ timeout: 1_500 });
        }).toPass({ timeout: 15_000 });
        await page.locator('textarea[name="emails"]').fill(email);
        await page.getByRole('button', { name: /enviar invitación/i }).click();

        await expectEmail(request, email, EMAILS[locale].invitation, locale);
        const link = new URL(await fetchInvitationLinkTo(request, email));
        expect(link.pathname).toBe(`/${locale}/${id ? 'login' : 'signup'}`);
      },
      () => {
        if (id) deleteAccounts(id);
      },
      async () => {
        if (id) await deleteUserById(request, id, key);
      },
      (error) => testInfo.annotations.push({ type: 'fixture cleanup', description: error.message }),
    );
  });
}
