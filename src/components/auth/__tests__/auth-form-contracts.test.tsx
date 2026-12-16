import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const config = vi.hoisted(() => ({ siteKey: undefined as string | undefined, next: '', mfa: '' }));
const actions = vi.hoisted(() => ({
  signIn: vi.fn(),
  magic: vi.fn(),
  pendingMfa: vi.fn(),
  smsChallenge: vi.fn(),
  phoneSend: vi.fn(),
  phoneVerify: vi.fn(),
}));
vi.mock('@/env', () => ({
  env: {
    get NEXT_PUBLIC_TURNSTILE_SITE_KEY() {
      return config.siteKey;
    },
  },
}));
vi.mock('@/components/providers/csp-nonce-provider', () => ({ useCspNonce: () => undefined }));
vi.mock('next-intl', () => ({
  useTranslations: () => Object.assign((key: string) => key, { rich: (key: string) => key }),
  useLocale: () => 'es',
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams({ next: config.next, mfa: config.mfa }),
}));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/i18n/routing', () => ({
  Link: ({ children }: { children: React.ReactNode }) => (
    <a href="/es/forgot-password">{children}</a>
  ),
  routing: { locales: ['es', 'en', 'pt', 'fr'] },
}));
vi.mock('@/app/[locale]/(auth)/actions', () => ({
  signInAction: actions.signIn,
  verifyMfaAction: vi.fn(),
  readPendingMfaAction: actions.pendingMfa,
  requestPhoneMfaChallengeAction: actions.smsChallenge,
  requestPhoneOtpAction: actions.phoneSend,
  verifyPhoneOtpAction: actions.phoneVerify,
  verifyLoginEmailOtpAction: vi.fn(),
  verifySignupEmailOtpAction: vi.fn(),
  resendConfirmationAction: vi.fn(),
  verifyRecoveryAction: vi.fn(),
  magicLinkAction: actions.magic,
  oauthAction: vi.fn(),
}));
vi.mock('@marsidev/react-turnstile', () => ({
  Turnstile: ({
    onSuccess,
    onExpire,
    onError,
  }: {
    onSuccess: (token: string) => void;
    onExpire: () => void;
    onError: () => void;
  }) => (
    <>
      <button type="button" data-testid="turnstile" onClick={() => onSuccess('fresh-token')} />
      <button type="button" data-testid="turnstile-expire" onClick={onExpire} />
      <button type="button" data-testid="turnstile-error" onClick={onError} />
    </>
  ),
}));

import { CaptchaField } from '../captcha-field';
import LoginPage from '@/app/[locale]/(auth)/login/page';
import { LoginClient } from '@/app/[locale]/(auth)/login/login-client';
import { ConfirmationClient } from '@/app/[locale]/(auth)/signup/confirmation/confirmation-client';

describe('signup confirmation method', () => {
  it('shows code entry and code instructions when enabled', () => {
    render(<ConfirmationClient email="user@example.test" emailOtpEnabled />);
    expect(screen.getByText('confirmation_code_desc')).toBeDefined();
    expect(screen.getByLabelText('email_otp_label').getAttribute('maxlength')).toBe('8');
    expect(screen.queryByText('confirmation_desc')).toBeNull();
  });

  it('shows the link instructions and resend when disabled', () => {
    render(<ConfirmationClient email="user@example.test" emailOtpEnabled={false} />);
    expect(screen.getByText('confirmation_desc')).toBeDefined();
    expect(screen.queryByLabelText('email_otp_label')).toBeNull();
    expect(screen.getByRole('button', { name: 'resend_email' })).toBeDefined();
  });
});

describe('login password visibility', () => {
  it('starts hidden and toggles visibility without losing the value', () => {
    render(<LoginClient emailOtpEnabled={false} />);
    const input = screen.getByLabelText('password') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'secret-pass' } });

    expect(input.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'show_password' }));
    expect(input.type).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: 'hide_password' }));
    expect(input.type).toBe('password');
    expect(input.value).toBe('secret-pass');
  });
});

describe('passkey login visibility', () => {
  it('leaves password available and hides passkeys by default', () => {
    render(<LoginPage />);
    expect(screen.getByLabelText('password')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'passkey_sign_in' })).toBeNull();
  });

  it('offers passkeys alongside password when enabled', () => {
    render(<LoginClient emailOtpEnabled={false} passkeysEnabled />);
    expect(screen.getByLabelText('password')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'passkey_sign_in' })).toBeTruthy();
  });
});

it('resumes an authenticated MFA challenge after an email redirect', async () => {
  config.mfa = 'required';
  actions.pendingMfa.mockResolvedValue({
    success: 'mfa_required',
    mfaFactorId: 'factor-from-session',
  });
  try {
    render(<LoginClient emailOtpEnabled={false} magicLinkEnabled />);
    const code = await screen.findByLabelText('mfa_login_label');
    expect(code.closest('form')?.querySelector('input[name="factorId"]')).toHaveProperty(
      'value',
      'factor-from-session',
    );
    expect(screen.queryByRole('button', { name: 'magic_link' })).toBeNull();
  } finally {
    config.mfa = '';
  }
});

it('moves from email to code and offers a separate password form with the same email', async () => {
  config.siteKey = undefined;
  config.next = '';
  actions.magic.mockReset().mockResolvedValue({ success: 'magic_link_sent' });
  render(<LoginClient emailOtpEnabled magicLinkEnabled />);

  expect(screen.queryByLabelText('password')).toBeNull();
  expect(screen.queryByRole('button', { name: 'magic_link' })).toBeNull();
  fireEvent.change(screen.getByLabelText('email'), { target: { value: 'user@example.test' } });
  const form = screen.getByRole('button', { name: 'email_otp_continue' }).closest('form');
  if (!form) throw new Error('Email form missing');
  await act(async () => {
    fireEvent.submit(form);
  });

  const code = screen.getByLabelText('email_otp_label');
  fireEvent.change(code, { target: { value: '01234567' } });
  expect(code).toHaveProperty('value', '01234567');
  expect(screen.getByRole('button', { name: 'resend_email' })).toBeTruthy();
  expect(screen.getByText('email_otp_use_magic_link')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'email_otp_use_password' }));
  expect(screen.queryByLabelText('email_otp_label')).toBeNull();
  expect(screen.getByLabelText('email')).toHaveProperty('value', 'user@example.test');
  expect(screen.getByLabelText('password')).toBeTruthy();
});

it('offers only an email form and then mail instructions in the Magic Link profile', async () => {
  config.siteKey = undefined;
  config.next = '';
  actions.magic.mockReset().mockResolvedValue({ success: 'magic_link_sent' });
  render(<LoginClient emailOtpEnabled={false} magicLinkEnabled />);

  expect(screen.queryByLabelText('password')).toBeNull();
  fireEvent.change(screen.getByLabelText('email'), { target: { value: 'user@example.test' } });
  const form = screen.getByRole('button', { name: 'magic_link' }).closest('form');
  if (!form) throw new Error('Magic Link form missing');
  await act(async () => {
    fireEvent.submit(form);
  });
  expect(screen.getByRole('heading', { name: 'magic_link_check_email' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'resend_email' })).toBeTruthy();
  expect(screen.queryByLabelText('email_otp_label')).toBeNull();
  expect(screen.queryByLabelText('password')).toBeNull();
});

describe('CAPTCHA-free form retry', () => {
  it('remains ready after a submitted form resets its CAPTCHA key', () => {
    config.siteKey = undefined;
    config.next = '';
    const onReadyChange = vi.fn();
    const { rerender } = render(<CaptchaField resetKey={0} onReadyChange={onReadyChange} />);
    expect(onReadyChange).toHaveBeenLastCalledWith(true);

    rerender(<CaptchaField resetKey={1} onReadyChange={onReadyChange} />);
    expect(onReadyChange).toHaveBeenCalledTimes(2);
    expect(onReadyChange).toHaveBeenLastCalledWith(true);
  });

  it('allows two login submissions after a server error without a site key', async () => {
    config.siteKey = undefined;
    config.next = '';
    actions.signIn.mockReset().mockResolvedValue({ error: 'invalid_credentials' });
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('email'), { target: { value: 'user@example.test' } });
    fireEvent.change(screen.getByLabelText('password'), { target: { value: 'wrong-pass' } });
    const button = screen.getByRole('button', { name: 'sign_in' });
    const form = button.closest('form');
    if (!form) throw new Error('Login form missing');
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(button).not.toHaveProperty('disabled', true);
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(actions.signIn).toHaveBeenCalledTimes(2);
  });
});

describe('phone MFA login contract', () => {
  it('clears the previous code after a successful resend and keeps recovery available', async () => {
    config.siteKey = undefined;
    config.next = '';
    const factorId = 'verified-phone';
    actions.signIn.mockReset().mockResolvedValue({
      success: 'mfa_required',
      mfaFactorId: factorId,
      mfaOptions: [{ id: factorId, kind: 'phone' }],
    });
    actions.smsChallenge
      .mockReset()
      .mockResolvedValueOnce({ mfaFactorId: factorId, mfaChallengeId: 'first-challenge' })
      .mockResolvedValueOnce({ mfaFactorId: factorId, mfaChallengeId: 'second-challenge' });
    render(<LoginClient emailOtpEnabled={false} phoneMfaEnabled />);

    async function submit(name: string) {
      const form = screen.getByRole('button', { name }).closest('form');
      if (!form) throw new Error(`Missing form for ${name}`);
      await act(async () => {
        fireEvent.submit(form);
      });
    }

    await submit('sign_in');
    await submit('mfa_send_sms');
    const input = screen.getByLabelText('mfa_login_label');
    fireEvent.change(input, { target: { value: '123456' } });
    await submit('mfa_resend_sms');

    const currentInput = screen.getByLabelText('mfa_login_label');
    expect(currentInput).toHaveProperty('value', '');
    expect(currentInput.closest('form')?.querySelector('input[name="challengeId"]')).toHaveProperty(
      'value',
      'second-challenge',
    );
    fireEvent.click(screen.getByRole('button', { name: 'recovery_use_instead' }));
    expect(screen.getByLabelText('recovery_login_label')).toBeTruthy();
  });
});

describe('phone OTP login contract', () => {
  it('hides the SMS login surface with its flag off', () => {
    render(<LoginPage />);
    expect(screen.queryByRole('button', { name: 'phone_otp_sign_in' })).toBeNull();
  });

  it('keeps the requested number for a six-digit verification and resets it when edited', async () => {
    config.siteKey = undefined;
    config.next = '/es/auth/accept-invitation?token=fixture';
    actions.phoneSend.mockReset().mockResolvedValue({ success: 'phone_otp_sent' });
    render(<LoginClient emailOtpEnabled={false} phoneOtpEnabled />);
    fireEvent.click(screen.getByRole('button', { name: 'phone_otp_sign_in' }));
    const phone = screen.getByLabelText('phone_otp_phone');
    fireEvent.change(phone, { target: { value: '+15555550131' } });
    const form = phone.closest('form');
    if (!form) throw new Error('Phone form missing');
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(actions.phoneSend.mock.calls[0]?.[1].get('phone')).toBe('+15555550131');
    const code = screen.getByLabelText('phone_otp_label');
    const verify = code.closest('form');
    expect(code.getAttribute('maxlength')).toBe('6');
    expect(code.getAttribute('autocomplete')).toBe('one-time-code');
    expect(verify?.querySelector('input[name="phone"]')?.getAttribute('value')).toBe(
      '+15555550131',
    );
    expect(verify?.querySelector('input[name="next"]')?.getAttribute('value')).toBe(config.next);
    fireEvent.change(phone, { target: { value: '+15555550132' } });
    expect(screen.queryByLabelText('phone_otp_label')).toBeNull();
  });
});

describe('CAPTCHA token ownership', () => {
  it('does not let a password token stand in for the magic-link form token', () => {
    config.siteKey = 'test-site-key';
    config.next = '';
    render(
      <div>
        <form data-testid="password">
          <CaptchaField />
        </form>
        <form data-testid="magic">
          <CaptchaField />
        </form>
      </div>,
    );
    const [first, second] = screen.getAllByTestId('turnstile');
    if (!first || !second) throw new Error('Expected two Turnstile widgets');
    fireEvent.click(first);
    const password = screen.getByTestId('password') as HTMLFormElement;
    const magic = screen.getByTestId('magic') as HTMLFormElement;
    expect(new FormData(password).get('captchaToken')).toBe('fresh-token');
    expect(new FormData(magic).get('captchaToken')).toBe('');
    fireEvent.click(second);
    expect(new FormData(magic).get('captchaToken')).toBe('fresh-token');
  });

  it('requires a fresh token in the magic-link form when a site key is configured', () => {
    config.siteKey = 'test-site-key';
    config.next = '';
    render(<LoginClient emailOtpEnabled={false} magicLinkEnabled />);
    const magicButton = screen.getByRole('button', { name: 'magic_link' });
    const magicForm = magicButton.closest('form');
    if (!magicForm) throw new Error('Magic form missing');
    expect(magicForm.querySelector('input[name="captchaToken"]')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('email'), { target: { value: 'user@example.test' } });
    expect(magicButton).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByTestId('turnstile'));
    expect(magicButton).toHaveProperty('disabled', false);
    expect(new FormData(magicForm).get('captchaToken')).toBe('fresh-token');
  });

  it.each(['expire', 'error'])('clears the token and disables submission on %s', (event) => {
    config.siteKey = 'test-site-key';
    config.next = '';
    render(<LoginClient emailOtpEnabled={false} magicLinkEnabled />);
    const submit = screen.getByRole('button', { name: 'magic_link' });
    const form = submit.closest('form');
    if (!form) throw new Error('Magic form missing');
    fireEvent.change(screen.getByLabelText('email'), { target: { value: 'user@example.test' } });
    fireEvent.click(screen.getByTestId('turnstile'));
    expect(submit).toHaveProperty('disabled', false);

    fireEvent.click(screen.getByTestId(`turnstile-${event}`));

    expect(new FormData(form).get('captchaToken')).toBe('');
    expect(submit).toHaveProperty('disabled', true);
  });

  it('passes a safe invitation next to password login and replaces an external target', () => {
    config.siteKey = undefined;
    config.next = '/es/auth/accept-invitation?token=fixture-token';
    const rendered = render(<LoginPage />);
    const passwordForm = screen.getByLabelText('password').closest('form');
    expect(passwordForm?.querySelector('input[name="next"]')?.getAttribute('value')).toBe(
      config.next,
    );
    rendered.unmount();
    config.next = 'https://evil.example';
    render(<LoginPage />);
    const unsafeForm = screen.getByLabelText('password').closest('form');
    expect(unsafeForm?.querySelector('input[name="next"]')?.getAttribute('value')).toBe(
      '/es/dashboard',
    );
  });
});
