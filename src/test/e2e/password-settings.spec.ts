import { execFileSync } from 'node:child_process';
import { localE2eBudget } from '../local-e2e-target';
import { test, expect } from './fixtures/auth';
import { SUPABASE_URL, querySqlAsPostgres } from './helpers';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test('current password rejects a wrong value and accepts the correct value in local Auth', async ({
  authenticatedPage: page,
  playwright,
}) => {
  test.setTimeout(localE2eBudget(120_000));
  expect(process.env.LOCAL_VALIDATION).toBe('true');
  // Identity check precedes even the non-secret policy inspection.
  querySqlAsPostgres('SELECT 1');
  const authFormat =
    '{{.State.Running}}|{{index .Config.Labels "com.supabase.cli.project"}}|{{.Config.Image}}|{{range .Config.Env}}{{$name := index (split . "=") 0}}{{if or (eq $name "GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION") (eq $name "GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD")}}{{.}};{{end}}{{end}}';
  const [running, project, image, policy] = execFileSync(
    'docker',
    ['inspect', '--format', authFormat, 'supabase_auth_saas-boilerplate'],
    { encoding: 'utf8' },
  )
    .trim()
    .split('|');
  expect(running).toBe('true');
  expect(project).toBe('saas-boilerplate');
  expect(policy?.split(';').filter(Boolean).sort()).toEqual([
    'GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD=true',
    'GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION=true',
  ]);
  console.log(`Local Auth ${image}: require_current_password=true, require_reauthentication=true`);
  await page.goto('/es/dashboard/account?tab=security');
  const email = (
    await page
      .locator('form')
      .filter({ has: page.locator('input[name="email"]') })
      .locator('..')
      .locator('strong')
      .innerText()
  ).trim();
  expect(email).toMatch(/^e2e\+settings\+\d+@saasboilerplate\.local$/);
  const oldPassword = 'TestPass123!';
  const newPassword = 'ChangedPass017!';
  const independent = await playwright.request.newContext();
  try {
    const login = async (password: string) => {
      const response = await independent.post(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '' },
        data: { email, password },
      });
      return response.ok();
    };
    await page.goto('/es/dashboard/account?tab=security');
    const form = page
      .locator('form')
      .filter({ has: page.locator('input[name="current_password"]') });
    const waitUntilInteractive = async () => {
      // React clears a controlled field that was filled before hydration.
      const current = form.locator('input[name="current_password"]');
      await expect(async () => {
        await form
          .getByRole('button', { name: /mostrar contraseña/i })
          .first()
          .click();
        await expect(current).toHaveAttribute('type', 'text', { timeout: 500 });
      }).toPass();
    };
    await waitUntilInteractive();
    await form.locator('input[name="current_password"]').fill('Incorrect017!');
    await form.locator('input[name="password"]').fill(newPassword);
    await form.locator('input[name="confirm_password"]').fill(newPassword);
    await form.locator('button[type="submit"]').click();
    await expect(form.locator('[role="alert"]')).toHaveText('La contraseña actual no es correcta.');
    expect(await login(newPassword)).toBe(false);
    expect(await login(oldPassword)).toBe(true);
    // The recovery form has no current-password field, so an ordinary session cannot use it.
    await page.goto('/es/reset-password');
    await page.locator('input[name="password"]').fill(newPassword);
    await page.locator('input[name="confirm_password"]').fill(newPassword);
    await page.getByRole('button', { name: /actualizar contraseña/i }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: /enlace de recuperación/i }),
    ).toBeVisible();
    expect(await login(newPassword)).toBe(false);
    await page.goto('/es/dashboard/account?tab=security');
    await waitUntilInteractive();
    await form.locator('input[name="current_password"]').fill(oldPassword);
    await form.locator('input[name="password"]').fill(newPassword);
    await form.locator('input[name="confirm_password"]').fill(newPassword);
    await form.locator('button[type="submit"]').click();
    // Locator clicks wait for dispatch, not completion of the Server Action.
    await expect(form.locator('[role="alert"]')).toHaveCount(0);
    expect(await login(newPassword)).toBe(true);
    expect(await login(oldPassword)).toBe(false);
    await expect(page.getByText('Contraseña actualizada.')).toBeVisible();
  } finally {
    await independent.dispose();
  }
});
