'use client';

import * as React from 'react';
import { User, Shield, Monitor } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePathname, useRouter } from '@/i18n/routing';

import { ProfileTab } from './profile-tab';
import { LoginEmailCard } from './login-email-card';
import { SecurityTab } from './security-tab';

export type ProfileSnapshot = {
  id: string;
  given_name: string | null;
  family_name: string | null;
  display_name: string | null;
  avatar_url: string | null;
  locale: string | null;
  timezone: string | null;
  phone_number: string | null;
  birth_date: string | null;
  bio: string | null;
  website_url: string | null;
  company: string | null;
};

type Props = {
  email: string;
  role: string;
  profile: ProfileSnapshot;
  sessionsSlot: React.ReactNode;
  identitiesSlot?: React.ReactNode;
};

const VALID_TABS = ['profile', 'security', 'sessions'] as const;

export function AccountTabs({ email, role, profile, sessionsSlot, identitiesSlot }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = React.useTransition();
  const t = useTranslations('Settings.tabs');
  const profileText = useTranslations('Settings.profile.success');

  const activeTab = searchParams.get('tab') || 'profile';
  const currentTab = (VALID_TABS as readonly string[]).includes(activeTab) ? activeTab : 'profile';
  const emailChange = searchParams.get('emailChange');

  function handleTabChange(value: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', value);
    startTransition(() => {
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    });
  }

  return (
    <Tabs value={currentTab} onValueChange={handleTabChange} className="flex flex-col gap-6">
      {/* Top Navigation */}
      <div className="border-border w-full scrollbar-none overflow-x-auto overflow-y-hidden border-b pb-px [&::-webkit-scrollbar]:hidden">
        <TabsList
          variant="line"
          className="flex h-auto w-full justify-start gap-1 bg-transparent p-0 sm:w-max sm:gap-6">
          <TabsTrigger
            value="profile"
            disabled={isPending}
            className="data-[state=active]:text-primary text-muted-foreground hover:text-foreground flex flex-1 items-center justify-center gap-1.5 rounded-none border-none! bg-transparent! px-1 py-3 text-[13px] font-medium transition-all data-[state=active]:shadow-none sm:flex-none sm:gap-2 sm:text-sm">
            <User size={16} strokeWidth={1.75} className="shrink-0" />
            <span className="truncate">{t('profile')}</span>
          </TabsTrigger>
          <TabsTrigger
            value="security"
            disabled={isPending}
            className="data-[state=active]:text-primary text-muted-foreground hover:text-foreground flex flex-1 items-center justify-center gap-1.5 rounded-none border-none! bg-transparent! px-1 py-3 text-[13px] font-medium transition-all data-[state=active]:shadow-none sm:flex-none sm:gap-2 sm:text-sm">
            <Shield size={16} strokeWidth={1.75} className="shrink-0" />
            <span className="truncate">{t('security')}</span>
          </TabsTrigger>
          <TabsTrigger
            value="sessions"
            disabled={isPending}
            className="data-[state=active]:text-primary text-muted-foreground hover:text-foreground flex flex-1 items-center justify-center gap-1.5 rounded-none border-none! bg-transparent! px-1 py-3 text-[13px] font-medium transition-all data-[state=active]:shadow-none sm:flex-none sm:gap-2 sm:text-sm">
            <Monitor size={16} strokeWidth={1.75} className="shrink-0" />
            <span className="truncate">{t('sessions')}</span>
          </TabsTrigger>
        </TabsList>
      </div>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-col">
        <TabsContent
          value="profile"
          className="animate-in fade-in slide-in-from-right-2 mt-0 duration-300 focus-visible:outline-none">
          <ProfileTab profile={profile} />
        </TabsContent>

        <TabsContent
          value="security"
          className="animate-in fade-in slide-in-from-right-2 mt-0 duration-300 focus-visible:outline-none">
          {(emailChange === 'pending' || emailChange === 'complete') && (
            <p
              role="status"
              className="bg-surface-2 text-foreground mb-4 rounded-md px-4 py-3 text-sm">
              {profileText(
                emailChange === 'pending' ? 'email_change_pending' : 'email_change_complete',
              )}
            </p>
          )}
          <div className="flex flex-col gap-8">
            <LoginEmailCard email={email} role={role} />
            {identitiesSlot}
            <SecurityTab />
          </div>
        </TabsContent>

        <TabsContent
          value="sessions"
          className="animate-in fade-in slide-in-from-right-2 mt-0 duration-300 focus-visible:outline-none">
          {sessionsSlot}
        </TabsContent>
      </div>
    </Tabs>
  );
}
