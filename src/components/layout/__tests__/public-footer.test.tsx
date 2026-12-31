import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { appConfig } from '@/config/app.config';

vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/i18n/routing', () => ({
  Link: ({ children, ...props }: React.ComponentProps<'a'>) => <a {...props}>{children}</a>,
}));
vi.mock('@/components/layout/cookie-preferences-link', () => ({
  CookiePreferencesLink: () => null,
}));

import { PublicFooter } from '../public-footer';

afterEach(() => {
  appConfig.features.billing = true;
});

it.each([true, false])('links to pricing only when payments are on (%s)', async (billing) => {
  appConfig.features.billing = billing;
  render(await PublicFooter());
  expect(screen.queryAllByRole('link', { name: 'link_pricing' })).toHaveLength(billing ? 1 : 0);
});
