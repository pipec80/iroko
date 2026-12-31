'use client';

import React, { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import { CheckCircle, Download, Mail } from 'lucide-react';
import { useTranslations } from 'next-intl';

import {
  deleteAccountAction,
  exportMyDataAction,
  requestPasswordResetFromSettingsAction,
  updatePasswordFromSettingsAction,
  type SettingsActionState,
} from '@/app/[locale]/dashboard/account/actions';
import { PasswordInput } from '@/components/auth/password-input';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { appConfig } from '@/config/app.config';
import { MfaSetup } from './mfa-setup';
import { PasskeysCard } from './passkeys-card';
import { PhoneMfaCard } from './phone-mfa-card';

const initialState: SettingsActionState = {};

function translateError(
  t: ReturnType<typeof useTranslations<'Settings'>>,
  code: string | undefined,
) {
  if (!code) return null;
  return t(`errors.${code}` as 'errors.generic', { default: t('errors.generic') });
}

function downloadJson(data: unknown, filenamePrefix: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function ExportDataCard() {
  const t = useTranslations('Settings');
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  function handleExport() {
    setError(null);
    setSuccess(false);
    startTransition(async () => {
      const result = await exportMyDataAction();
      if (result.error || !result.data) {
        setError(result.error ?? 'export_failed');
        return;
      }
      downloadJson(result.data, 'iroko-export');
      setSuccess(true);
    });
  }

  return (
    <Card className="border-border rounded-3xl">
      <CardHeader>
        <CardTitle>{t('security.export_data_heading')}</CardTitle>
        <CardDescription>{t('security.export_data_description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onClick={handleExport} disabled={isPending}>
          <Download size={16} strokeWidth={1.75} className="mr-2" />
          {isPending ? t('security.export_data_downloading') : t('security.export_data_button')}
        </Button>
        {error && (
          <p role="alert" className="text-error mt-3 text-sm">
            {translateError(t, error)}
          </p>
        )}
        {success && (
          <div
            role="status"
            className="bg-primary/10 text-primary mt-4 flex items-center gap-2 rounded-xl p-3 text-sm font-medium">
            <CheckCircle size={18} strokeWidth={1.75} />
            {t('security.success.data_exported')}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function SecurityTab() {
  const t = useTranslations('Settings');
  const [pwState, pwAction, pwPending] = useActionState(
    updatePasswordFromSettingsAction,
    initialState,
  );
  const [resetState, resetAction, resetPending] = useActionState(
    requestPasswordResetFromSettingsAction,
    initialState,
  );
  const [delState, delAction, delPending] = useActionState(deleteAccountAction, initialState);

  const [passwordFields, setPasswordFields] = useState({
    current: '',
    password: '',
    confirm: '',
  });
  const [isPwDirty, setIsPwDirty] = useState(false);
  const passwordRevision = useRef(0);
  const submittedPasswordRevision = useRef<number | null>(null);
  const lastPasswordResult = useRef(pwState);
  const [isDelDirty, setIsDelDirty] = useState(false);

  useEffect(() => {
    if (lastPasswordResult.current === pwState) return;
    lastPasswordResult.current = pwState;
    if (
      pwState.success === 'password_updated' &&
      submittedPasswordRevision.current === passwordRevision.current
    ) {
      setPasswordFields({ current: '', password: '', confirm: '' });
      setIsPwDirty(false);
    }
  }, [pwState]);

  function editPassword(field: keyof typeof passwordFields, value: string) {
    passwordRevision.current++;
    setPasswordFields((previous) => ({ ...previous, [field]: value }));
    setIsPwDirty(true);
  }

  const pwError = translateError(t, pwState.error);
  const resetError = translateError(t, resetState.error);
  const delError =
    delState.error === 'sole_owner_must_transfer' ?
      t('errors.sole_owner_must_transfer', { accounts: delState.blockingAccounts ?? '' })
    : translateError(t, delState.error);

  return (
    <div className="flex flex-col gap-8">
      {/* Change password */}
      <Card className="border-border rounded-3xl">
        <CardHeader>
          <CardTitle>{t('security.change_password_heading')}</CardTitle>
          <CardDescription>{t('security.password_policy_hint')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            action={pwAction}
            noValidate
            className="grid gap-4 md:grid-cols-3"
            onSubmit={() => {
              submittedPasswordRevision.current = passwordRevision.current;
            }}>
            <div className="space-y-1.5">
              <Label htmlFor="current_password">{t('security.current_password')}</Label>
              <PasswordInput
                showLockIcon={false}
                id="current_password"
                name="current_password"
                autoComplete="current-password"
                value={passwordFields.current}
                onChange={(event) => editPassword('current', event.target.value)}
                required
                aria-invalid={!!pwState.fieldErrors?.current_password}
              />
              {pwState.fieldErrors?.current_password && (
                <p
                  role="alert"
                  className="bg-error/10 text-error mt-1.5 rounded-lg px-3 py-2 text-xs font-medium">
                  {t(
                    `errors.${pwState.fieldErrors.current_password[0] ?? ''}` as 'errors.generic',
                    { default: pwState.fieldErrors.current_password[0] ?? '' },
                  )}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">{t('security.new_password')}</Label>
              <PasswordInput
                showLockIcon={false}
                id="password"
                name="password"
                autoComplete="new-password"
                value={passwordFields.password}
                onChange={(event) => editPassword('password', event.target.value)}
                required
                minLength={10}
                aria-invalid={!!pwState.fieldErrors?.password}
              />
              {pwState.fieldErrors?.password && (
                <p
                  role="alert"
                  className="bg-error/10 text-error mt-1.5 rounded-lg px-3 py-2 text-xs font-medium">
                  {t(`errors.${pwState.fieldErrors.password[0] ?? ''}` as 'errors.generic', {
                    default: pwState.fieldErrors.password[0] ?? '',
                  })}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm_password">{t('security.confirm_password')}</Label>
              <PasswordInput
                showLockIcon={false}
                id="confirm_password"
                name="confirm_password"
                autoComplete="new-password"
                value={passwordFields.confirm}
                onChange={(event) => editPassword('confirm', event.target.value)}
                required
                minLength={10}
                aria-invalid={!!pwState.fieldErrors?.confirm_password}
              />
              {pwState.fieldErrors?.confirm_password && (
                <p
                  role="alert"
                  className="bg-error/10 text-error mt-1.5 rounded-lg px-3 py-2 text-xs font-medium">
                  {t(
                    `errors.${pwState.fieldErrors.confirm_password[0] ?? ''}` as 'errors.generic',
                    {
                      default: pwState.fieldErrors.confirm_password[0] ?? '',
                    },
                  )}
                </p>
              )}
            </div>

            <div className="md:col-span-3">
              {pwError && (
                <p role="alert" className="text-error mb-3 text-sm">
                  {pwError}
                </p>
              )}
              {pwState.success === 'password_updated' && !isPwDirty && (
                <div
                  role="status"
                  className="bg-primary/10 text-primary mb-4 flex items-center gap-2 rounded-xl p-3 text-sm font-medium">
                  <CheckCircle size={18} strokeWidth={1.75} />
                  {t('security.success.password_updated')}
                </div>
              )}
              <Button type="submit" disabled={pwPending || !isPwDirty}>
                {t('security.update_password')}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* MFA Management */}
      {appConfig.features.passkeys && <PasskeysCard />}
      <MfaSetup />
      {appConfig.features.phoneMfa && <PhoneMfaCard />}

      {/* Reset password */}
      <Card className="border-border rounded-3xl">
        <CardHeader>
          <CardTitle>{t('security.reset_password_heading')}</CardTitle>
          <CardDescription>{t('security.reset_password_description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={resetAction} noValidate>
            <Button type="submit" variant="outline" disabled={resetPending}>
              <Mail size={16} strokeWidth={1.75} className="mr-2" />
              {t('security.send_reset_link')}
            </Button>
          </form>
          {resetError && (
            <p role="alert" className="text-error mt-3 text-sm">
              {resetError}
            </p>
          )}
          {resetState.success === 'reset_link_sent' && (
            <div
              role="status"
              className="bg-primary/10 text-primary mt-4 flex items-center gap-2 rounded-xl p-3 text-sm font-medium">
              <CheckCircle size={18} strokeWidth={1.75} />
              {t('security.success.reset_link_sent')}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Export my data (GDPR) */}
      <ExportDataCard />

      {/* Danger zone */}
      <Card className="danger-zone rounded-3xl">
        <CardHeader>
          <CardTitle className="text-[--color-poppy]">{t('security.danger_zone')}</CardTitle>
          <CardDescription>{t('security.delete_account_description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            action={delAction}
            noValidate
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            onChange={() => setIsDelDirty(true)}>
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="confirmation">{t('security.delete_account_confirm_label')}</Label>
              <Input
                id="confirmation"
                name="confirmation"
                placeholder={t('security.delete_account_confirm_placeholder')}
                required
                aria-invalid={!!delState.fieldErrors?.confirmation}
              />
              {delState.fieldErrors?.confirmation && (
                <p
                  role="alert"
                  className="bg-error/10 text-error mt-1.5 rounded-lg px-3 py-2 text-xs font-medium">
                  {t('errors.invalid_confirmation_phrase')}
                </p>
              )}
            </div>
            <Button
              type="submit"
              variant="destructive"
              disabled={delPending || !isDelDirty}
              className="bg-error text-(--color-paper) hover:opacity-90">
              {t('security.delete_account_button')}
            </Button>
          </form>
          {delError && (
            <p role="alert" className="text-error mt-3 text-sm">
              {delError}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
