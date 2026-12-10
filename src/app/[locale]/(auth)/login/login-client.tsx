'use client';
import React, { useActionState, useEffect, useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import Image from 'next/image';
import { KeyRound, Lock, Mail, WandSparkles } from 'lucide-react';

import { env } from '@/env';
import { CaptchaField } from '@/components/auth/captcha-field';
import { EmailOtpFields } from '@/components/auth/email-otp-fields';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Link } from '@/i18n/routing';
import { safeRedirectPath } from '@/lib/auth/safe-redirect';
import { invitationReturn } from '@/lib/auth/invitation-return';
import { signInWithPasskeyAndCheckMfa } from '@/lib/auth/passkey-login';
import type { MfaOption } from '@/lib/auth/phone-mfa';
import { getPasskeyClient } from '@/lib/supabase/passkey-client';

import type { AuthActionState } from '../actions';
import {
  magicLinkAction,
  oauthAction,
  readPendingMfaAction,
  signInAction,
  verifyLoginEmailOtpAction,
  requestPhoneMfaChallengeAction,
  requestPhoneOtpAction,
  verifyPhoneOtpAction,
  verifyMfaAction,
  verifyRecoveryAction,
} from '../actions';

const initialState: AuthActionState = {};

export function LoginClient({
  emailOtpEnabled,
  magicLinkEnabled = false,
  passkeysEnabled = false,
  samlEnabled = false,
  phoneMfaEnabled = false,
  phoneOtpEnabled = false,
}: {
  emailOtpEnabled: boolean;
  magicLinkEnabled?: boolean;
  passkeysEnabled?: boolean;
  samlEnabled?: boolean;
  phoneMfaEnabled?: boolean;
  phoneOtpEnabled?: boolean;
}) {
  const t = useTranslations('Auth');
  const locale = useLocale();
  const searchParams = useSearchParams();
  const resumeMfa = searchParams.get('mfa') === 'required';
  const [resumedMfa, setResumedMfa] = useState<AuthActionState>();
  useEffect(() => {
    if (!resumeMfa) return;
    let active = true;
    void readPendingMfaAction().then(
      (state) => {
        if (active) setResumedMfa(state);
      },
      () => {
        if (active) setResumedMfa({ error: 'mfa_challenge_failed' });
      },
    );
    return () => {
      active = false;
    };
  }, [resumeMfa]);
  const next = safeRedirectPath(searchParams.get('next'), locale);
  const invite = invitationReturn(next, locale);
  const [email, setEmail] = useState('');
  const [emailStep, setEmailStep] = useState<'email' | 'code' | 'password'>('email');
  const magicLinkOnly = !emailOtpEnabled && magicLinkEnabled;
  const [signInState, signInForm, signInPending] = useActionState(signInAction, initialState);
  const [mfaState, mfaForm, mfaPending] = useActionState(verifyMfaAction, initialState);
  const [prevSignInState, setPrevSignInState] = useState(signInState);
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const [captchaReady, setCaptchaReady] = useState(!env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  if (prevSignInState !== signInState) {
    setPrevSignInState(signInState);
    setCaptchaResetKey((k) => k + 1);
    setCaptchaReady(false);
  }
  const [recoveryState, recoveryForm, recoveryPending] = useActionState(
    verifyRecoveryAction,
    initialState,
  );
  const [magicState, magicForm, magicPending] = useActionState(magicLinkAction, initialState);
  const [otpState, otpForm, otpPending] = useActionState(verifyLoginEmailOtpAction, initialState);
  const [prevMagicState, setPrevMagicState] = useState(magicState);
  const [magicCaptchaResetKey, setMagicCaptchaResetKey] = useState(0);
  const [magicCaptchaReady, setMagicCaptchaReady] = useState(!env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  if (prevMagicState !== magicState) {
    setPrevMagicState(magicState);
    if ((emailOtpEnabled || magicLinkOnly) && magicState.success === 'magic_link_sent') {
      setEmailStep('code');
    }
    setMagicCaptchaResetKey((key) => key + 1);
    setMagicCaptchaReady(!env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  }
  const [oauthPending, startOAuth] = useTransition();
  const [passkeyPending, startPasskey] = useTransition();
  const [passkeyFactor, setPasskeyFactor] = useState<string>();
  const [passkeyFactors, setPasskeyFactors] = useState<MfaOption[]>();
  const [selectedFactor, setSelectedFactor] = useState<string>();
  const [smsState, smsAction, smsPending] = useActionState(
    requestPhoneMfaChallengeAction,
    initialState,
  );
  const [passkeyError, setPasskeyError] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [showPhone, setShowPhone] = useState(false);
  const [phone, setPhone] = useState('');
  const [submittedPhone, setSubmittedPhone] = useState('');
  const [phoneSend, sendPhone, phoneSendPending] = useActionState(
    requestPhoneOtpAction,
    initialState,
  );
  const [phoneVerify, verifyPhone, phoneVerifyPending] = useActionState(
    verifyPhoneOtpAction,
    initialState,
  );
  const [prevPhoneSend, setPrevPhoneSend] = useState(phoneSend);
  const [phoneCaptchaKey, setPhoneCaptchaKey] = useState(0);
  const [phoneCaptchaReady, setPhoneCaptchaReady] = useState(!env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  if (prevPhoneSend !== phoneSend) {
    setPrevPhoneSend(phoneSend);
    setPhoneCaptchaKey((key) => key + 1);
    setPhoneCaptchaReady(!env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  }
  const documentRedirect =
    signInState.documentRedirect ??
    mfaState.documentRedirect ??
    recoveryState.documentRedirect ??
    otpState.documentRedirect ??
    phoneVerify.documentRedirect;
  useEffect(() => {
    if (documentRedirect) window.location.assign(safeRedirectPath(documentRedirect, locale));
  }, [documentRedirect, locale]);

  const isMfaRequired =
    Boolean(passkeyFactor) ||
    signInState.success === 'mfa_required' ||
    otpState.success === 'mfa_required' ||
    phoneVerify.success === 'mfa_required' ||
    (resumeMfa && resumedMfa?.success === 'mfa_required');
  const mfaOptions =
    passkeyFactors ??
    phoneVerify.mfaOptions ??
    otpState.mfaOptions ??
    signInState.mfaOptions ??
    (resumeMfa ? resumedMfa?.mfaOptions : undefined) ??
    [];
  const activeFactor = mfaOptions.find(({ id }) => id === selectedFactor) ?? mfaOptions[0];
  const mfaFactorId =
    activeFactor?.id ??
    passkeyFactor ??
    phoneVerify.mfaFactorId ??
    otpState.mfaFactorId ??
    signInState.mfaFactorId ??
    (resumeMfa ? resumedMfa?.mfaFactorId : undefined);
  const phoneFactor = phoneMfaEnabled && activeFactor?.kind === 'phone';
  const challengeId = smsState.mfaFactorId === mfaFactorId ? smsState.mfaChallengeId : undefined;
  const mfaNext = phoneVerify.mfaNext ?? otpState.mfaNext ?? next;

  const signInError =
    signInState.error ?
      t(`errors.${signInState.error}` as 'errors.generic', { default: t('errors.generic') })
    : null;
  const mfaError =
    mfaState.error ?
      t(`errors.${mfaState.error}` as 'errors.generic', { default: t('errors.generic') })
    : null;
  const recoveryError =
    recoveryState.error ?
      t(`errors.${recoveryState.error}` as 'errors.generic', { default: t('errors.generic') })
    : null;
  const magicError =
    magicState.error ?
      t(`errors.${magicState.error}` as 'errors.generic', { default: t('errors.generic') })
    : null;
  const magicSuccess =
    magicState.success === 'magic_link_sent' ?
      t(emailOtpEnabled ? 'email_otp_sent' : 'magic_link_sent')
    : null;

  function startPasskeySignIn() {
    setPasskeyError(false);
    startPasskey(async () => {
      if (!window.isSecureContext || !window.PublicKeyCredential) {
        setPasskeyError(true);
        return;
      }
      try {
        const result = await signInWithPasskeyAndCheckMfa(getPasskeyClient().auth, phoneMfaEnabled);
        if (result.status === 'mfa') {
          setPasskeyFactor(result.factorId);
          setPasskeyFactors(result.options);
        } else if (result.status === 'signedIn') window.location.assign(next);
        else setPasskeyError(true);
      } catch {
        setPasskeyError(true);
      }
    });
  }

  if (isMfaRequired) {
    return (
      <div className="w-full">
        <div className="mb-8">
          <h1 className="text-foreground mb-2 text-[36px] leading-none font-bold tracking-tight">
            {showRecovery ? t('recovery_login_title') : t('mfa_login_title')}
          </h1>
          <p className="text-muted-foreground text-sm">
            {showRecovery ?
              t('recovery_login_desc')
            : t(phoneFactor ? 'mfa_phone_desc' : 'mfa_login_desc')}
          </p>
        </div>

        {!showRecovery && mfaOptions.length > 1 && (
          <fieldset className="mb-4 flex flex-wrap gap-2">
            <legend className="text-sm">{t('mfa_method')}</legend>
            {mfaOptions.map(({ id, kind }) => (
              <Button
                key={id}
                type="button"
                variant={id === mfaFactorId ? 'default' : 'outline'}
                aria-pressed={id === mfaFactorId}
                onClick={() => setSelectedFactor(id)}>
                {t(kind === 'phone' ? 'mfa_phone' : 'mfa_authenticator')}
              </Button>
            ))}
          </fieldset>
        )}
        {!showRecovery && phoneFactor && (
          <form action={smsAction} className="mb-4">
            <input type="hidden" name="factorId" value={mfaFactorId} />
            <Button type="submit" variant="outline" disabled={smsPending}>
              {t(challengeId ? 'mfa_resend_sms' : 'mfa_send_sms')}
            </Button>
            {smsState.error && (
              <p role="alert" className="text-destructive text-sm">
                {t('errors.mfa_challenge_failed')}
              </p>
            )}
          </form>
        )}
        {!showRecovery ?
          <form action={mfaForm} className="space-y-6">
            <input type="hidden" name="next" value={mfaNext} readOnly />
            <input type="hidden" name="factorId" value={mfaFactorId} />
            {phoneFactor && challengeId && (
              <input type="hidden" name="challengeId" value={challengeId} />
            )}
            <div className="space-y-2">
              <Label className="text-foreground block text-sm font-semibold" htmlFor="code">
                {t('mfa_login_label')}
              </Label>
              <Input
                key={phoneFactor ? (challengeId ?? mfaFactorId) : mfaFactorId}
                id="code"
                name="code"
                placeholder="000000"
                required
                className="bg-surface-2 border-border h-16 rounded-md text-center font-mono text-3xl tracking-[0.3em]"
                autoFocus // eslint-disable-line jsx-a11y/no-autofocus -- sole-purpose OTP step; focus is expected
                maxLength={6}
                inputMode="numeric"
                autoComplete="one-time-code"
                disabled={phoneFactor && !challengeId}
              />
            </div>

            {mfaError && (
              <p
                role="alert"
                className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-center text-sm">
                {mfaError}
              </p>
            )}

            <Button
              type="submit"
              disabled={mfaPending || (phoneFactor && !challengeId)}
              className="h-11 w-full">
              {t('mfa_login_verify')}
            </Button>

            <button
              type="button"
              onClick={() => setShowRecovery(true)}
              className="text-muted-foreground hover:text-primary w-full text-center text-sm font-medium transition-colors">
              {t('recovery_use_instead')}
            </button>

            <button
              type="button"
              onClick={() => window.location.reload()}
              className="text-muted-foreground hover:text-primary w-full text-center text-sm font-medium transition-colors">
              {t('mfa_login_back')}
            </button>
          </form>
        : <form action={recoveryForm} className="space-y-6">
            <input type="hidden" name="next" value={mfaNext} readOnly />
            <div className="space-y-2">
              <Label
                className="text-foreground block text-sm font-semibold"
                htmlFor="recovery-code">
                {t('recovery_login_label')}
              </Label>
              <Input
                id="recovery-code"
                name="code"
                placeholder="XXXX-XXXX"
                required
                className="bg-surface-2 border-border h-16 rounded-md text-center font-mono text-2xl tracking-widest uppercase"
                autoFocus // eslint-disable-line jsx-a11y/no-autofocus -- sole-purpose recovery step
                maxLength={9}
              />
            </div>

            {recoveryError && (
              <p
                role="alert"
                className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-center text-sm">
                {recoveryError}
              </p>
            )}

            <Button type="submit" disabled={recoveryPending} className="h-11 w-full">
              {t('recovery_login_verify')}
            </Button>

            <button
              type="button"
              onClick={() => setShowRecovery(false)}
              className="text-muted-foreground hover:text-primary w-full text-center text-sm font-medium transition-colors">
              {t(phoneFactor ? 'mfa_phone' : 'recovery_use_totp_instead')}
            </button>
          </form>
        }
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="mb-8">
        <span className="eyebrow text-muted-foreground">{t('sign_in')}</span>
        <h1 className="text-foreground mt-2 text-[36px] leading-none font-bold tracking-tight">
          {t(
            magicLinkOnly && emailStep === 'code' ? 'magic_link_check_email'
            : emailOtpEnabled && emailStep === 'code' ? 'email_otp_label'
            : emailOtpEnabled && emailStep === 'password' ? 'email_otp_use_password'
            : 'login_title',
          )}
        </h1>
        {!magicLinkOnly && (!emailOtpEnabled || emailStep === 'email') && (
          <p className="text-muted-foreground mt-2 text-sm">
            {t(emailOtpEnabled ? 'email' : 'login_desc')}
          </p>
        )}
      </div>

      {emailOtpEnabled && searchParams.get('error') === 'signup_code_required' && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('signup_code_required')}
        </p>
      )}
      {resumeMfa && resumedMfa?.error && (
        <p role="alert" className="text-destructive mb-3 text-sm">
          {t('errors.mfa_challenge_failed')}
        </p>
      )}
      {!magicLinkOnly && (!emailOtpEnabled || emailStep === 'password') && (
        <form action={signInForm} className="space-y-5" noValidate>
          {searchParams.get('recovered') === '1' && (
            <p role="status" className="text-muted-foreground text-sm">
              {t('recovery_completed')}
            </p>
          )}
          <input type="hidden" name="next" value={next} readOnly />
          <div className="space-y-1.5">
            <Label className="text-foreground block text-sm font-semibold" htmlFor="email">
              {t('email')}
            </Label>
            <div className="relative">
              <Mail
                className="text-muted-foreground absolute top-1/2 left-3 size-3.75 -translate-y-1/2"
                strokeWidth={1.5}
              />
              <Input
                className="h-11 pl-10"
                id="email"
                name="email"
                placeholder="name@company.com"
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-describedby={signInState.fieldErrors?.email ? 'email-error' : undefined}
                aria-invalid={!!signInState.fieldErrors?.email}
              />
            </div>
            {signInState.fieldErrors?.email && (
              <p
                id="email-error"
                className="bg-destructive/10 text-destructive mt-1.5 rounded-md px-3 py-2 text-xs font-medium">
                {t(`errors.${signInState.fieldErrors.email[0] ?? ''}` as 'errors.generic', {
                  default: signInState.fieldErrors.email[0] ?? '',
                })}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-foreground block text-sm font-semibold" htmlFor="password">
                {t('password')}
              </Label>
              <Link
                className="text-primary hover:text-primary/80 text-xs font-semibold transition-colors"
                href="/forgot-password">
                {t('forgot_password')}
              </Link>
            </div>
            <div className="relative">
              <Lock
                className="text-muted-foreground absolute top-1/2 left-3 size-3.75 -translate-y-1/2"
                strokeWidth={1.5}
              />
              <Input
                className="h-11 pl-10"
                id="password"
                name="password"
                placeholder="••••••••"
                required
                type="password"
                aria-describedby={signInState.fieldErrors?.password ? 'password-error' : undefined}
                aria-invalid={!!signInState.fieldErrors?.password}
              />
            </div>
            {signInState.fieldErrors?.password && (
              <p
                id="password-error"
                className="bg-destructive/10 text-destructive mt-1.5 rounded-md px-3 py-2 text-xs font-medium">
                {t(`errors.${signInState.fieldErrors.password[0] ?? ''}` as 'errors.generic', {
                  default: signInState.fieldErrors.password[0] ?? '',
                })}
              </p>
            )}
          </div>

          {signInError && (
            <p
              role="alert"
              className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-sm font-medium">
              {signInError}
            </p>
          )}

          <CaptchaField resetKey={captchaResetKey} onReadyChange={setCaptchaReady} />
          <Button
            type="submit"
            disabled={signInPending || passkeyPending || !captchaReady}
            className="h-11 w-full">
            {t('sign_in')}
          </Button>
        </form>
      )}

      {emailOtpEnabled && emailStep === 'code' && (
        <form action={otpForm} className="space-y-3">
          <p role="status" className="text-muted-foreground text-sm">
            {magicSuccess}
          </p>
          <EmailOtpFields pending={otpPending} error={otpState.error} />
        </form>
      )}
      {(emailOtpEnabled ? emailStep !== 'password' : magicLinkEnabled) && (
        <form action={magicForm} className="mt-3 space-y-3">
          {(emailOtpEnabled || magicLinkOnly) && emailStep === 'email' ?
            <div className="space-y-1.5">
              <Label htmlFor="otp-email">{t('email')}</Label>
              <Input
                id="otp-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
          : <input type="hidden" name="email" value={email} readOnly />}
          {invite && <input type="hidden" name="next" value={invite} />}
          <CaptchaField resetKey={magicCaptchaResetKey} onReadyChange={setMagicCaptchaReady} />
          <Button
            variant={emailStep === 'email' ? 'default' : 'outline'}
            className="h-11 w-full gap-2"
            type="submit"
            disabled={magicPending || passkeyPending || !email || !magicCaptchaReady}>
            {!emailOtpEnabled && <WandSparkles size={14} strokeWidth={1.5} />}
            {t(
              emailStep === 'code' ? 'resend_email'
              : emailOtpEnabled ? 'email_otp_continue'
              : 'magic_link',
            )}
          </Button>
          {magicError && (
            <p
              role="alert"
              className="bg-destructive/10 text-destructive mt-1.5 rounded-md px-3 py-2 text-xs font-medium">
              {magicError}
            </p>
          )}
          {magicLinkOnly && emailStep === 'code' && magicSuccess && (
            <p role="status" className="text-primary mt-1 text-xs">
              {magicSuccess}
            </p>
          )}
        </form>
      )}
      {emailOtpEnabled && (
        <Button
          type="button"
          className="mt-3 h-11 w-full bg-(--color-cobalt) text-white hover:bg-(--color-cobalt-deep)"
          disabled={magicPending || otpPending || signInPending}
          onClick={() => setEmailStep(emailStep === 'password' ? 'email' : 'password')}>
          {t(emailStep === 'password' ? 'email_otp_send' : 'email_otp_use_password')}
        </Button>
      )}
      {emailOtpEnabled && emailStep === 'code' && magicLinkEnabled && (
        <details className="border-border mt-3 rounded-md border px-4 py-3 text-sm">
          <summary className="text-foreground cursor-pointer font-medium">
            {t('email_otp_use_magic_link')}
          </summary>
          <p className="text-muted-foreground mt-2">{t('email_otp_magic_link_help')}</p>
        </details>
      )}
      {(emailOtpEnabled || magicLinkOnly) && emailStep === 'code' && (
        <Button
          type="button"
          variant="ghost"
          className="w-full"
          disabled={magicPending || otpPending}
          onClick={() => setEmailStep('email')}>
          {t('back_to_login')}
        </Button>
      )}
      {!magicLinkOnly && (!emailOtpEnabled || emailStep === 'email') && (
        <>
          {phoneOtpEnabled && (
            <div className="mt-3 space-y-3">
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full"
                aria-expanded={showPhone}
                onClick={() => setShowPhone(!showPhone)}>
                {t('phone_otp_sign_in')}
              </Button>
              {showPhone && (
                <>
                  <form
                    action={sendPhone}
                    onSubmit={() => setSubmittedPhone(phone)}
                    className="space-y-2">
                    <Label htmlFor="login-phone">{t('phone_otp_phone')}</Label>
                    <Input
                      id="login-phone"
                      name="phone"
                      type="tel"
                      autoComplete="tel"
                      required
                      value={phone}
                      disabled={phoneSendPending || phoneVerifyPending}
                      onChange={(event) => {
                        setPhone(event.target.value);
                        setSubmittedPhone('');
                      }}
                    />
                    <CaptchaField resetKey={phoneCaptchaKey} onReadyChange={setPhoneCaptchaReady} />
                    <Button
                      type="submit"
                      variant="outline"
                      className="h-11 w-full"
                      disabled={phoneSendPending || phoneVerifyPending || !phoneCaptchaReady}>
                      {t('mfa_send_sms')}
                    </Button>
                    {phoneSend.error && (
                      <p role="alert" className="text-destructive text-sm">
                        {t(
                          phoneSend.error === 'invalid_phone' ?
                            'errors.invalid_phone'
                          : 'errors.phone_otp_unavailable',
                        )}
                      </p>
                    )}
                  </form>
                  {phoneSend.success === 'phone_otp_sent' &&
                    submittedPhone &&
                    !phoneSendPending && (
                      <form action={verifyPhone} className="space-y-2">
                        <p role="status" className="text-muted-foreground text-sm">
                          {t('phone_otp_sent')}
                        </p>
                        <input type="hidden" name="phone" value={submittedPhone} />
                        <input type="hidden" name="next" value={next} />
                        <EmailOtpFields
                          delivery="sms"
                          pending={phoneVerifyPending}
                          error={phoneVerify.error}
                        />
                      </form>
                    )}
                </>
              )}
            </div>
          )}
          {passkeysEnabled && (
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                disabled={passkeyPending || signInPending || magicPending}
                onClick={startPasskeySignIn}
                className="h-11 w-full gap-2">
                <KeyRound size={14} strokeWidth={1.5} aria-hidden="true" />
                {t('passkey_sign_in')}
              </Button>
              {passkeyError && (
                <p role="alert" className="text-destructive mt-1 text-xs">
                  {t('passkey_sign_in_failed')}
                </p>
              )}
            </div>
          )}
          {searchParams.get('error') === 'saml_admission_required' && (
            <p role="alert" className="text-destructive mt-2 text-sm">
              {t('saml_admission_required')}
            </p>
          )}

          <div className="my-7 flex items-center gap-4">
            <div className="border-border grow border-t" />
            <span className="eyebrow text-muted-foreground">{t('or_continue_with')}</span>
            <div className="border-border grow border-t" />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              disabled={oauthPending}
              onClick={() =>
                startOAuth(() => {
                  void oauthAction('google', invite ?? undefined);
                })
              }
              className="h-11 gap-2">
              <Image src="/logo-google.svg" alt="" width={15} height={15} aria-hidden="true" />
              Google
            </Button>
            <Button variant="outline" disabled className="h-11 gap-2">
              <svg
                viewBox="0 0 24 24"
                width={15}
                height={15}
                fill="currentColor"
                aria-hidden="true">
                <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
              </svg>
              GitHub
            </Button>
            {samlEnabled && (
              <Button asChild variant="outline" className="col-span-2 h-11">
                <Link href={invite ? `/sso?next=${encodeURIComponent(invite)}` : '/sso'}>
                  {t('saml_sign_in')}
                </Link>
              </Button>
            )}
          </div>

          <div className="mt-7 text-center">
            <p className="text-muted-foreground text-xs">
              {t.rich('terms_privacy', {
                terms: (chunks) => (
                  <Link href="/legal/terms" className="text-primary font-medium hover:underline">
                    {chunks}
                  </Link>
                ),
                privacy: (chunks) => (
                  <Link href="/legal/privacy" className="text-primary font-medium hover:underline">
                    {chunks}
                  </Link>
                ),
              })}
            </p>
            <p className="text-muted-foreground mt-4 text-sm">
              <Link
                href={invite ? `/signup?next=${encodeURIComponent(invite)}` : '/signup'}
                className="text-foreground hover:text-primary font-semibold transition-colors">
                {t('create_account')}
              </Link>
            </p>
          </div>
        </>
      )}
    </div>
  );
}
