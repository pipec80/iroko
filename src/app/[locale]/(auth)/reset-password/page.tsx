'use client';

import React, { useActionState, useEffect } from 'react';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { PasswordInput } from '@/components/auth/password-input';
import { Label } from '@/components/ui/label';

import type { AuthActionState } from '../actions';
import { updatePasswordAction } from '../actions';

const initialState: AuthActionState = {};

export default function ResetPasswordPage() {
  const t = useTranslations('Auth');
  const locale = useLocale();
  const [state, formAction, pending] = useActionState(updatePasswordAction, initialState);
  const dashboardPath = `/${locale}/dashboard`;

  useEffect(() => {
    if (state.documentRedirect === dashboardPath)
      window.location.assign(new URL(dashboardPath, window.location.origin));
  }, [state.documentRedirect, dashboardPath]);

  const error =
    state.error ?
      t(`errors.${state.error}` as 'errors.generic', { default: t('errors.generic') })
    : null;

  return (
    <div className="w-full">
      <div className="mb-8">
        <h1 className="text-foreground mb-2 text-[36px] leading-none font-bold tracking-tight">
          {t('reset_password_title')}
        </h1>
        <p className="text-muted-foreground text-sm">{t('reset_password_desc')}</p>
      </div>

      <form action={formAction} noValidate className="space-y-5">
        <div className="space-y-1.5">
          <Label className="text-foreground block text-sm font-semibold" htmlFor="password">
            {t('new_password')}
          </Label>
          <PasswordInput
            id="password"
            name="password"
            autoComplete="new-password"
            placeholder="••••••••"
            required
            minLength={8}
            aria-invalid={!!state.fieldErrors?.password}
          />
          {state.fieldErrors?.password && (
            <p
              role="alert"
              className="bg-destructive/10 text-destructive mt-1.5 rounded-md px-3 py-2 text-xs font-medium">
              {t(`errors.${state.fieldErrors.password[0] ?? ''}` as 'errors.generic', {
                default: state.fieldErrors.password[0] ?? '',
              })}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label className="text-foreground block text-sm font-semibold" htmlFor="confirm_password">
            {t('confirm_password')}
          </Label>
          <PasswordInput
            id="confirm_password"
            name="confirm_password"
            autoComplete="new-password"
            placeholder="••••••••"
            required
            minLength={8}
            aria-invalid={!!state.fieldErrors?.confirm_password}
          />
          {state.fieldErrors?.confirm_password && (
            <p
              role="alert"
              className="bg-destructive/10 text-destructive mt-1.5 rounded-md px-3 py-2 text-xs font-medium">
              {t(`errors.${state.fieldErrors.confirm_password[0] ?? ''}` as 'errors.generic', {
                default: state.fieldErrors.confirm_password[0] ?? '',
              })}
            </p>
          )}
        </div>

        {error && (
          <p
            role="alert"
            className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-sm font-medium">
            {error}
          </p>
        )}

        <Button type="submit" disabled={pending} className="h-11 w-full">
          {t('update_password')}
        </Button>
      </form>
    </div>
  );
}
