import { expect, test } from '@playwright/test';

// Lote 4 (O2-T): a locale-wide loading.tsx wrapped the [...rest] catch-all,
// so notFound() ran after streaming began: unknown localized paths and flag-off
// routes answered 200 (soft 404) with conflicting robots metas. Must be 404.
test.describe('localized not-found', () => {
  test('answers 404 with the translated page for an unknown localized path', async ({ page }) => {
    const response = await page.goto('/es/esta-ruta-no-existe');

    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Página no encontrada');
  });

  test('answers 404 for a deferred feature route with its flag off (SAML)', async ({ page }) => {
    test.skip(process.env.NEXT_PUBLIC_AUTH_SAML_ENABLED === 'true', 'SAML enabled in this run');
    const response = await page.goto('/es/sso');

    expect(response?.status()).toBe(404);
  });
});
