import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { appConfig } from '@/config/app.config';
import { Link } from '@/i18n/routing';
import { samlInvitation } from '@/lib/auth/saml-entry';

import { startSamlSignIn } from './actions';

export default async function SamlSignInPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  if (!appConfig.features.saml) notFound();
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('Auth');
  const query = await searchParams;
  const invite = samlInvitation(query.next, locale);

  return (
    <div className="w-full space-y-6">
      <h1 className="text-foreground text-3xl font-bold">{t('saml_sign_in')}</h1>
      <form action={startSamlSignIn} className="space-y-3">
        <Label htmlFor="saml-organization">{t('saml_organization')}</Label>
        <Input
          id="saml-organization"
          name="organization"
          autoComplete="organization"
          maxLength={80}
          required
        />
        {invite && <input type="hidden" name="next" value={invite.path} />}
        {query.error && (
          <p role="alert" className="text-destructive text-sm">
            {t('saml_unavailable')}
          </p>
        )}
        <Button type="submit" className="h-11 w-full">
          {t('saml_continue')}
        </Button>
      </form>
      <Button asChild variant="ghost" className="w-full">
        <Link href={invite ? `/login?next=${encodeURIComponent(invite.path)}` : '/login'}>
          {t('back_to_login')}
        </Link>
      </Button>
    </div>
  );
}
