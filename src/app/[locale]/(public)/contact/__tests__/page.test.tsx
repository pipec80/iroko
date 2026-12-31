import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const emailEnabled = vi.hoisted(() => vi.fn());
vi.mock('@/lib/email', () => ({ emailEnabled }));
vi.mock('@/lib/public-metadata', () => ({ publicPageMetadata: () => vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
  setRequestLocale: vi.fn(),
}));
vi.mock('../contact-form', () => ({ ContactForm: () => <form aria-label="contact" /> }));

import ContactPage from '../page';

async function renderPage() {
  render(await ContactPage({ params: Promise.resolve({ locale: 'es' }) }));
}

it('offers the form when the app can deliver it', async () => {
  emailEnabled.mockReturnValue(true);
  await renderPage();
  expect(screen.queryByRole('form')).not.toBeNull();
});

it('keeps the contact details without the form when nobody would receive it', async () => {
  emailEnabled.mockReturnValue(false);
  await renderPage();
  expect(screen.queryByRole('form')).toBeNull();
  expect(screen.getByRole('link').getAttribute('href')).toMatch(/^mailto:/);
});
