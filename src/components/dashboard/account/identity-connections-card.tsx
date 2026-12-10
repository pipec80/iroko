'use client';

import { useActionState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import {
  linkGoogleAction,
  unlinkGoogleAction,
} from '@/app/[locale]/dashboard/account/identity-actions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

type Props = {
  linked: boolean;
  googleEmail?: string;
  canUnlink: boolean;
  recent: boolean;
};

export function IdentityConnectionsCard({ linked, googleEmail, canUnlink, recent }: Props) {
  const t = useTranslations('Settings.identityLinking');
  const result = useSearchParams().get('identityLink');
  const [linkState, link, linkPending] = useActionState(linkGoogleAction, {});
  const [unlinkState, unlink, unlinkPending] = useActionState(unlinkGoogleAction, {});
  const status =
    linkState.status ??
    unlinkState.status ??
    ((result === 'linked' && linked) || result === 'failed' || result === 'cancelled' ?
      result
    : undefined);

  return (
    <Card className="border-border rounded-3xl">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-medium">Google</p>
            <p className="text-muted-foreground text-sm break-all">
              {googleEmail ?? t(linked ? 'connected' : 'notConnected')}
            </p>
          </div>
          <form action={linked ? unlink : link}>
            <Button
              type="submit"
              variant="outline"
              disabled={!recent || (linked && !canUnlink) || linkPending || unlinkPending}>
              {t(linked ? 'disconnect' : 'connect')}
            </Button>
          </form>
        </div>
        {!recent && <p className="text-muted-foreground text-sm">{t('reauthenticate')}</p>}
        {recent && linked && !canUnlink && (
          <p className="text-muted-foreground text-sm">{t('lastAccess')}</p>
        )}
        {status && (
          <p role="status" className="text-sm">
            {t(status)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
