'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';

import { useIdentityQueryKey } from '@/components/providers/query-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { normalizeAuthPhone } from '@/lib/auth/phone-mfa';
import { createClient } from '@/lib/supabase/client';

export function PhoneMfaCard() {
  const t = useTranslations('Settings.phoneMfa');
  const auth = createClient().auth;
  const { scope, queryKey } = useIdentityQueryKey('mfa-factors');
  const queryClient = useQueryClient();
  const [factorId, setFactorId] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<
    'invalidPhone' | 'failed' | 'invalidCode' | 'reauthenticate'
  >();
  const factors = useQuery({
    queryKey,
    enabled: !!scope,
    queryFn: async () => {
      const result = await auth.mfa.listFactors();
      if (result.error) throw result.error;
      return result.data;
    },
  });
  const phoneFactors = factors.data?.all.filter((factor) => factor.factor_type === 'phone') ?? [];
  const verified = phoneFactors.find((factor) => factor.status === 'verified');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !scope) return;
    const values = new FormData(event.currentTarget);
    setError(undefined);
    setPending(true);
    try {
      if (challengeId && values.has('code')) {
        const code = String(values.get('code')).trim();
        const result = await auth.mfa.verify({ factorId, challengeId, code });
        if (result.error) {
          setError('invalidCode');
          return;
        }
        setChallengeId('');
        setFactorId('');
        await queryClient.invalidateQueries({ queryKey });
        return;
      }

      let id = factorId;
      if (!id) {
        const phone = normalizeAuthPhone(values.get('phone'));
        if (!phone) {
          setError('invalidPhone');
          return;
        }
        for (const factor of phoneFactors) {
          if (factor.status !== 'unverified') continue;
          const result = await auth.mfa.unenroll({ factorId: factor.id });
          if (result.error) throw result.error;
        }
        const result = await auth.mfa.enroll({ factorType: 'phone', phone, friendlyName: 'SMS' });
        if (result.error) throw result.error;
        id = result.data.id;
        setFactorId(id);
      }
      const result = await auth.mfa.challenge({ factorId: id, channel: 'sms' });
      if (result.error) throw result.error;
      setChallengeId(result.data.id);
    } catch {
      setError('failed');
    } finally {
      setPending(false);
    }
  }

  async function remove(id: string) {
    if (pending) return;
    setPending(true);
    setError(undefined);
    try {
      const result = await auth.mfa.unenroll({ factorId: id });
      if (result.error?.code === 'insufficient_aal') {
        setError('reauthenticate');
        return;
      }
      if (result.error) throw result.error;
      setFactorId('');
      setChallengeId('');
      await queryClient.invalidateQueries({ queryKey });
    } catch {
      setError('failed');
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {(error || factors.isError) && (
          <p role="alert" className="text-destructive text-sm">
            {t(error ?? 'failed')}
          </p>
        )}
        {scope &&
          factors.isSuccess &&
          (verified ?
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm">{t('verified')}</p>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => void remove(verified.id)}>
                {t('remove')}
              </Button>
            </div>
          : <div className="space-y-2">
              <form onSubmit={submit} className="space-y-2">
                {!factorId && (
                  <>
                    <Label htmlFor="phone-mfa-number">{t('phone')}</Label>
                    <Input
                      id="phone-mfa-number"
                      name="phone"
                      type="tel"
                      autoComplete="tel"
                      placeholder="+56912345678"
                      required
                    />
                  </>
                )}
                {challengeId && (
                  <>
                    <Label htmlFor="phone-mfa-code">{t('code')}</Label>
                    <Input
                      id="phone-mfa-code"
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                    />
                  </>
                )}
                <Button type="submit" disabled={pending}>
                  {t(challengeId ? 'verify' : 'send')}
                </Button>
              </form>
              {factorId && (
                <div className="flex flex-wrap gap-2">
                  {challengeId && (
                    <form onSubmit={submit}>
                      <Button type="submit" variant="outline" disabled={pending}>
                        {t('resend')}
                      </Button>
                    </form>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => void remove(factorId)}>
                    {t('cancel')}
                  </Button>
                </div>
              )}
            </div>)}
      </CardContent>
    </Card>
  );
}
