import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { getTeamMembers } from '../team/actions';
import { LeaveTeamButton } from '@/components/dashboard/members/leave-team-button';
import { MembersTable } from '@/components/dashboard/members/members-table';
import { InviteDialog } from '@/components/dashboard/team/invite-dialog';
import { getActiveAccountId, getActiveAccountRole } from '@/lib/active-account';
import { canLeaveTeam, canManageMembers } from '@/lib/permissions';
import { createClient } from '@/lib/supabase/server';
import { getUserTimezone } from '@/lib/user-timezone';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Team' });
  return { title: t('members_page_title'), description: t('description') };
}

export default async function MembersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);

  const t = await getTranslations('Team');
  const supabase = await createClient();
  const [{ data: members, error }, timezone, accountId, role, userData] = await Promise.all([
    getTeamMembers(),
    getUserTimezone(supabase),
    getActiveAccountId(),
    getActiveAccountRole(),
    supabase.auth.getUser(),
  ]);

  if (error === 'not_authorized' || error === 'no_account') notFound();
  if (error) throw new Error('Could not load team members');

  const activeCount = members.filter((m) => m.status === 'active').length;
  const pendingCount = members.filter((m) => m.status === 'pending').length;
  // Las cuentas Personal son 1:1 (id = user_id): "salir" no aplica, no hay a
  // dónde ir dentro de esa misma cuenta — leave_team lo rechazaría igual con
  // not_a_team, esto evita ofrecer el botón para que la DB lo rechace.
  const isTeamAccount = accountId != null && accountId !== userData.data.user?.id;
  const showLeaveTeam = isTeamAccount && canLeaveTeam(role, members);

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <header className="flex flex-col items-start gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="eyebrow-sm">{t('title')}</p>
          <h1 className="display" style={{ fontSize: 44, marginTop: 6 }}>
            {t('members_page_title')}
          </h1>
          <p style={{ marginTop: 6, fontSize: 15, color: 'var(--text-secondary)' }}>
            {t('members_subtitle', { active: activeCount, pending: pendingCount })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {showLeaveTeam && <LeaveTeamButton />}
          {isTeamAccount && canManageMembers(role) && (
            <InviteDialog allowAdmin={role === 'owner'} />
          )}
        </div>
      </header>

      {/* Table with toolbar */}
      <MembersTable
        members={members}
        timezone={timezone}
        accountId={accountId}
        currentUserId={userData.data.user?.id ?? null}
        currentUserRole={role}
      />
    </div>
  );
}
