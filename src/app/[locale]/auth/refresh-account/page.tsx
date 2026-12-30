import { getTranslations } from 'next-intl/server';

import { Button } from '@/components/ui/button';

import { retryAccountSession } from './actions';

export default async function AccountSessionRecoveryPage({
  searchParams,
}: {
  searchParams: Promise<{ retry?: string | string[] }>;
}) {
  const { retry } = await searchParams;
  const t = await getTranslations('Auth');

  return (
    <main id="main-content" className="mx-auto w-full max-w-lg space-y-5 px-6 py-20">
      <h1 className="text-foreground text-2xl font-bold">{t('account_refresh_title')}</h1>
      <p className="text-muted-foreground">{t('account_refresh_description')}</p>
      {retry === 'failed' && (
        <p role="alert" className="text-foreground">
          {t('account_refresh_failed')}
        </p>
      )}
      <form action={retryAccountSession}>
        <Button type="submit">{t('account_refresh_retry')}</Button>
      </form>
    </main>
  );
}
