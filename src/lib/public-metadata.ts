import 'server-only';

import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { appConfig } from '@/config/app.config';
import { localizedAlternates, type PublicPath } from '@/lib/seo/public-routes';

const pageCopy = {
  '': { title: 'HomePage.title', description: 'HomePage.description' },
  '/product': { title: 'PublicNav.link_product', description: 'PublicProduct.hero_lead' },
  '/solutions': { title: 'PublicSolutions.hero_eyebrow', description: 'PublicSolutions.hero_lead' },
  '/pricing': { title: 'PublicNav.link_pricing', description: 'PublicPricing.header_lead' },
  '/contact': { title: 'PublicFooter.link_contact', description: 'PublicContact.lead' },
  '/legal/terms': { title: 'LegalTerms.title', description: 'LegalTerms.meta_description' },
  '/legal/privacy': { title: 'LegalPrivacy.title', description: 'LegalPrivacy.meta_description' },
} as const satisfies Record<PublicPath, { title: string; description: string }>;

/** Supplies the same bounded public description to every locale's metadata. */
export async function getPublicMetadata(locale: string): Promise<Pick<Metadata, 'description'>> {
  const t = await getTranslations({ locale, namespace: 'HomePage' });
  return { description: t('description') };
}

/** Builds localized search and social metadata for the indexable public pages. */
export function publicPageMetadata(path: PublicPath) {
  return async ({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> => {
    const { locale } = await params;
    const t = await getTranslations({ locale });
    const copy = pageCopy[path];
    const title = t(copy.title);
    const description = t(copy.description, { brand: appConfig.name });
    const alternates = localizedAlternates(path, locale);

    return {
      title: path === '' ? { absolute: title } : title,
      description,
      alternates,
      openGraph: {
        type: 'website',
        siteName: appConfig.name,
        title: path === '' ? title : `${title} | ${appConfig.name}`,
        description,
        url: alternates.canonical,
      },
    };
  };
}
