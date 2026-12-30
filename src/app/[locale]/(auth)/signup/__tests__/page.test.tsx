import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import SignupPage from '../page';

const { signUp } = vi.hoisted(() => ({ signUp: vi.fn() }));
vi.mock('../../actions', () => ({ signUpAction: signUp, oauthAction: vi.fn() }));
vi.mock('next-intl', () => ({
  useLocale: () => 'es',
  useTranslations: () => Object.assign((key: string) => key, { rich: (key: string) => key }),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/i18n/routing', () => ({ Link: () => null }));
vi.mock('@/config/app.config', () => ({ appConfig: { features: { saml: false } } }));
vi.mock('@/env', () => ({ env: { NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined } }));
vi.mock('@/lib/analytics/client', () => ({ track: vi.fn() }));

describe('signup validation feedback', () => {
  it('describes the rejected field, retains the name and email, and clears the password', async () => {
    signUp.mockResolvedValue({ fieldErrors: { password: ['password_too_short'] } });
    render(<SignupPage />);

    const firstName = screen.getByLabelText<HTMLInputElement>('first_name');
    const email = screen.getByLabelText<HTMLInputElement>('email');
    const password = screen.getByLabelText<HTMLInputElement>('password');
    fireEvent.change(firstName, { target: { value: 'Ada' } });
    fireEvent.change(email, { target: { value: 'ada@example.com' } });
    fireEvent.change(password, { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: 'create_account' }));

    const feedback = await screen.findByText('errors.password_too_short');
    expect(password.getAttribute('aria-invalid')).toBe('true');
    expect(password.getAttribute('aria-describedby')).toBe(feedback.id);
    await waitFor(() => expect(document.activeElement).toBe(password));
    expect(email.getAttribute('aria-invalid')).not.toBe('true');
    expect(firstName.value).toBe('Ada');
    expect(email.value).toBe('ada@example.com');
    expect(password.value).toBe('');
  });
});
