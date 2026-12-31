import type React from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';

import { PublicFooter } from '@/components/layout/public-footer';
import { PublicNavbar } from '@/components/layout/public-navbar';

export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const messages = await getMessages();
  return (
    <NextIntlClientProvider messages={messages}>
      <div className="text-foreground flex min-h-screen flex-col pt-24">
        <PublicNavbar />
        <main id="main-content" className="flex grow flex-col">
          {children}
        </main>
        <PublicFooter />
      </div>
    </NextIntlClientProvider>
  );
}
