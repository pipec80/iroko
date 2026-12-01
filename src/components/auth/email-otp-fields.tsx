'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EMAIL_OTP_LENGTH } from '@/lib/validation/auth';

export function EmailOtpFields({ error, pending }: { error?: string; pending: boolean }) {
  const t = useTranslations('Auth');
  const codeId = useId();
  const errorId = `${codeId}-error`;
  return (
    <>
      <Label htmlFor={codeId}>{t('email_otp_label')}</Label>
      <Input
        id={codeId}
        name="code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern={`[0-9]{${EMAIL_OTP_LENGTH}}`}
        maxLength={EMAIL_OTP_LENGTH}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        className="h-11 font-mono"
        required
      />
      {error && (
        <p id={errorId} role="alert" className="text-destructive text-sm">
          {t(
            error === 'email_otp_unavailable' ?
              'errors.email_otp_unavailable'
            : 'errors.invalid_email_otp',
          )}
        </p>
      )}
      <Button type="submit" disabled={pending} className="h-11 w-full">
        {t('email_otp_verify')}
      </Button>
    </>
  );
}
