'use server';

import { getLocale } from 'next-intl/server';
import { z } from 'zod';

import { appConfig } from '@/config/app.config';
import { env } from '@/env';
import { redirect } from '@/i18n/routing';
import { captureServer } from '@/lib/analytics/server';
import { invitationReturn } from '@/lib/auth/invitation-return';
import { normalizeAuthPhone, selectMfaOptions, type MfaOption } from '@/lib/auth/phone-mfa';
import {
  clearEmailOtpContext,
  emailOtpEnabled,
  readEmailOtpContext,
  writeEmailOtpContext,
} from '@/lib/auth/email-otp-context';
import { dashboardLoginReturn, safeRedirectPath } from '@/lib/auth/safe-redirect';
import { scheduleWelcomeEmail } from '@/lib/auth/welcome-email';
import { logger } from '@/lib/logger';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient, createStagedClient } from '@/lib/supabase/server';
import { recoverMfa } from '@/lib/auth/recover-mfa';
import {
  emailSchema,
  emailOtpSchema,
  forgotPasswordSchema,
  loginSchema,
  magicLinkSchema,
  mfaRecoverySchema,
  mfaSchema,
  phoneOtpSchema,
  signupSchema,
  updatePasswordSchema,
} from '@/lib/validation/auth';

/**
 * F3-C4: decide the post-auth destination from the session just created,
 * instead of relying on the edge middleware to catch the resulting navigation.
 * redirect() called inside a Server Action does not reliably re-run the
 * middleware for the destination it navigates to, so the middleware's
 * onboarding gate never sees this transition — this is the one place that
 * actually has the freshly-minted claim.
 */
function resolvePostAuthDestination(
  hrefWithoutLocale: string,
  onboardingCompleted: unknown,
): string {
  const needsOnboarding =
    appConfig.features.onboarding &&
    onboardingCompleted === false &&
    !hrefWithoutLocale.startsWith('/auth/accept-invitation?') &&
    !hrefWithoutLocale.startsWith('/dashboard/onboarding');
  return needsOnboarding ? '/dashboard/onboarding' : hrefWithoutLocale;
}

export type AuthActionState = {
  error?: string;
  fieldErrors?: Record<string, string[]>;
  success?: string;
  mfaFactorId?: string;
  mfaOptions?: MfaOption[];
  mfaChallengeId?: string;
  documentRedirect?: string;
  mfaNext?: string;
};

/** Invitation handlers must run as document requests so their redirects and
 * refreshed session cookies reach the browser, outside the action's RSC fetch. */
function finishAuthRedirect(href: string, locale: string): AuthActionState {
  if (href.split(/[?#]/, 1)[0] === '/auth/accept-invitation') {
    return { documentRedirect: `/${locale}${href}` };
  }
  redirect({ href, locale });
  return {};
}

function flattenFieldErrors(
  errors: Record<string, string[] | undefined>,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(errors)) {
    if (value && value.length > 0) result[key] = value;
  }
  return result;
}

export async function signInAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (env.AUTH_MAGIC_LINK_ENABLED === 'true' && !emailOtpEnabled()) {
    return { error: 'magic_link_failed' };
  }
  const parsed = loginSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
  });

  if (!parsed.success) {
    return { fieldErrors: flattenFieldErrors(parsed.error.flatten().fieldErrors) };
  }

  const captchaToken = formData.get('captchaToken') as string | undefined;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    ...parsed.data,
    options: captchaToken ? { captchaToken } : undefined,
  });

  if (error) {
    logger.warn({ action: 'auth.signIn', code: error.code }, 'Sign-in failed');
    return { error: error.code ?? 'invalid_credentials' };
  }

  // Check if MFA is required
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verifiedFactor = factors?.all.find((f) => f.status === 'verified');

  if (verifiedFactor) {
    logger.info({ userId: data.user.id, action: 'auth.signIn.mfa_required' }, 'MFA Required');
    const choices = selectMfaOptions(factors?.all ?? [], appConfig.features.phoneMfa);
    return {
      success: 'mfa_required',
      mfaFactorId: choices[0]?.id ?? verifiedFactor.id,
      ...(appConfig.features.phoneMfa ? { mfaOptions: choices } : {}),
    };
  }

  // Log successful auth for compromise detection (SECURITY_AUDIT F-08)
  if (data.user) {
    logger.info({ userId: data.user.id, action: 'auth.signIn.success' }, 'Sign-in OK');
    await captureServer({
      event: 'login_completed',
      properties: { method: 'password' },
      distinctId: data.user.id,
    });
  }

  const locale = await getLocale();
  const next = safeRedirectPath(formData.get('next') as string | null, locale);
  const hrefWithoutLocale = next.replace(new RegExp(`^/${locale}`), '') || '/dashboard';
  // data.user.app_metadata reflects auth.users directly — the onboarding_completed
  // claim only exists inside the JWT minted by custom_access_token_hook, so it must
  // be read from the freshly-issued token via getClaims(), same as the middleware.
  const { data: claimsData } = await supabase.auth.getClaims();
  const href = resolvePostAuthDestination(
    hrefWithoutLocale,
    (claimsData?.claims.app_metadata?.organization_entry_state ?? 'legacy') === 'legacy' ?
      claimsData?.claims.app_metadata?.onboarding_completed
    : undefined,
  );
  if (
    claimsData?.claims.app_metadata?.organization_entry_state === 'pending' &&
    href.startsWith('/dashboard')
  ) {
    return { documentRedirect: `/${locale}${href}` };
  }
  return finishAuthRedirect(href, locale);
}

export async function requestPhoneMfaChallengeAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (!appConfig.features.phoneMfa) return { error: 'mfa_challenge_failed' };
  const factorId = formData.get('factorId');
  if (typeof factorId !== 'string' || !factorId) return { error: 'mfa_challenge_failed' };
  const supabase = await createClient();
  const { data: factors, error: factorError } = await supabase.auth.mfa.listFactors();
  if (
    factorError ||
    !factors?.all.some(
      (factor) =>
        factor.id === factorId && factor.status === 'verified' && factor.factor_type === 'phone',
    )
  )
    return { error: 'mfa_challenge_failed' };

  const { data, error } = await supabase.auth.mfa.challenge({ factorId, channel: 'sms' });
  if (error || !data?.id) return { error: 'mfa_challenge_failed' };
  return { mfaChallengeId: data.id, mfaFactorId: factorId };
}

export async function readPendingMfaAction(): Promise<AuthActionState> {
  const supabase = await createClient();
  const { data: claims, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError || claims?.claims.aal !== 'aal1') return {};

  const { data: factors, error } = await supabase.auth.mfa.listFactors();
  if (error || !factors) return { error: 'mfa_challenge_failed' };
  const options = selectMfaOptions(factors.all, appConfig.features.phoneMfa);
  const factor = options[0];
  if (!factor) return {};
  return { success: 'mfa_required', mfaFactorId: factor.id, mfaOptions: options };
}

export async function verifyMfaAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = mfaSchema.safeParse({
    code: formData.get('code'),
    factorId: formData.get('factorId'),
  });

  if (!parsed.success) {
    return { fieldErrors: flattenFieldErrors(parsed.error.flatten().fieldErrors) };
  }

  const supabase = await createClient();

  const submittedChallenge = formData.get('challengeId');
  const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors();
  const factor = factors?.all.find((item) => item.id === parsed.data.factorId);
  if (factorsError || !factor || factor.status !== 'verified')
    return { error: 'mfa_challenge_failed' };

  let challengeId: string;
  if (factor.factor_type === 'phone') {
    if (
      !appConfig.features.phoneMfa ||
      typeof submittedChallenge !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(submittedChallenge)
    )
      return { error: 'mfa_challenge_failed' };
    challengeId = submittedChallenge;
  } else {
    if (submittedChallenge || (factor.factor_type && factor.factor_type !== 'totp'))
      return { error: 'mfa_challenge_failed' };
    const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({
      factorId: parsed.data.factorId,
    });
    if (challengeError || !challengeData?.id) return { error: 'mfa_challenge_failed' };
    challengeId = challengeData.id;
  }

  const { error: verifyError } = await supabase.auth.mfa.verify({
    factorId: parsed.data.factorId,
    challengeId,
    code: parsed.data.code,
  });

  if (verifyError) {
    return { error: 'invalid_mfa_code' };
  }

  logger.info({ action: 'auth.mfa.success' }, 'MFA Challenge Verified');

  const locale = await getLocale();
  // Same as signInAction: onboarding_completed only lives in the JWT the hook
  // mints, not in the user object returned by the verify call.
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = claimsData?.claims.sub;
  if (userId) {
    await captureServer({ event: 'mfa_challenge_completed', properties: {}, distinctId: userId });
    // login_completed fires here (not in signInAction) for MFA-gated
    // sign-ins — the session isn't actually usable until this step passes.
    await captureServer({
      event: 'login_completed',
      properties: { method: 'password' },
      distinctId: userId,
    });
  }
  const next = safeRedirectPath(formData.get('next') as string | null, locale);
  const hrefWithoutLocale = next.replace(new RegExp(`^/${locale}`), '') || '/dashboard';
  const href = resolvePostAuthDestination(
    hrefWithoutLocale,
    (claimsData?.claims.app_metadata?.organization_entry_state ?? 'legacy') === 'legacy' ?
      claimsData?.claims.app_metadata?.onboarding_completed
    : undefined,
  );
  if (
    claimsData?.claims.app_metadata?.organization_entry_state === 'pending' &&
    href.startsWith('/dashboard')
  ) {
    return { documentRedirect: `/${locale}${href}` };
  }
  return finishAuthRedirect(href, locale);
}

export async function signUpAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = signupSchema.safeParse({
    first_name: formData.get('first_name'),
    last_name: formData.get('last_name'),
    email: formData.get('email'),
    password: formData.get('password'),
  });

  if (!parsed.success) {
    return { fieldErrors: flattenFieldErrors(parsed.error.flatten().fieldErrors) };
  }

  const { first_name, last_name, email, password } = parsed.data;
  const captchaToken = formData.get('captchaToken') as string | undefined;
  const supabase = await createClient();
  const locale = await getLocale();
  const invite = invitationReturn(formData.get('next'), locale);
  const next = invite ? encodeURIComponent(invite) : `/${locale}/dashboard`;

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      // Keys must match what private.handle_new_user() reads from raw_user_meta_data.
      data: { given_name: first_name, family_name: last_name, app_locale: locale },
      emailRedirectTo: `${env.SITE_URL}/${locale}/auth/confirm?next=${next}`,
      ...(captchaToken ? { captchaToken } : {}),
    },
  });

  if (error) {
    // Anti-enumeration: treat existing-email the same as success to prevent user discovery.
    // No new account was created here, so no signup_completed/account_created capture.
    if (error.code === 'user_already_exists' || error.code === 'email_exists') {
      await rememberSignupEmailOtp(locale, email, invite);
      logger.info(
        { action: 'auth.signUp' },
        'signup_attempt_existing_email — returning generic confirmation',
      );
      redirect({
        href: `/signup/confirmation?email=${encodeURIComponent(email)}${invite ? `&next=${encodeURIComponent(invite)}` : ''}`,
        locale,
      });
    }
    logger.warn({ action: 'auth.signUp', code: error.code }, 'Sign-up failed');
    return { error: error.code ?? 'signup_failed' };
  }

  if (data.user) {
    await captureServer({
      event: 'signup_completed',
      properties: { method: 'password' },
      distinctId: data.user.id,
    });
    // The DB trigger provisions the personal account synchronously within
    // the same signUp() transaction — it already exists by the time we're here.
    await captureServer({
      event: 'account_created',
      properties: { account_type: 'personal' },
      distinctId: data.user.id,
    });
  }

  await rememberSignupEmailOtp(locale, email, invite);
  redirect({
    href: `/signup/confirmation?email=${encodeURIComponent(email)}${invite ? `&next=${encodeURIComponent(invite)}` : ''}`,
    locale,
  });
  return {};
}

async function rememberSignupEmailOtp(locale: string, email: string, invite: string | null) {
  await writeEmailOtpContext('signup', {
    email,
    next: invite ?? `/${locale}/dashboard`,
    locale,
  });
}

// Auth checks these before it looks up the address; any other failure may depend on the account.
const ACCOUNT_INDEPENDENT_ERRORS = new Set(['captcha_failed', 'over_request_rate_limit']);

function accountIndependentError(code: string | undefined): AuthActionState | null {
  return code && ACCOUNT_INDEPENDENT_ERRORS.has(code) ? { error: code } : null;
}

/**
 * Discards the PKCE cookies Supabase stores before it contacts Auth: only registered
 * addresses would set them, and the app's links carry a `token_hash` instead.
 */
async function emailRequestClient() {
  const { supabase } = await createStagedClient();
  return supabase;
}

async function lookupEmailAuthState(email: string) {
  const { data, error } = await createAdminClient().rpc('email_auth_recipient_state', {
    p_email: email,
  });
  if (error) {
    logger.warn(
      { action: 'auth.emailRecipientState', code: error.code },
      'Auth recipient lookup failed',
    );
    return 'unavailable';
  }
  return data;
}

export async function magicLinkAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const otpEnabled = emailOtpEnabled();
  if (!otpEnabled && env.AUTH_MAGIC_LINK_ENABLED === 'false') return { error: 'magic_link_failed' };
  const parsed = magicLinkSchema.safeParse({ email: formData.get('email') });

  if (!parsed.success) {
    return { fieldErrors: flattenFieldErrors(parsed.error.flatten().fieldErrors) };
  }

  const captchaToken = formData.get('captchaToken') as string | undefined;
  const locale = await getLocale();
  const requestedNext = formData.get('next');
  const invite = invitationReturn(requestedNext, locale);
  const next = invite ? encodeURIComponent(invite) : `/${locale}/dashboard`;
  if (otpEnabled) {
    await writeEmailOtpContext('login', {
      email: parsed.data.email,
      locale,
      next: invite ?? dashboardLoginReturn(requestedNext, locale) ?? `/${locale}/dashboard`,
    });
  }
  const recipient = await lookupEmailAuthState(parsed.data.email);
  if (recipient !== 'pending' && recipient !== 'confirmed') return { success: 'magic_link_sent' };

  const supabase = await emailRequestClient();
  const emailRedirectTo = `${env.SITE_URL}/${locale}/auth/confirm?next=${next}`;
  const { error } =
    recipient === 'pending' ?
      await supabase.auth.resend({
        type: 'signup',
        email: parsed.data.email,
        options: { emailRedirectTo },
      })
    : await supabase.auth.signInWithOtp({
        email: parsed.data.email,
        options: {
          shouldCreateUser: false,
          emailRedirectTo,
          ...(captchaToken ? { captchaToken } : {}),
        },
      });

  // Only registered addresses reach Auth, so any error here would reveal the account.
  if (error) logger.warn({ action: 'auth.magicLink', code: error.code }, 'Magic link failed');

  return { success: 'magic_link_sent' };
}

async function verifyEmailOtp(
  surface: 'signup' | 'login',
  formData: FormData,
): Promise<AuthActionState> {
  if (!emailOtpEnabled()) return { error: 'email_otp_unavailable' };
  const parsed = emailOtpSchema.safeParse(formData.get('code'));
  const context = await readEmailOtpContext(surface);
  if (!parsed.success || !context) return { error: 'invalid_email_otp' };

  const state = await lookupEmailAuthState(context.email);
  if (state !== 'pending' && (surface === 'signup' || state !== 'confirmed'))
    return { error: 'invalid_email_otp' };

  const type = state === 'pending' ? 'signup' : 'magiclink';
  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({
    email: context.email,
    token: parsed.data,
    type,
  });
  if (error || !data.user || !data.session) return { error: 'invalid_email_otp' };

  await clearEmailOtpContext(surface);
  if (type === 'signup') await scheduleWelcomeEmail(supabase, data.user, context.locale);
  const next = safeRedirectPath(context.next, context.locale);
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const factor = factors?.all.find((item) => item.status === 'verified');
  if (factor && surface === 'login') {
    const choices = selectMfaOptions(factors?.all ?? [], appConfig.features.phoneMfa);
    return {
      success: 'mfa_required',
      mfaFactorId: choices[0]?.id ?? factor.id,
      mfaNext: next,
      ...(appConfig.features.phoneMfa ? { mfaOptions: choices } : {}),
    };
  }

  return { documentRedirect: next };
}

export async function verifySignupEmailOtpAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  return verifyEmailOtp('signup', formData);
}

export async function verifyLoginEmailOtpAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  return verifyEmailOtp('login', formData);
}

async function lookupPhoneAuthRecipient(phone: string) {
  const { data, error } = await createAdminClient().rpc('phone_auth_recipient', { p_phone: phone });
  if (error) {
    logger.warn(
      { action: 'auth.phoneOtp.lookup', code: error.code },
      'Phone sign-in eligibility lookup failed',
    );
    return null;
  }
  return data;
}

export async function requestPhoneOtpAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (!appConfig.features.phoneOtp) return { error: 'phone_otp_unavailable' };
  const phone = normalizeAuthPhone(formData.get('phone'));
  if (!phone) return { error: 'invalid_phone' };

  try {
    if (await lookupPhoneAuthRecipient(phone)) {
      const captcha = formData.get('captchaToken');
      const supabase = await createClient();
      const { error } = await supabase.auth.signInWithOtp({
        phone,
        options: {
          channel: 'sms',
          shouldCreateUser: false,
          captchaToken: typeof captcha === 'string' && captcha ? captcha : undefined,
        },
      });
      if (error)
        logger.warn(
          { action: 'auth.phoneOtp.send', code: error.code },
          'Phone code request failed',
        );
    }
  } catch {
    logger.warn({ action: 'auth.phoneOtp.request' }, 'Phone code request failed unexpectedly');
  }
  return { success: 'phone_otp_sent' };
}

export async function verifyPhoneOtpAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  if (!appConfig.features.phoneOtp) return { error: 'phone_otp_unavailable' };
  const phone = normalizeAuthPhone(formData.get('phone'));
  const token = phoneOtpSchema.safeParse(formData.get('code'));
  if (!phone || !token.success) return { error: 'invalid_phone_otp' };
  const expectedUser = await lookupPhoneAuthRecipient(phone);
  if (!expectedUser) return { error: 'invalid_phone_otp' };

  const { supabase, commitSession } = await createStagedClient();
  const { data, error } = await supabase.auth.verifyOtp({ phone, token: token.data, type: 'sms' });
  if (
    error ||
    !data.session ||
    data.user?.id !== expectedUser ||
    !data.user.email_confirmed_at ||
    !data.user.phone_confirmed_at ||
    (await lookupPhoneAuthRecipient(phone)) !== expectedUser
  )
    return { error: 'invalid_phone_otp' };

  const { data: factors, error: factorError } = await supabase.auth.mfa.listFactors();
  if (factorError || !factors) return { error: 'phone_otp_unavailable' };
  const next = safeRedirectPath(formData.get('next') as string | null, await getLocale());
  const verified = factors.all.find(({ status }) => status === 'verified');
  if (verified) {
    const choices = selectMfaOptions(factors.all, appConfig.features.phoneMfa);
    await commitSession();
    return {
      success: 'mfa_required',
      mfaFactorId: choices[0]?.id ?? verified.id,
      mfaNext: next,
      ...(appConfig.features.phoneMfa ? { mfaOptions: choices } : {}),
    };
  }

  await commitSession();
  return { documentRedirect: next };
}

export async function forgotPasswordAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = forgotPasswordSchema.safeParse({ email: formData.get('email') });

  if (!parsed.success) {
    return { fieldErrors: flattenFieldErrors(parsed.error.flatten().fieldErrors) };
  }

  const otpEnabled = emailOtpEnabled();
  // GoTrue can confirm a pending signup when it verifies a recovery link.
  if (otpEnabled && (await lookupEmailAuthState(parsed.data.email)) !== 'confirmed') {
    return { success: 'reset_link_sent' };
  }

  const captchaToken = formData.get('captchaToken') as string | undefined;
  const supabase = await emailRequestClient();
  const locale = await getLocale();

  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${env.SITE_URL}/${locale}/auth/confirm?next=/${locale}/reset-password`,
    ...(captchaToken ? { captchaToken } : {}),
  });

  if (error) {
    logger.warn({ action: 'auth.forgotPassword', code: error.code }, 'Password reset failed');
    const reported = otpEnabled ? null : accountIndependentError(error.code);
    if (reported) return reported;
  }

  return { success: 'reset_link_sent' };
}

export async function updatePasswordAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = updatePasswordSchema.safeParse({
    password: formData.get('password'),
    confirm_password: formData.get('confirm_password'),
  });

  if (!parsed.success) {
    return { fieldErrors: flattenFieldErrors(parsed.error.flatten().fieldErrors) };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });

  if (error) {
    logger.warn({ action: 'auth.updatePassword', code: error.code }, 'Update password failed');
    return { error: error.code ?? 'update_password_failed' };
  }

  const locale = await getLocale();
  const { data: claimsData } = await supabase.auth.getClaims();
  if (claimsData?.claims.app_metadata?.organization_entry_state === 'pending') {
    return { documentRedirect: `/${locale}/dashboard` };
  }
  redirect({ href: '/dashboard', locale });
  return {};
}

export async function resendConfirmationAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = emailSchema.safeParse(formData.get('email'));
  if (!parsed.success) return { error: 'invalid_email' };
  const email = parsed.data;

  const supabase = await emailRequestClient();
  const locale = await getLocale();
  const invite = invitationReturn(formData.get('next'), locale);
  const next = invite ? encodeURIComponent(invite) : `/${locale}/dashboard`;

  const { error } = await supabase.auth.resend({
    type: 'signup',
    email,
    options: {
      emailRedirectTo: `${env.SITE_URL}/${locale}/auth/confirm?next=${next}`,
    },
  });

  if (error) {
    logger.warn({ action: 'auth.resend', code: error.code }, 'Resend failed');
    const reported = emailOtpEnabled() ? null : accountIndependentError(error.code);
    if (reported) return reported;
  }

  await rememberSignupEmailOtp(locale, email, invite);
  return { success: 'confirmation_resent' };
}

export async function verifyRecoveryAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = mfaRecoverySchema.safeParse({ code: formData.get('code') });

  if (!parsed.success) {
    return {
      fieldErrors: flattenFieldErrors(parsed.error.flatten().fieldErrors),
    };
  }

  const result = await recoverMfa(parsed.data.code);
  if (result === 'invalid') return { error: 'recovery_invalid' };
  if (result === 'retry') return { error: 'recovery_retry' };

  const locale = await getLocale();
  const next = safeRedirectPath(formData.get('next') as string | null, locale);
  const target =
    next !== `/${locale}/dashboard` ? next : `/${locale}/dashboard/account?tab=security`;
  // A document navigation discards the old MFA challenge state after revocation.
  return { documentRedirect: `/${locale}/login?recovered=1&next=${encodeURIComponent(target)}` };
}

const oauthProviderSchema = z.enum(['google', 'azure']);

export async function oauthAction(
  provider: z.infer<typeof oauthProviderSchema>,
  returnTo?: string,
): Promise<void> {
  const locale = await getLocale();
  if (!oauthProviderSchema.safeParse(provider).success) {
    logger.warn({ action: 'auth.oauth' }, 'OAuth provider rejected');
    redirect({ href: '/login?error=oauth_failed', locale });
  }
  const supabase = await createClient();
  const next =
    invitationReturn(returnTo, locale) ??
    dashboardLoginReturn(returnTo, locale) ??
    `/${locale}/dashboard`;
  const callback = new URL(`/${locale}/auth/callback`, env.SITE_URL);
  callback.searchParams.set('next', next);

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: callback.toString(),
    },
  });

  if (error) {
    logger.warn({ action: 'auth.oauth', provider, code: error.code }, 'OAuth start failed');
    redirect({ href: '/login?error=oauth_failed', locale });
  }

  // Supabase returns an absolute URL to their OAuth authorize endpoint.
  // Type cast needed because next-intl redirect() is typed for relative paths only.
  if (data.url) redirect({ href: data.url as '/', locale });
}
