'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useRef, useState } from 'react';

import { ChevronDown, Check } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { appConfig } from '@/config/app.config';
import { inviteMembers } from '@/app/[locale]/dashboard/team/actions';
import { Link } from '@/i18n/routing';
import { INVITABLE_ROLES } from '@/lib/validation/team';

type InvitableRole = (typeof INVITABLE_ROLES)[number];

const ERROR_KEYS: Record<string, string> = {
  emails_required: 'error_emails_required',
  invalid_email_format: 'error_invalid_email_format',
  email_too_long: 'error_email_too_long',
  max_10_emails: 'error_max_10_emails',
  no_account: 'error_generic',
  invite_failed: 'error_generic',
  email_unavailable: 'error_email_unavailable',
  already_invited: 'error_already_invited',
  no_new_invitation: 'error_no_new_invitation',
  admin_invitation_requires_owner: 'error_admin_invitation_requires_owner',
};

export function InviteForm({
  allowAdmin = false,
  onSuccess,
  secondaryButton,
}: {
  allowAdmin?: boolean;
  onSuccess?: () => void;
  secondaryButton?: React.ReactNode;
}) {
  const t = useTranslations('Team');
  const tOrgSettings = useTranslations('OrgSettings');
  const [roleOpen, setRoleOpen] = useState(false);
  const [role, setRole] = useState<InvitableRole>('member');
  const formRef = useRef<HTMLFormElement>(null);

  const [state, action, isPending] = useActionState(
    async (
      _prev: {
        error?: string;
        success?: boolean;
        count?: number;
        duplicates?: number;
        existingMembers?: number;
        failed?: number;
      },
      formData: FormData,
    ) => {
      const result = await inviteMembers(formData);
      // Con entregas fallidas el diálogo queda abierto: cerrarlo mostraría el
      // mismo resultado que un envío correcto y el usuario nunca se enteraría
      // de que el invitado no recibió nada.
      if (result.success && !result.failed && !result.duplicates && !result.existingMembers) {
        formRef.current?.reset();
        setRole('member');
        onSuccess?.();
      }
      return result;
    },
    {},
  );

  return (
    <form ref={formRef} action={action} className="space-y-4">
      {/* Role selector */}
      <div className="space-y-2">
        <label className="text-on-surface text-sm font-semibold">{t('role_label')}</label>
        <input type="hidden" name="role" value={role} />
        <DropdownMenu open={roleOpen} onOpenChange={setRoleOpen}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="bg-surface-2 border-border-strong text-on-surface focus:border-primary flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-sm transition-colors focus:outline-none">
              <span>{t(`role_${role}`)}</span>
              <ChevronDown
                className="text-on-surface-variant size-4 opacity-60"
                aria-hidden="true"
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width)">
            {INVITABLE_ROLES.filter((r) => allowAdmin || r !== 'admin').map((r) => (
              <DropdownMenuItem
                key={r}
                onSelect={() => setRole(r)}
                className="flex items-center justify-between">
                <span>{t(`role_${r}`)}</span>
                {role === r && <Check className="size-4" aria-hidden="true" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Email textarea */}
      <div className="space-y-2">
        <label htmlFor="invite-emails" className="text-on-surface text-sm font-semibold">
          {t('emails_label')}
        </label>
        <textarea
          id="invite-emails"
          name="emails"
          rows={3}
          placeholder={t('emails_placeholder')}
          aria-invalid={!!state.error}
          className="bg-surface-2 border-border-strong text-on-surface placeholder:text-on-surface-variant/40 focus:border-primary w-full rounded-lg border px-3 py-2.5 text-sm transition-colors focus:outline-none"
        />
        <p className="text-on-surface-variant text-xs opacity-60">{t('emails_hint')}</p>
      </div>

      {/* Error display */}
      {state.error && (
        <p role="alert" className="bg-error/10 text-error rounded-lg px-3 py-2 text-xs font-medium">
          {state.error === 'seat_limit_reached' ?
            <>
              {t('error_seat_limit')}{' '}
              {appConfig.features.billing && (
                <Link href="/dashboard/billing" className="font-semibold underline">
                  {tOrgSettings('plan_gate_cta')}
                </Link>
              )}
            </>
          : t((ERROR_KEYS[state.error] ?? 'error_generic') as never)}
        </p>
      )}

      {/* La invitación se creó pero el email no salió: sin este aviso el
          usuario cree que el invitado ya la recibió. */}
      {state.success && (state.failed ?? 0) > 0 && (
        <p role="alert" className="bg-error/10 text-error rounded-lg px-3 py-2 text-xs font-medium">
          {t('warning_delivery_failed', { count: state.failed ?? 0 })}
        </p>
      )}

      {/* Informativo: hubo envíos correctos, pero algunas direcciones ya
          tenían invitación pendiente y se omitieron. */}
      {state.error !== 'already_invited' && (state.duplicates ?? 0) > 0 && (
        <p className="bg-surface-3 text-on-surface-variant rounded-lg px-3 py-2 text-xs">
          {t('warning_duplicates', { count: state.duplicates ?? 0 })}
        </p>
      )}
      {(state.existingMembers ?? 0) > 0 && (
        <p
          role="status"
          className="bg-surface-3 text-on-surface-variant rounded-lg px-3 py-2 text-xs">
          {t('warning_existing_members', { count: state.existingMembers ?? 0 })}
        </p>
      )}

      <div className="flex justify-end gap-2">
        {secondaryButton}
        <button
          type="submit"
          disabled={isPending}
          className="bg-primary text-on-primary rounded-lg px-4 py-2 text-sm font-bold shadow-md transition-all hover:shadow-lg active:scale-95 disabled:opacity-50">
          {isPending ? t('sending') : t('send_invitation')}
        </button>
      </div>
    </form>
  );
}
