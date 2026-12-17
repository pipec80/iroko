import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import ResetPasswordPage from '@/app/[locale]/(auth)/reset-password/page';
import { SecurityTab } from '@/components/dashboard/account/security-tab';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'es',
}));
vi.mock('@/app/[locale]/dashboard/account/actions', () => ({
  deleteAccountAction: vi.fn(),
  exportMyDataAction: vi.fn(),
  requestPasswordResetFromSettingsAction: vi.fn(),
  updatePasswordFromSettingsAction: vi.fn(),
}));
vi.mock('@/app/[locale]/(auth)/actions', () => ({ updatePasswordAction: vi.fn() }));
vi.mock('@/components/dashboard/account/mfa-setup', () => ({ MfaSetup: () => null }));
vi.mock('@/components/dashboard/account/passkeys-card', () => ({ PasskeysCard: () => null }));
vi.mock('@/components/dashboard/account/phone-mfa-card', () => ({ PhoneMfaCard: () => null }));

function expectEveryPasswordFieldToggles(container: HTMLElement) {
  const fields = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="password"]'));
  expect(fields.length).toBeGreaterThan(0);
  const toggles = screen.getAllByRole('button', { name: 'show_password' });
  expect(toggles).toHaveLength(fields.length);

  for (const toggle of toggles) fireEvent.click(toggle);
  expect(container.querySelectorAll('input[type="password"]')).toHaveLength(0);
  for (const field of fields) expect(field.type).toBe('text');
}

describe('password visibility toggle', () => {
  it('lets every password field in Account → Security be shown and hidden', () => {
    const { container } = render(<SecurityTab />);
    expectEveryPasswordFieldToggles(container);
  });

  it('lets both fields of the reset password page be shown and hidden', () => {
    const { container } = render(<ResetPasswordPage />);
    expectEveryPasswordFieldToggles(container);
  });
});
