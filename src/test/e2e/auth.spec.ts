import { expect, test } from '@playwright/test';

import { runAxeCheck } from './axe';
import { deleteUserByEmail, execSqlAsPostgres, fetchLatestMessageTo, uniqueEmail } from './helpers';

/**
 * End-to-end auth flow against a running local Supabase stack.
 *
 * Pre-reqs:
 * - `supabase start` running on :54321 with `enable_confirmations = true`
 * - Mailpit on :54324
 * - Next dev server on :3000 (webServer in playwright.config.ts starts it)
 */

test.describe('Auth flow', () => {
  test('login sends Auth messages without serializing the Billing catalog', async ({ page }) => {
    for (const locale of ['es', 'en', 'pt', 'fr']) {
      const response = await page.goto(`/${locale}/login`);
      expect(response?.status()).toBe(200);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.locator('input[name="email"][type="email"]')).toBeVisible();
      const html = await response?.text();
      expect(html).toContain(String.raw`\"Auth\":{`);
      expect(html).not.toContain(String.raw`\"Billing\":{`);
    }

    await page.locator('a[href="/fr"]:visible').first().click();
    await expect(page).toHaveURL(/\/fr$/);
    await page.locator('a[href="/fr/login"]:visible').first().click();
    await expect(page).toHaveURL(/\/fr\/login$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(page.locator('input[name="email"][type="email"]')).toBeVisible();
  });

  test('redirects unauthenticated users to /es/login @smoke', async ({ page }) => {
    const response = await page.goto('/es/dashboard', { waitUntil: 'commit' });
    await page.waitForURL(/\/es\/login/);
    expect(response?.status()).toBeLessThan(400);
    expect(page.url()).toContain('/es/login');
    expect(page.url()).toContain('next=%2Fes%2Fdashboard');
  });

  test('login page renders both forms and switcher @smoke', async ({ page }, testInfo) => {
    await page.goto('/es/login');
    await expect(page.getByRole('heading', { name: /vuelve a tu tronco/i })).toBeVisible();
    await expect(page.locator('input[name="email"][type="email"]')).toBeVisible();
    if (process.env.AUTH_EMAIL_OTP_ENABLED === 'true') {
      await expect(page.locator('input[name="password"]')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Continuar', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Ingresar con contraseña', exact: true }).click();
    } else if (process.env.AUTH_MAGIC_LINK_ENABLED === 'true') {
      await expect(
        page.getByRole('button', { name: 'Enviar enlace de acceso', exact: true }),
      ).toBeVisible();
      await expect(page.locator('input[name="password"]')).toHaveCount(0);
      return;
    }
    await expect(page.locator('input[name="password"]')).toBeVisible();
    await expect(page.getByRole('button', { name: /iniciar sesión/i })).toBeVisible();

    // Salta en WebKit: mismo problema de renderizado documentado en
    // hydration.spec.ts — el panel de marca (cita + stats, texto
    // crema/dorado sobre fondo oscuro) no pinta su fondo en este entorno
    // WebKit/Windows headless, así que axe mide el texto claro contra el
    // blanco de la página en vez del fondo oscuro real, dando falsos
    // positivos de contraste. No es un bug de producto — confirmado con el
    // screenshot del fallo (misma página sin CSS aplicado que en hydration).
    if (testInfo.project.name !== 'webkit') {
      await runAxeCheck(page);
    }
  });

  test('login controls meet automated accessibility checks in dark mode', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/en/login', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await expect(page.locator('input[name="email"][type="email"]')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
    await runAxeCheck(page);

    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toBeFocused();
    await page.getByRole('main').locator('button[type="submit"]').first().hover();
    await runAxeCheck(page);
  });

  test('login with wrong password shows the generic credentials error', async ({ page }) => {
    test.skip(
      process.env.AUTH_MAGIC_LINK_ENABLED === 'true' &&
        process.env.AUTH_EMAIL_OTP_ENABLED !== 'true',
      'Password is disabled in the Magic Link profile',
    );
    await page.goto('/es/login');
    if (process.env.AUTH_EMAIL_OTP_ENABLED === 'true') {
      await page.getByRole('button', { name: 'Ingresar con contraseña', exact: true }).click();
    }
    // [type="email"]: el form de enlace mágico duplica name="email" en un hidden.
    await page.locator('input[name="email"][type="email"]').fill('nadie@saasboilerplate.local');
    await page.locator('input[name="password"]').fill('WrongPass123!');
    await page.getByRole('button', { name: /iniciar sesión/i }).click();

    // Error genérico — no distingue "usuario no existe" de "contraseña mala".
    await expect(page.getByText('Credenciales incorrectas.')).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/es\/login/);
  });

  test('signup shows inline field errors on weak password', async ({ page }) => {
    await page.goto('/es/signup');
    await page.locator('input[name="first_name"]').fill('Test');
    await page.locator('input[name="last_name"]').fill('User');
    await page.locator('input[name="email"]').fill(uniqueEmail());
    // Débil: corta, sin mayúscula ni dígito. El form usa noValidate, así que
    // la validación corre en el server action y vuelve como error inline.
    await page.locator('input[name="password"]').fill('weak');
    await page.locator('form button[type="submit"]').click();

    await expect(page.getByText('La contraseña debe tener al menos 10 caracteres.')).toBeVisible({
      timeout: 15_000,
    });
    await expect(page).toHaveURL(/\/es\/signup/);
  });

  test('signup confirms account via email link and reaches dashboard in link mode', async ({
    page,
    request,
  }) => {
    test.skip(process.env.AUTH_EMAIL_OTP_ENABLED === 'true', 'Code mode is covered by AUTH-01');
    test.setTimeout(90_000);
    const email = uniqueEmail();
    const password = 'TestPass123';
    const serviceKey = process.env.SUPABASE_SECRET_KEY ?? '';

    // 1. Signup via UI.
    await page.goto('/es/signup');
    await page.locator('input[name="first_name"]').fill('Ada');
    await page.locator('input[name="last_name"]').fill('Lovelace');
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('form button[type="submit"]').click();

    // 2. Lands on confirmation page (enable_confirmations = true in config.toml).
    await page.waitForURL(/\/es\/signup\/confirmation/, { timeout: 20_000 });

    // 3. Poll Mailpit for the confirmation email.
    const { subject, confirmUrl } = await fetchLatestMessageTo(request, email);
    expect(subject.toLowerCase()).toMatch(/confirm/);
    expect(confirmUrl).not.toBeNull();

    // 4. Follow the OTP link: /auth/click (click shield) → confirmation link
    //    → /auth/confirm (verifyOtp) → /es/dashboard (session established).
    await page.goto(confirmUrl as string);
    await expect(page.getByRole('link', { name: /confirmar cuenta/i })).toBeVisible();
    await page.getByRole('link', { name: /confirmar cuenta/i }).click();
    await page.waitForURL(/\/es\/dashboard$/, { timeout: 20_000 });
    await expect(page.getByRole('button', { name: /cambiar de organización/i })).toContainText(
      'Mi organización',
    );

    // Remove the organization provisioned for this synthetic signup before the identity.
    execSqlAsPostgres(
      `DELETE FROM public.accounts WHERE type = 'team' AND created_by = (SELECT id FROM auth.users WHERE email = '${email}')`,
    );
    await deleteUserByEmail(request, email, serviceKey);
  });

  test('logout endpoint redirects to login @smoke', async ({ request }) => {
    const res = await request.post('/es/auth/logout', {
      maxRedirects: 0,
      failOnStatusCode: false,
    });
    expect([301, 302, 303, 307]).toContain(res.status());
    expect(res.headers()['location']).toMatch(/\/es\/login/);
  });

  test('callback rejects requests without code @smoke', async ({ request }) => {
    const res = await request.get('/es/auth/callback', {
      maxRedirects: 0,
      failOnStatusCode: false,
    });
    expect([301, 302, 303, 307]).toContain(res.status());
    expect(res.headers()['location']).toMatch(/error=missing_code/);
  });

  test('confirm rejects requests without token_hash @smoke', async ({ request }) => {
    const res = await request.get('/es/auth/confirm', {
      maxRedirects: 0,
      failOnStatusCode: false,
    });
    expect([301, 302, 303, 307]).toContain(res.status());
    expect(res.headers()['location']).toMatch(/error=confirmation_failed/);
  });
});
