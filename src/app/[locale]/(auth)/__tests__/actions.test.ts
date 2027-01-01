import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';

// vi.hoisted() garantiza que las referencias estén disponibles cuando vi.mock() es hoisted
const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  signInWithOtp: vi.fn(),
  signInWithOAuth: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
  resend: vi.fn(),
  verifyOtp: vi.fn(),
  listFactors: vi.fn(),
  mfaChallenge: vi.fn(),
  mfaVerify: vi.fn(),
  getClaims: vi.fn(),
  rpc: vi.fn(),
  adminRpc: vi.fn(),
  readEmailOtpContext: vi.fn(),
  writeEmailOtpContext: vi.fn(),
  clearEmailOtpContext: vi.fn(),
  scheduleWelcomeEmail: vi.fn(),
  emailOtpEnabled: vi.fn(),
  recoverMfa: vi.fn(),
  redirect: vi.fn(),
  captureServer: vi.fn(),
  commitSession: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => {
  const supabase = {
    auth: {
      signUp: mocks.signUp,
      signInWithPassword: mocks.signInWithPassword,
      signInWithOtp: mocks.signInWithOtp,
      signInWithOAuth: mocks.signInWithOAuth,
      resetPasswordForEmail: mocks.resetPasswordForEmail,
      updateUser: mocks.updateUser,
      resend: mocks.resend,
      verifyOtp: mocks.verifyOtp,
      getClaims: mocks.getClaims,
      mfa: {
        listFactors: mocks.listFactors,
        challenge: mocks.mfaChallenge,
        verify: mocks.mfaVerify,
      },
    },
    rpc: mocks.rpc,
  };
  return {
    createClient: vi.fn().mockResolvedValue(supabase),
    createStagedClient: vi.fn().mockResolvedValue({ supabase, commitSession: mocks.commitSession }),
  };
});

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc: mocks.adminRpc }),
}));

vi.mock('@/lib/auth/email-otp-context', () => ({
  emailOtpEnabled: mocks.emailOtpEnabled,
  readEmailOtpContext: mocks.readEmailOtpContext,
  writeEmailOtpContext: mocks.writeEmailOtpContext,
  clearEmailOtpContext: mocks.clearEmailOtpContext,
}));

vi.mock('@/lib/auth/welcome-email', () => ({
  scheduleWelcomeEmail: mocks.scheduleWelcomeEmail,
}));

vi.mock('@/lib/auth/recover-mfa', () => ({ recoverMfa: mocks.recoverMfa }));

vi.mock('next-intl/server', () => ({
  getLocale: vi.fn().mockResolvedValue('es'),
}));

vi.mock('@/i18n/routing', () => ({
  redirect: mocks.redirect,
  routing: { locales: ['es', 'en', 'pt', 'fr'] },
}));

vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'http://localhost:3000',
    LOG_LEVEL: 'silent',
    NODE_ENV: 'test',
    SUPABASE_SECRET_KEY: 'test-key',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-anon-key',
  },
}));

vi.mock('@/config/app.config', () => ({
  appConfig: { features: { onboarding: true } },
}));

vi.mock('@/lib/analytics/server', () => ({
  captureServer: mocks.captureServer,
}));

import { appConfig } from '@/config/app.config';

import {
  signUpAction,
  signInAction,
  requestPhoneMfaChallengeAction,
  requestPhoneOtpAction,
  verifyPhoneOtpAction,
  verifyMfaAction,
  verifyRecoveryAction,
  magicLinkAction,
  oauthAction,
  forgotPasswordAction,
  updatePasswordAction,
  resendConfirmationAction,
  verifySignupEmailOtpAction,
  verifyLoginEmailOtpAction,
} from '../actions';

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeFormData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

/** El mock de redirect lanza, igual que el redirect real de next-intl/Next.js. */
function mockRedirectThrows() {
  mocks.redirect.mockImplementation(() => {
    throw new Error('NEXT_REDIRECT');
  });
}

const validSignupData = {
  first_name: 'Ana',
  last_name: 'García',
  email: 'ana@example.com',
  password: 'StrongPass1!',
};

const validLoginData = {
  email: 'ana@example.com',
  password: 'StrongPass1!',
};

const PREV = {};

// ─── signUpAction ────────────────────────────────────────────────────────────

describe('signUpAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedirectThrows();
  });

  describe('validation', () => {
    it('returns fieldErrors when email is empty', async () => {
      const fd = makeFormData({ ...validSignupData, email: '' });
      const result = await signUpAction(PREV, fd);
      expect(result.fieldErrors).toBeDefined();
      expect(result.error).toBeUndefined();
    });

    it('returns fieldErrors when password is too weak (< 10 chars)', async () => {
      const fd = makeFormData({ ...validSignupData, password: 'weak' });
      const result = await signUpAction(PREV, fd);
      expect(result.fieldErrors).toBeDefined();
    });

    it('returns fieldErrors when password has no digit', async () => {
      const fd = makeFormData({ ...validSignupData, password: 'NoDigitHere!!' });
      const result = await signUpAction(PREV, fd);
      expect(result.fieldErrors).toBeDefined();
    });
  });

  it('should save the language of the page with the new account', async () => {
    mocks.signUp.mockResolvedValue({ data: { user: null }, error: null });

    await expect(signUpAction(PREV, makeFormData(validSignupData))).rejects.toThrow(
      'NEXT_REDIRECT',
    );

    expect(mocks.signUp).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          data: expect.objectContaining({ app_locale: 'es' }),
        }),
      }),
    );
  });

  describe('anti-enumeration (F3-02)', () => {
    it('redirects to /signup/confirmation when user_already_exists — same UX as new signup', async () => {
      mocks.signUp.mockResolvedValue({
        error: { code: 'user_already_exists', message: 'User already registered' },
      });

      const fd = makeFormData(validSignupData);
      await expect(signUpAction(PREV, fd)).rejects.toThrow('NEXT_REDIRECT');

      expect(mocks.redirect).toHaveBeenCalledWith(
        expect.objectContaining({
          href: expect.stringContaining('/signup/confirmation'),
        }),
      );
      expect(mocks.captureServer).not.toHaveBeenCalled();
    });

    it('redirects when email_exists variant is returned', async () => {
      mocks.signUp.mockResolvedValue({
        error: { code: 'email_exists', message: 'Email already in use' },
      });

      const fd = makeFormData(validSignupData);
      await expect(signUpAction(PREV, fd)).rejects.toThrow('NEXT_REDIRECT');

      expect(mocks.redirect).toHaveBeenCalledWith(
        expect.objectContaining({
          href: expect.stringContaining('/signup/confirmation'),
        }),
      );
      expect(mocks.captureServer).not.toHaveBeenCalled();
    });

    it('returns error code for other signup failures — not enumeration-safe errors', async () => {
      mocks.signUp.mockResolvedValue({
        error: { code: 'over_email_send_rate_limit', message: 'Too many requests' },
      });

      const fd = makeFormData(validSignupData);
      const result = await signUpAction(PREV, fd);

      expect(result.error).toBe('over_email_send_rate_limit');
      expect(mocks.redirect).not.toHaveBeenCalled();
      expect(mocks.captureServer).not.toHaveBeenCalled();
    });

    it('redirects to /signup/confirmation on successful new signup and captures signup_completed + account_created', async () => {
      mocks.signUp.mockResolvedValue({ error: null, data: { user: { id: 'uuid-123' } } });

      const fd = makeFormData(validSignupData);
      await expect(signUpAction(PREV, fd)).rejects.toThrow('NEXT_REDIRECT');

      expect(mocks.redirect).toHaveBeenCalledWith(
        expect.objectContaining({
          href: expect.stringContaining('/signup/confirmation'),
        }),
      );
      expect(mocks.captureServer).toHaveBeenCalledWith({
        event: 'signup_completed',
        properties: { method: 'password' },
        distinctId: 'uuid-123',
      });
      expect(mocks.captureServer).toHaveBeenCalledWith({
        event: 'account_created',
        properties: { account_type: 'personal' },
        distinctId: 'uuid-123',
      });
    });
  });
});

// ─── signInAction ────────────────────────────────────────────────────────────

describe('signInAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedirectThrows();
    mocks.listFactors.mockResolvedValue({ data: { all: [] } });
    mocks.getClaims.mockResolvedValue({ data: { claims: { app_metadata: {} } } });
    appConfig.features.onboarding = true;
  });

  describe('validation', () => {
    it('returns fieldErrors when email is missing', async () => {
      const fd = makeFormData({ ...validLoginData, email: '' });
      const result = await signInAction(PREV, fd);
      expect(result.fieldErrors).toBeDefined();
    });

    it('returns fieldErrors when password is missing', async () => {
      const fd = makeFormData({ ...validLoginData, password: '' });
      const result = await signInAction(PREV, fd);
      expect(result.fieldErrors).toBeDefined();
    });
  });

  describe('error handling', () => {
    it('returns generic error code on invalid credentials — does not leak detail', async () => {
      mocks.signInWithPassword.mockResolvedValue({
        data: { user: null, session: null },
        error: { code: 'invalid_credentials', message: 'Invalid login credentials' },
      });

      const fd = makeFormData(validLoginData);
      const result = await signInAction(PREV, fd);

      expect(result.error).toBe('invalid_credentials');
      expect(mocks.redirect).not.toHaveBeenCalled();
    });

    it('falls back to invalid_credentials when error has no code', async () => {
      mocks.signInWithPassword.mockResolvedValue({
        data: { user: null, session: null },
        error: { message: 'Unknown error' },
      });

      const fd = makeFormData(validLoginData);
      const result = await signInAction(PREV, fd);

      expect(result.error).toBe('invalid_credentials');
    });
  });

  describe('success flow', () => {
    it('redirects to /dashboard on successful login without MFA', async () => {
      mocks.signInWithPassword.mockResolvedValue({
        data: { user: { id: 'uuid-123' }, session: {} },
        error: null,
      });
      mocks.listFactors.mockResolvedValue({ data: { all: [] } });

      const fd = makeFormData(validLoginData);
      await expect(signInAction(PREV, fd)).rejects.toThrow('NEXT_REDIRECT');

      expect(mocks.redirect).toHaveBeenCalledWith({ href: '/dashboard', locale: 'es' });
      expect(mocks.captureServer).toHaveBeenCalledWith({
        event: 'login_completed',
        properties: { method: 'password' },
        distinctId: 'uuid-123',
      });
    });

    // F3-C4: signInAction is the request that actually creates the session — the
    // middleware runs BEFORE this action, so it can never see the freshly-minted
    // claim to redirect the resulting navigation itself. The action must pick the
    // right destination directly from the session it just created.
    it('redirects to /dashboard/onboarding when the fresh session has onboarding_completed=false', async () => {
      mocks.signInWithPassword.mockResolvedValue({
        data: { user: { id: 'uuid-123' }, session: {} },
        error: null,
      });
      mocks.getClaims.mockResolvedValue({
        data: { claims: { app_metadata: { onboarding_completed: false } } },
      });

      const fd = makeFormData(validLoginData);
      await expect(signInAction(PREV, fd)).rejects.toThrow('NEXT_REDIRECT');

      expect(mocks.redirect).toHaveBeenCalledWith({ href: '/dashboard/onboarding', locale: 'es' });
    });

    it('redirects to /dashboard (not onboarding) when the feature flag is off', async () => {
      appConfig.features.onboarding = false;
      mocks.signInWithPassword.mockResolvedValue({
        data: { user: { id: 'uuid-123' }, session: {} },
        error: null,
      });
      mocks.getClaims.mockResolvedValue({
        data: { claims: { app_metadata: { onboarding_completed: false } } },
      });

      const fd = makeFormData(validLoginData);
      await expect(signInAction(PREV, fd)).rejects.toThrow('NEXT_REDIRECT');

      expect(mocks.redirect).toHaveBeenCalledWith({ href: '/dashboard', locale: 'es' });
    });

    it('returns mfa_required when user has a verified TOTP factor', async () => {
      mocks.signInWithPassword.mockResolvedValue({
        data: { user: { id: 'uuid-123' }, session: {} },
        error: null,
      });
      mocks.listFactors.mockResolvedValue({
        data: { all: [{ id: 'factor-totp', status: 'verified', factor_type: 'totp' }] },
      });

      const fd = makeFormData(validLoginData);
      const result = await signInAction(PREV, fd);

      expect(result.success).toBe('mfa_required');
      // login isn't complete until the MFA step passes — no premature capture.
      expect(mocks.captureServer).not.toHaveBeenCalled();
      expect(result.mfaFactorId).toBe('factor-totp');
    });
  });
});

// ─── verifyMfaAction ─────────────────────────────────────────────────────────

describe('verifyMfaAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedirectThrows();
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1', app_metadata: {} } } });
    appConfig.features.onboarding = true;
    mocks.listFactors.mockResolvedValue({
      data: { all: [{ id: 'factor-1', status: 'verified', factor_type: 'totp' }] },
      error: null,
    });
  });

  describe('validation', () => {
    it('returns fieldErrors when code is not 6 digits', async () => {
      const fd = makeFormData({ code: '123', factorId: 'factor-1' });
      const result = await verifyMfaAction(PREV, fd);
      expect(result.fieldErrors?.code).toBeDefined();
      expect(mocks.mfaChallenge).not.toHaveBeenCalled();
    });

    it('returns fieldErrors when factorId is missing', async () => {
      const fd = makeFormData({ code: '123456', factorId: '' });
      const result = await verifyMfaAction(PREV, fd);
      expect(result.fieldErrors?.factorId).toBeDefined();
    });
  });

  it('returns mfa_challenge_failed when challenge creation fails', async () => {
    mocks.mfaChallenge.mockResolvedValue({ data: null, error: { code: 'factor_not_found' } });

    const fd = makeFormData({ code: '123456', factorId: 'factor-1' });
    const result = await verifyMfaAction(PREV, fd);

    expect(result.error).toBe('mfa_challenge_failed');
    expect(mocks.mfaVerify).not.toHaveBeenCalled();
  });

  it('returns invalid_mfa_code when verification fails — generic, no detail leak', async () => {
    mocks.mfaChallenge.mockResolvedValue({ data: { id: 'challenge-1' }, error: null });
    mocks.mfaVerify.mockResolvedValue({ error: { code: 'mfa_verification_failed' } });

    const fd = makeFormData({ code: '000000', factorId: 'factor-1' });
    const result = await verifyMfaAction(PREV, fd);

    expect(result.error).toBe('invalid_mfa_code');
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.captureServer).not.toHaveBeenCalled();
  });

  it('verifies against the challenge and redirects to /dashboard on success', async () => {
    mocks.mfaChallenge.mockResolvedValue({ data: { id: 'challenge-1' }, error: null });
    mocks.mfaVerify.mockResolvedValue({ error: null });

    const fd = makeFormData({ code: '123456', factorId: 'factor-1' });
    await expect(verifyMfaAction(PREV, fd)).rejects.toThrow('NEXT_REDIRECT');

    expect(mocks.mfaVerify).toHaveBeenCalledWith({
      factorId: 'factor-1',
      challengeId: 'challenge-1',
      code: '123456',
    });
    expect(mocks.redirect).toHaveBeenCalledWith({ href: '/dashboard', locale: 'es' });
    expect(mocks.captureServer).toHaveBeenCalledWith({
      event: 'mfa_challenge_completed',
      properties: {},
      distinctId: 'user-1',
    });
    expect(mocks.captureServer).toHaveBeenCalledWith({
      event: 'login_completed',
      properties: { method: 'password' },
      distinctId: 'user-1',
    });
  });

  it('continues a validated invitation after MFA and rejects an external next', async () => {
    mocks.mfaChallenge.mockResolvedValue({ data: { id: 'challenge-1' }, error: null });
    mocks.mfaVerify.mockResolvedValue({ error: null });
    const invitation = '/es/auth/accept-invitation?token=fixture-token';
    await expect(
      verifyMfaAction(
        PREV,
        makeFormData({ code: '123456', factorId: 'factor-1', next: invitation }),
      ),
    ).resolves.toEqual({ documentRedirect: invitation });
    expect(mocks.redirect).not.toHaveBeenCalled();

    mocks.redirect.mockClear();
    await expect(
      verifyMfaAction(
        PREV,
        makeFormData({ code: '123456', factorId: 'factor-1', next: 'https://evil.example' }),
      ),
    ).rejects.toThrow('NEXT_REDIRECT');
    expect(mocks.redirect).toHaveBeenCalledWith({ href: '/dashboard', locale: 'es' });
  });

  // F3-C4: same fresh-session-decides-the-destination fix as signInAction.
  it('redirects to /dashboard/onboarding when the verified session has onboarding_completed=false', async () => {
    mocks.mfaChallenge.mockResolvedValue({ data: { id: 'challenge-1' }, error: null });
    mocks.mfaVerify.mockResolvedValue({ error: null });
    mocks.getClaims.mockResolvedValue({
      data: { claims: { app_metadata: { onboarding_completed: false } } },
    });

    const fd = makeFormData({ code: '123456', factorId: 'factor-1' });
    await expect(verifyMfaAction(PREV, fd)).rejects.toThrow('NEXT_REDIRECT');

    expect(mocks.redirect).toHaveBeenCalledWith({ href: '/dashboard/onboarding', locale: 'es' });
  });
});

describe('phone MFA', () => {
  const challengeId = 'a9fed8f0-7122-4c07-8e45-5c0aff210003';
  const factorId = 'own-phone';
  const form = makeFormData({ factorId, challengeId, code: '123456' });

  beforeEach(() => {
    vi.clearAllMocks();
    appConfig.features.phoneMfa = true;
    mocks.listFactors.mockResolvedValue({
      data: { all: [{ id: factorId, status: 'verified', factor_type: 'phone' }] },
      error: null,
    });
    mocks.mfaChallenge.mockResolvedValue({ data: { id: challengeId }, error: null });
    mocks.mfaVerify.mockResolvedValue({ error: { code: 'mfa_verification_failed' } });
  });

  afterEach(() => {
    appConfig.features.phoneMfa = false;
  });

  it('requires an enabled, owned phone factor before sending', async () => {
    await expect(
      requestPhoneMfaChallengeAction(PREV, makeFormData({ factorId: 'foreign' })),
    ).resolves.toEqual({ error: 'mfa_challenge_failed' });
    expect(mocks.mfaChallenge).not.toHaveBeenCalled();
    await expect(requestPhoneMfaChallengeAction(PREV, form)).resolves.toEqual({
      mfaChallengeId: challengeId,
      mfaFactorId: factorId,
    });
    expect(mocks.mfaChallenge).toHaveBeenCalledWith({ factorId, channel: 'sms' });
    appConfig.features.phoneMfa = false;
    await expect(requestPhoneMfaChallengeAction(PREV, form)).resolves.toEqual({
      error: 'mfa_challenge_failed',
    });
    expect(mocks.mfaChallenge).toHaveBeenCalledTimes(1);
  });

  it('uses the previous challenge and never sends SMS on verify or retry', async () => {
    await expect(
      verifyMfaAction(PREV, makeFormData({ factorId, code: '123456' })),
    ).resolves.toEqual({ error: 'mfa_challenge_failed' });
    expect(mocks.mfaVerify).not.toHaveBeenCalled();
    await expect(verifyMfaAction(PREV, form)).resolves.toEqual({ error: 'invalid_mfa_code' });
    expect(mocks.mfaVerify).toHaveBeenCalledWith({ factorId, challengeId, code: '123456' });
    expect(mocks.mfaChallenge).not.toHaveBeenCalled();
  });
});

describe('phone OTP', () => {
  const phone = '+15555550131';
  const user = {
    id: 'existing-user',
    email_confirmed_at: 'fixture',
    phone_confirmed_at: 'fixture',
  };
  const form = makeFormData({
    phone,
    code: '123456',
    next: '/es/auth/accept-invitation?token=fixture',
  });

  beforeEach(() => {
    vi.clearAllMocks();
    appConfig.features.phoneOtp = true;
    mocks.adminRpc.mockResolvedValue({ data: user.id, error: null });
    mocks.signInWithOtp.mockResolvedValue({ error: null });
    mocks.verifyOtp.mockResolvedValue({ data: { user, session: {} }, error: null });
    mocks.listFactors.mockResolvedValue({ data: { all: [] }, error: null });
  });

  afterEach(() => {
    appConfig.features.phoneOtp = false;
  });

  it('keeps the actions closed when disabled', async () => {
    appConfig.features.phoneOtp = false;
    await expect(requestPhoneOtpAction(PREV, form)).resolves.toEqual({
      error: 'phone_otp_unavailable',
    });
    await expect(verifyPhoneOtpAction(PREV, form)).resolves.toEqual({
      error: 'phone_otp_unavailable',
    });
    expect(mocks.adminRpc).not.toHaveBeenCalled();
  });

  it('acknowledges eligible and ineligible requests alike and always disables native signup', async () => {
    const eligible = await requestPhoneOtpAction(
      PREV,
      makeFormData({ phone: '+1 (555) 555-0131', captchaToken: 'captcha' }),
    );
    mocks.adminRpc.mockResolvedValue({ data: null, error: null });
    await expect(requestPhoneOtpAction(PREV, form)).resolves.toEqual(eligible);
    expect(eligible).toEqual({ success: 'phone_otp_sent' });
    expect(mocks.signInWithOtp).toHaveBeenCalledExactlyOnceWith({
      phone,
      options: { channel: 'sms', shouldCreateUser: false, captchaToken: 'captcha' },
    });
    await expect(
      requestPhoneOtpAction(PREV, makeFormData({ phone: '955550131' })),
    ).resolves.toEqual({ error: 'invalid_phone' });
  });

  it('keeps the same acknowledgement when the SMS transport throws', async () => {
    mocks.signInWithOtp.mockRejectedValueOnce(new Error('transport unavailable'));

    await expect(requestPhoneOtpAction(PREV, form)).resolves.toEqual({
      success: 'phone_otp_sent',
    });
    expect(mocks.signInWithOtp).toHaveBeenCalledOnce();
  });

  it('commits the same confirmed account, retains invitation and requires its enrolled TOTP', async () => {
    mocks.listFactors.mockResolvedValue({
      data: { all: [{ id: 'factor-1', status: 'verified', factor_type: 'totp' }] },
      error: null,
    });
    await expect(verifyPhoneOtpAction(PREV, form)).resolves.toEqual({
      success: 'mfa_required',
      mfaFactorId: 'factor-1',
      mfaNext: '/es/auth/accept-invitation?token=fixture',
    });
    expect(mocks.verifyOtp).toHaveBeenCalledExactlyOnceWith({
      phone,
      token: '123456',
      type: 'sms',
    });
    expect(mocks.adminRpc).toHaveBeenCalledTimes(2);
    expect(mocks.commitSession).toHaveBeenCalledTimes(1);
  });

  it('discards staged cookies when eligibility changes or native verification returns another account', async () => {
    mocks.adminRpc
      .mockResolvedValueOnce({ data: user.id, error: null })
      .mockResolvedValueOnce({ data: 'other-user', error: null });
    await expect(verifyPhoneOtpAction(PREV, form)).resolves.toEqual({ error: 'invalid_phone_otp' });
    mocks.verifyOtp.mockResolvedValue({
      data: { user: { ...user, id: 'other-user' }, session: {} },
      error: null,
    });
    await expect(verifyPhoneOtpAction(PREV, form)).resolves.toEqual({ error: 'invalid_phone_otp' });
    expect(mocks.commitSession).not.toHaveBeenCalled();
  });
});

// ─── verifyRecoveryAction ────────────────────────────────────────────────────

describe('verifyRecoveryAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects malformed codes without invoking privileged recovery', async () => {
    const result = await verifyRecoveryAction(PREV, makeFormData({ code: 'not-a-code' }));
    expect(result.fieldErrors?.code).toBeDefined();
    expect(mocks.recoverMfa).not.toHaveBeenCalled();
  });
  it('normalizes the code and returns a document reauthentication destination', async () => {
    mocks.recoverMfa.mockResolvedValue('recovered');
    const result = await verifyRecoveryAction(PREV, makeFormData({ code: '  ab12-cd34  ' }));
    expect(mocks.recoverMfa).toHaveBeenCalledWith('AB12-CD34');
    const url = new URL(result.documentRedirect ?? '/missing-redirect', 'http://localhost');
    expect(url.pathname).toBe('/es/login');
    expect(url.searchParams.get('recovered')).toBe('1');
    expect(url.searchParams.get('next')).toBe('/es/dashboard/account?tab=security');
  });
  it.each([
    ['invalid', 'recovery_invalid'],
    ['retry', 'recovery_retry'],
  ])('exposes %s without redirecting', async (status, error) => {
    mocks.recoverMfa.mockResolvedValue(status);
    expect(await verifyRecoveryAction(PREV, makeFormData({ code: 'AB12-CD34' }))).toEqual({
      error,
    });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
  it('preserves a safe invitation through reauthentication but rejects an external return', async () => {
    mocks.recoverMfa.mockResolvedValue('recovered');
    const invitation = '/es/auth/accept-invitation?token=fixture-token';
    const result = await verifyRecoveryAction(
      PREV,
      makeFormData({ code: 'AB12-CD34', next: invitation }),
    );
    const target = new URL(
      new URL(result.documentRedirect ?? '/missing-redirect', 'http://localhost').searchParams.get(
        'next',
      ) ?? '/missing-next',
      'http://localhost',
    );
    expect(target.pathname).toBe('/es/auth/accept-invitation');
    expect(target.searchParams.get('token')).toBe('fixture-token');
    const unsafe = await verifyRecoveryAction(
      PREV,
      makeFormData({ code: 'AB12-CD34', next: 'https://evil.example' }),
    );
    expect(decodeURIComponent(unsafe.documentRedirect ?? '')).not.toContain('evil.example');
  });
});
// ─── magicLinkAction ─────────────────────────────────────────────────────────

describe('magicLinkAction', () => {
  it('keeps the validated invitation in the login email callback', async () => {
    const invite = `/es/auth/accept-invitation?token=${'a'.repeat(64)}`;
    mocks.signInWithOtp.mockResolvedValue({ error: null });
    await magicLinkAction(PREV, makeFormData({ email: 'ana@example.com', next: invite }));

    expect(mocks.signInWithOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          emailRedirectTo: expect.stringContaining(`?next=${encodeURIComponent(invite)}`),
        }),
      }),
    );
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.adminRpc.mockResolvedValue({ data: 'confirmed', error: null });
    mocks.emailOtpEnabled.mockReturnValue(false);
  });

  it('keeps a protected dashboard destination in the login code context', async () => {
    const next = '/es/dashboard/account?tab=security&source=bookmark';
    mocks.emailOtpEnabled.mockReturnValue(true);
    mocks.signInWithOtp.mockResolvedValue({ error: null });

    await magicLinkAction(PREV, makeFormData({ email: 'ana@example.com', next }));

    expect(mocks.writeEmailOtpContext).toHaveBeenCalledWith('login', {
      email: 'ana@example.com',
      locale: 'es',
      next,
    });
  });

  it('resends signup instead of rotating the password of a pending account', async () => {
    const invite = `/es/auth/accept-invitation?token=${'a'.repeat(64)}`;
    mocks.adminRpc.mockResolvedValue({ data: 'pending', error: null });
    mocks.resend.mockResolvedValue({ error: null });

    await expect(
      magicLinkAction(PREV, makeFormData({ email: 'ana@example.com', next: invite })),
    ).resolves.toEqual({ success: 'magic_link_sent' });
    expect(mocks.signInWithOtp).not.toHaveBeenCalled();
    expect(mocks.resend).toHaveBeenCalledWith({
      email: 'ana@example.com',
      type: 'signup',
      options: {
        emailRedirectTo: `http://localhost:3000/es/auth/confirm?next=${encodeURIComponent(invite)}`,
      },
    });
  });

  it('returns fieldErrors for invalid email', async () => {
    const fd = makeFormData({ email: 'not-an-email' });
    const result = await magicLinkAction(PREV, fd);
    expect(result.fieldErrors?.email).toBeDefined();
  });

  it('never creates users via magic link (anti-enumeration)', async () => {
    mocks.signInWithOtp.mockResolvedValue({ error: null });

    const fd = makeFormData({ email: 'ana@example.com' });
    await magicLinkAction(PREV, fd);

    expect(mocks.signInWithOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ shouldCreateUser: false }),
      }),
    );
  });

  it.each([
    'over_email_send_rate_limit',
    'over_request_rate_limit',
    'captcha_failed',
    'otp_disabled',
    undefined,
  ])('answers like a missing account when Auth fails with %s', async (code) => {
    const fd = makeFormData({ email: 'ana@example.com' });
    mocks.adminRpc.mockResolvedValueOnce({ data: 'missing', error: null });
    const missing = await magicLinkAction(PREV, fd);
    mocks.signInWithOtp.mockResolvedValue({ error: { code } });

    expect(await magicLinkAction(PREV, fd)).toEqual(missing);
    expect(mocks.signInWithOtp).toHaveBeenCalledOnce();
  });

  it('returns magic_link_sent on success', async () => {
    mocks.signInWithOtp.mockResolvedValue({ error: null });

    const fd = makeFormData({ email: 'ana@example.com' });
    const result = await magicLinkAction(PREV, fd);

    expect(result.success).toBe('magic_link_sent');
  });

  it('forwards only a fresh magic-link CAPTCHA token to a protected OTP boundary', async () => {
    mocks.signInWithOtp.mockImplementation(
      async ({ options }: { options: { captchaToken?: string } }) => ({
        error: options.captchaToken === 'magic-fresh-token' ? null : { code: 'captcha_failed' },
      }),
    );
    await magicLinkAction(PREV, makeFormData({ email: 'ana@example.com' }));
    expect(mocks.signInWithOtp.mock.lastCall?.[0].options).not.toHaveProperty('captchaToken');
    const withToken = await magicLinkAction(
      PREV,
      makeFormData({ email: 'ana@example.com', captchaToken: 'magic-fresh-token' }),
    );
    expect(withToken.success).toBe('magic_link_sent');
    expect(mocks.signInWithOtp).toHaveBeenLastCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({ captchaToken: 'magic-fresh-token' }),
      }),
    );
  });
});

describe('oauthAction provider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: null });
  });
  afterEach(() => mocks.redirect.mockReset());

  it.each(['github', '', {}, null])('rejects %j before contacting Auth', async (provider) => {
    mockRedirectThrows();

    await expect(oauthAction(provider as never)).rejects.toThrow('NEXT_REDIRECT');

    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/login?error=oauth_failed',
      locale: 'es',
    });
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });

  it.each(['google', 'azure'] as const)('starts sign-in with %s', async (provider) => {
    await oauthAction(provider);
    expect(mocks.signInWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ provider }));
  });
});

describe('OAuth login continuation', () => {
  it('keeps the bookmarked dashboard destination in the OAuth callback', async () => {
    const target = '/es/dashboard/account?tab=security&source=bookmark';
    mocks.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: null });

    await oauthAction('google', target);

    expect(mocks.signInWithOAuth).toHaveBeenLastCalledWith({
      provider: 'google',
      options: {
        redirectTo: `http://localhost:3000/es/auth/callback?next=${encodeURIComponent(target)}`,
      },
    });
  });
});

describe('email OTP verification', () => {
  const code = '01234567';
  const invite = `/es/auth/accept-invitation?token=${'b'.repeat(64)}`;
  const user = { id: 'fixture-user', email: 'ana@example.com' };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.emailOtpEnabled.mockReturnValue(true);
    mocks.readEmailOtpContext.mockResolvedValue({ email: user.email, next: invite, locale: 'es' });
    mocks.adminRpc.mockResolvedValue({ data: 'pending', error: null });
    mocks.verifyOtp.mockResolvedValue({ data: { user, session: {} }, error: null });
    mocks.listFactors.mockResolvedValue({ data: { all: [] } });
  });

  it('rejects direct calls to both code actions when the feature is disabled', async () => {
    mocks.emailOtpEnabled.mockReturnValue(false);
    const fields = makeFormData({ code });
    await expect(verifySignupEmailOtpAction(PREV, fields)).resolves.toEqual({
      error: 'email_otp_unavailable',
    });
    await expect(verifyLoginEmailOtpAction(PREV, fields)).resolves.toEqual({
      error: 'email_otp_unavailable',
    });
    expect(mocks.verifyOtp).not.toHaveBeenCalled();
  });

  it('verifies signup for the server-bound email and finishes the original invitation', async () => {
    await expect(
      verifySignupEmailOtpAction(
        PREV,
        makeFormData({ code, email: 'other@example.com', next: 'https://evil.example' }),
      ),
    ).resolves.toEqual({ documentRedirect: invite });
    expect(mocks.verifyOtp).toHaveBeenCalledWith({
      email: user.email,
      token: code,
      type: 'signup',
    });
    expect(mocks.scheduleWelcomeEmail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ rpc: mocks.rpc }),
      user,
      'es',
    );
  });

  it('verifies login for confirmed accounts using the native login type without a welcome email', async () => {
    mocks.adminRpc.mockResolvedValue({ data: 'confirmed', error: null });
    await expect(verifyLoginEmailOtpAction(PREV, makeFormData({ code }))).resolves.toEqual({
      documentRedirect: invite,
    });
    expect(mocks.verifyOtp).toHaveBeenCalledWith({
      email: user.email,
      token: code,
      type: 'magiclink',
    });
    expect(mocks.scheduleWelcomeEmail).not.toHaveBeenCalled();
  });

  it('keeps the same public acknowledgement for missing and confirmed recipients', async () => {
    const email = makeFormData({ email: user.email });
    mocks.adminRpc
      .mockResolvedValueOnce({ data: 'missing', error: null })
      .mockResolvedValueOnce({ data: 'confirmed', error: null });
    mocks.signInWithOtp.mockResolvedValue({ error: null });
    await expect(magicLinkAction(PREV, email)).resolves.toEqual({ success: 'magic_link_sent' });
    expect(mocks.signInWithOtp).not.toHaveBeenCalled();
    await expect(magicLinkAction(PREV, email)).resolves.toEqual({ success: 'magic_link_sent' });
    expect(mocks.signInWithOtp).toHaveBeenCalledOnce();
  });
});

// ─── forgotPasswordAction ────────────────────────────────────────────────────

describe('forgotPasswordAction', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns fieldErrors for invalid email', async () => {
    const fd = makeFormData({ email: 'x' });
    const result = await forgotPasswordAction(PREV, fd);
    expect(result.fieldErrors?.email).toBeDefined();
  });

  it('sends the reset link with redirect to /auth/confirm → /reset-password', async () => {
    mocks.emailOtpEnabled.mockReturnValue(true);
    mocks.adminRpc.mockResolvedValue({ data: 'confirmed', error: null });
    mocks.resetPasswordForEmail.mockResolvedValue({ error: null });

    const fd = makeFormData({ email: 'ana@example.com' });
    const result = await forgotPasswordAction(PREV, fd);

    expect(result.success).toBe('reset_link_sent');
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith(
      'ana@example.com',
      expect.objectContaining({
        redirectTo: 'http://localhost:3000/es/auth/confirm?next=/es/reset-password',
      }),
    );
  });

  it.each(['captcha_failed', 'over_request_rate_limit'])(
    'reports %s, which Auth checks before looking up the account',
    async (code) => {
      mocks.emailOtpEnabled.mockReturnValue(false);
      mocks.resetPasswordForEmail.mockResolvedValue({ error: { code } });

      const result = await forgotPasswordAction(PREV, makeFormData({ email: 'ana@example.com' }));

      expect(result).toEqual({ error: code });
    },
  );

  it.each(['over_email_send_rate_limit', 'unexpected_failure', undefined])(
    'answers like a missing account when Auth fails with %s',
    async (code) => {
      mocks.emailOtpEnabled.mockReturnValue(false);
      const fd = makeFormData({ email: 'ana@example.com' });
      mocks.resetPasswordForEmail.mockResolvedValueOnce({ error: null });
      const missing = await forgotPasswordAction(PREV, fd);
      mocks.resetPasswordForEmail.mockResolvedValueOnce({ error: { code } });

      expect(await forgotPasswordAction(PREV, fd)).toEqual(missing);
    },
  );

  it('acknowledges recovery requests when email OTP is enabled and the provider rejects delivery', async () => {
    mocks.emailOtpEnabled.mockReturnValue(true);
    mocks.adminRpc.mockResolvedValue({ data: 'confirmed', error: null });
    mocks.resetPasswordForEmail.mockResolvedValue({ error: { code: 'over_request_rate_limit' } });

    await expect(
      forgotPasswordAction(PREV, makeFormData({ email: 'ana@example.com' })),
    ).resolves.toEqual({ success: 'reset_link_sent' });
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledOnce();
  });
});

// ─── updatePasswordAction ────────────────────────────────────────────────────

describe('updatePasswordAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedirectThrows();
  });

  it('returns fieldErrors when passwords do not match', async () => {
    const fd = makeFormData({ password: 'StrongPass1!', confirm_password: 'Different1!x' });
    const result = await updatePasswordAction(PREV, fd);
    expect(result.fieldErrors?.confirm_password).toBeDefined();
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it('returns fieldErrors when password violates the policy even if both match', async () => {
    const fd = makeFormData({ password: 'weak', confirm_password: 'weak' });
    const result = await updatePasswordAction(PREV, fd);
    expect(result.fieldErrors?.password).toBeDefined();
  });

  it('returns the Supabase error code when update fails (e.g. same_password)', async () => {
    mocks.updateUser.mockResolvedValue({ error: { code: 'same_password' } });

    const fd = makeFormData({ password: 'StrongPass1!', confirm_password: 'StrongPass1!' });
    const result = await updatePasswordAction(PREV, fd);

    expect(result.error).toBe('same_password');
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it('redirects to /dashboard on success — session is already established', async () => {
    mocks.updateUser.mockResolvedValue({ error: null });
    mocks.getClaims.mockResolvedValue({ data: null });

    const fd = makeFormData({ password: 'StrongPass1!', confirm_password: 'StrongPass1!' });
    await expect(updatePasswordAction(PREV, fd)).rejects.toThrow('NEXT_REDIRECT');

    expect(mocks.updateUser).toHaveBeenCalledWith({ password: 'StrongPass1!' });
    expect(mocks.redirect).toHaveBeenCalledWith({ href: '/dashboard', locale: 'es' });
  });

  it('uses document navigation for a recovery session that still needs its first organization', async () => {
    mocks.updateUser.mockResolvedValue({ error: null });
    mocks.getClaims.mockResolvedValue({
      data: { claims: { app_metadata: { organization_entry_state: 'pending' } } },
    });

    const fd = makeFormData({ password: 'StrongPass1!', confirm_password: 'StrongPass1!' });
    await expect(updatePasswordAction(PREV, fd)).resolves.toEqual({
      documentRedirect: '/es/dashboard',
    });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});

// ─── resendConfirmationAction ────────────────────────────────────────────────

describe('resendConfirmationAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.emailOtpEnabled.mockReturnValue(false);
  });

  it('returns invalid_email for malformed input', async () => {
    const fd = makeFormData({ email: 'nope' });
    const result = await resendConfirmationAction(PREV, fd);
    expect(result.error).toBe('invalid_email');
    expect(mocks.resend).not.toHaveBeenCalled();
  });

  it.each(['captcha_failed', 'over_request_rate_limit'])(
    'reports %s, which Auth checks before looking up the account',
    async (code) => {
      mocks.resend.mockResolvedValue({ error: { code } });

      const result = await resendConfirmationAction(
        PREV,
        makeFormData({ email: 'ana@example.com' }),
      );

      expect(result).toEqual({ error: code });
    },
  );

  it.each(['over_email_send_rate_limit', 'unexpected_failure', undefined])(
    'answers like a missing account when Auth fails with %s',
    async (code) => {
      const fd = makeFormData({ email: 'ana@example.com' });
      mocks.resend.mockResolvedValueOnce({ error: null });
      const missing = await resendConfirmationAction(PREV, fd);
      mocks.resend.mockResolvedValueOnce({ error: { code } });

      expect(await resendConfirmationAction(PREV, fd)).toEqual(missing);
    },
  );

  it('resends the signup confirmation and reports success', async () => {
    mocks.resend.mockResolvedValue({ error: null });

    const fd = makeFormData({ email: 'ana@example.com' });
    const result = await resendConfirmationAction(PREV, fd);

    expect(result.success).toBe('confirmation_resent');
    expect(mocks.resend).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'signup', email: 'ana@example.com' }),
    );
  });

  it('preserves the invitation URL when resending signup confirmation', async () => {
    mocks.resend.mockResolvedValue({ error: null });
    const next = `/es/auth/accept-invitation?token=${'a'.repeat(64)}`;

    await resendConfirmationAction(PREV, makeFormData({ email: 'ana@example.com', next }));

    expect(mocks.resend).toHaveBeenCalledWith(
      expect.objectContaining({
        options: { emailRedirectTo: expect.stringContaining(`?next=${encodeURIComponent(next)}`) },
      }),
    );
  });
});
