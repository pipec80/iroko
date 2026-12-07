'use client';

import { useEffect, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { getPasskeyClient } from '@/lib/supabase/passkey-client';

import type { PasskeyListItem } from '@supabase/supabase-js';

export function PasskeysCard() {
  const t = useTranslations('Settings.passkeys');
  const [keys, setKeys] = useState<PasskeyListItem[] | null>(null);
  const [status, setStatus] = useState<'added' | 'removed' | 'failed'>();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let active = true;
    void getPasskeyClient()
      .auth.passkey.list()
      .then(
        ({ data, error }) => {
          if (!active) return;
          if (error || !data) setStatus('failed');
          else setKeys(data);
        },
        () => {
          if (active) setStatus('failed');
        },
      );
    return () => {
      active = false;
    };
  }, []);

  function change(action: 'add' | 'remove', id?: string) {
    setStatus(undefined);
    startTransition(async () => {
      const auth = getPasskeyClient().auth;
      try {
        if (
          !window.isSecureContext ||
          (action === 'add' && !window.PublicKeyCredential) ||
          (action === 'remove' && !id)
        ) {
          setStatus('failed');
          return;
        }
        const result =
          id ? await auth.passkey.delete({ passkeyId: id }) : await auth.registerPasskey();
        if (result.error) {
          setStatus('failed');
          return;
        }
        const { data, error } = await auth.passkey.list();
        if (error || !data) {
          setStatus('failed');
          return;
        }
        setKeys(data);
        setStatus(action === 'add' ? 'added' : 'removed');
      } catch {
        setStatus('failed');
      }
    });
  }

  return (
    <Card className="border-border rounded-3xl">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {keys?.length ?
          <ul className="space-y-2">
            {keys.map((key) => (
              <li key={key.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-all">{key.friendly_name || t('unnamed')}</span>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  aria-label={t('removeNamed', { name: key.friendly_name || t('unnamed') })}
                  onClick={() => change('remove', key.id)}>
                  {t('remove')}
                </Button>
              </li>
            ))}
          </ul>
        : null}
        <Button type="button" variant="outline" disabled={pending} onClick={() => change('add')}>
          {t('add')}
        </Button>
        {status && (
          <p role={status === 'failed' ? 'alert' : 'status'} className="text-sm">
            {t(status)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
