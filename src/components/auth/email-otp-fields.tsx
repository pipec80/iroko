'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { EMAIL_OTP_LENGTH, PHONE_OTP_LENGTH } from '@/lib/validation/auth';

export function EmailOtpFields({
  error,
  pending,
  delivery = 'email',
}: {
  error?: string;
  pending: boolean;
  delivery?: 'email' | 'sms';
}) {
  const t = useTranslations('Auth');
  const codeId = useId();
  const errorId = `${codeId}-error`;
  const sms = delivery === 'sms';
  const length = sms ? PHONE_OTP_LENGTH : EMAIL_OTP_LENGTH;
  const [code, setCode] = useState('');
  return (
    <>
      <Label htmlFor={codeId}>{t(sms ? 'phone_otp_label' : 'email_otp_label')}</Label>
      <div className="focus-within:ring-ring relative rounded-md focus-within:ring-2">
        <div aria-hidden="true" className="grid auto-cols-fr grid-flow-col gap-1.5">
          {Array.from({ length }, (_, index) => (
            <span
              key={index}
              className="border-input bg-background flex h-11 items-center justify-center rounded-md border font-mono text-base">
              {code[index]}
            </span>
          ))}
        </div>
        <Input
          id={codeId}
          name="code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern={`[0-9]{${length}}`}
          maxLength={length}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, length))}
          className="absolute inset-0 h-full cursor-text opacity-0"
          required
        />
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-destructive text-sm">
          {t(
            error === 'phone_otp_unavailable' ? 'errors.phone_otp_unavailable'
            : sms ? 'errors.invalid_phone_otp'
            : error === 'email_otp_unavailable' ? 'errors.email_otp_unavailable'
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
