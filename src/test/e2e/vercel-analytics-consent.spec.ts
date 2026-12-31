import { expect, test } from '@playwright/test';

import { localE2eBudget } from '../local-e2e-target';

// Consent and revocation with the SDKs are covered in vercel-analytics-sdk.test.tsx.
test('outside Vercel, accepting cookies requests no Vercel file', async ({ page, context }) => {
  test.setTimeout(localE2eBudget(120_000));
  await context.clearCookies();
  const requested: string[] = [];
  page.on('request', (request) => {
    if (/\/_vercel\/|va\.vercel-scripts\.com/.test(request.url())) requested.push(request.url());
  });

  await page.goto('/es');
  await page.getByTestId('cookie-consent-accept-all').click();
  await expect(page.getByTestId('cookie-consent-banner')).toBeHidden();
  await page.waitForTimeout(1500);
  expect(requested).toEqual([]);
});
