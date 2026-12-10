import { expect, test } from '@playwright/test';

import { isCloudBrowserTarget } from '../cloud-protection';
import { requireUserUuid, withAuthCleanup } from '../local-auth-cleanup';
import {
  execSqlAsPostgres,
  fetchLatestMessageTo,
  MAILPIT_BASE,
  querySqlAsPostgres,
  SUPABASE_URL,
  uniqueEmail,
} from './helpers';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('shows the configured non-OTP method and omits email-code entry when disabled', async ({
  baseURL,
  page,
}) => {
  test.skip(
    isCloudBrowserTarget(baseURL) || process.env.AUTH_EMAIL_OTP_ENABLED === 'true',
    'Verifies the default local configuration',
  );
  await page.goto('/es/login');
  if (process.env.AUTH_MAGIC_LINK_ENABLED === 'true') {
    await expect(page.getByRole('button', { name: 'Enviar enlace de acceso' })).toBeVisible();
    await expect(page.getByLabel('Contraseña', { exact: true })).toHaveCount(0);
  } else {
    await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Enviar enlace de acceso' })).toHaveCount(0);
  }
  await expect(page.getByRole('button', { name: 'Continuar', exact: true })).toHaveCount(0);
  await page.goto('/es/signup/confirmation?email=fixture%40example.test');
  await expect(page.getByRole('textbox', { name: 'Código de 8 dígitos' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /reenviar/i })).toBeVisible();
});

test('confirms signup once by code, keeps the password and issues an SSR session', async ({
  baseURL,
  page,
  request,
}, testInfo) => {
  test.skip(
    isCloudBrowserTarget(baseURL) || process.env.AUTH_EMAIL_OTP_ENABLED !== 'true',
    'Requires the opted-in local Auth templates and an owned fixture',
  );
  test.setTimeout(100_000);
  const email = uniqueEmail('e2e-auth01');
  if (!/^e2e-auth01[\w+.-]+@saasboilerplate\.local$/.test(email))
    throw new Error('Unexpected fixture address');
  const password = 'Owned.Auth01-4621!';
  const key = process.env.SUPABASE_SECRET_KEY ?? '';
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '';
  let id: string | undefined;
  const findFixture = () => {
    const value = querySqlAsPostgres(`SELECT id FROM auth.users WHERE email = '${email}'`);
    return value ? requireUserUuid(value) : undefined;
  };

  await withAuthCleanup(
    async () => {
      await page.goto('/es/signup');
      await page.locator('input[name="first_name"]').fill('Auth01');
      await page.locator('input[name="last_name"]').fill('Fixture');
      await page.locator('input[name="email"]').fill(email);
      await page.locator('input[name="password"]').fill(password);
      await page.locator('form button[type="submit"]').click();
      await expect(page).toHaveURL(/\/es\/signup\/confirmation/, { timeout: 30_000 });
      id = findFixture();
      if (!id) throw new Error('Signup fixture missing');

      const { confirmUrl, otp } = await fetchLatestMessageTo(request, email);
      expect(confirmUrl, 'the enabled signup email contains no verification link').toBeNull();
      if (!otp) throw new Error('Mailpit did not deliver an eight-digit signup code');
      await expect(page.getByText(/ingresa el código de ocho dígitos/i)).toBeVisible();
      const legacy = await request.get('/es/auth/confirm?type=signup&token_hash=fixture', {
        maxRedirects: 0,
      });
      expect(legacy.status()).toBe(307);
      expect(new URL(legacy.headers().location ?? '', page.url()).searchParams.get('error')).toBe(
        'signup_code_required',
      );
      const input = page.getByRole('textbox', { name: 'Código de 8 dígitos' });
      await expect(input).toHaveAttribute('autocomplete', 'one-time-code');
      await expect(input).toHaveAttribute('inputmode', 'numeric');
      await input.fill(otp === '00000000' ? '11111111' : '00000000');
      await page.getByRole('button', { name: 'Verificar código' }).click();
      await expect(
        page.getByRole('alert').filter({ hasText: 'El código es incorrecto' }),
      ).toBeVisible();
      await input.fill(otp).catch(() => {
        throw new Error('Could not fill the signup email code');
      });
      await page.getByRole('button', { name: 'Verificar código' }).click();
      await expect(page).toHaveURL(/\/es\/dashboard(?:\/)?$/, { timeout: 30_000 });
      await page.reload();
      await expect(page.getByRole('button', { name: /cambiar de organización/i })).toBeVisible();

      const passwordResponse = await request.post(
        `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
        {
          headers: { apikey: publishableKey },
          data: { email, password },
        },
      );
      expect(passwordResponse.status()).toBe(200);
      await expect
        .poll(
          async () => {
            const response = await request.get(`${MAILPIT_BASE}/api/v1/search`, {
              params: { query: `to:${email}` },
            });
            const result: { messages?: Array<{ Subject: string }> } = await response.json();
            return result.messages?.filter((message) => message.Subject.includes('Bienvenido'))
              .length;
          },
          { timeout: 15_000 },
        )
        .toBe(1);
    },
    () => {
      id ??= findFixture();
      if (id)
        execSqlAsPostgres(`DELETE FROM public.accounts WHERE id = '${id}' OR created_by = '${id}'`);
    },
    async () => {
      if (!id) return;
      const response = await request.delete(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      });
      if (!response.ok())
        throw new Error(`Owned Auth fixture cleanup failed (HTTP ${response.status()})`);
    },
    (error) => testInfo.annotations.push({ type: 'fixture cleanup', description: error.message }),
  );
});
