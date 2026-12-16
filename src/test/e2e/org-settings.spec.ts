import { expect, test } from './fixtures/auth';
import { createTeamViaUi } from './helpers';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

test('QA-08 saves organization fields and updates the selector', async ({
  authenticatedPage: page,
}) => {
  const stamp = Date.now();
  await createTeamViaUi(page, `QA08 initial ${stamp}`);
  await page.goto('/es/dashboard/org/settings');
  // The fixed cookie banner covers the lower fields and would intercept clicks.
  await page.getByTestId('cookie-consent-reject').click();
  await expect(page.getByTestId('cookie-consent-banner')).toBeHidden();

  const identifier = page.locator('#org-identifier');
  await expect(identifier).toHaveAttribute('readonly', '');
  await expect(identifier).toHaveValue(UUID_PATTERN);

  const name = `QA08 updated ${stamp}`;
  const nameInput = page.locator('#org-name');
  const websiteInput = page.locator('#org-website');
  const country = page.getByRole('combobox', { name: 'País' });
  const form = page.locator('form').filter({ has: nameInput });

  await nameInput.fill(name);
  await websiteInput.fill('example.com');
  await country.click();
  await page.getByPlaceholder('Buscar país…').fill('chile');
  await page.getByRole('option', { name: /Chile/ }).click();
  await form.getByRole('button', { name: 'Guardar cambios' }).click();

  await expect(page.getByText('Información actualizada.')).toBeVisible();
  await expect(page.getByRole('button', { name: /cambiar de organización/i })).toContainText(name);

  await page.reload();
  await expect(nameInput).toHaveValue(name);
  await expect(websiteInput).toHaveValue('example.com');
  await expect(country).toContainText('Chile');
  await expect(page.getByRole('button', { name: /cambiar de organización/i })).toContainText(name);
});
