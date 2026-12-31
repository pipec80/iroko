'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { Check, CheckCircle, Copy, FolderOpen } from 'lucide-react';

import {
  getOrgInfo,
  updateOrgInfo,
  type EditableOrgInfo,
  type OrgInfo,
  type OrgInfoActionState,
} from '@/app/[locale]/dashboard/org/settings/actions-info';
import {
  getOrgLogo,
  removeOrgLogo,
  updateOrgLogo,
  type OrgLogoActionState,
} from '@/app/[locale]/dashboard/org/settings/actions-logo';
import { useFileDrop } from '@/hooks/use-file-drop';
import { useIdentityScope } from '@/components/providers/query-provider';
import { storageUrl } from '@/lib/storage';
import { cn } from '@/lib/utils';
import { stripWebsiteScheme } from '@/lib/validation/website';
import { validateOrgLogoFile } from '@/lib/validation/profile';

import { CountrySelect } from './country-select';

const INFO_ERROR_KEYS: Record<string, string> = {
  name_required: 'general_error_name_required',
  name_too_long: 'general_error_name_too_long',
  invalid_name: 'general_error_name_required',
  website_too_long: 'general_error_website_too_long',
  website_invalid: 'general_error_website_invalid',
  country_invalid: 'general_error_country_invalid',
};

/**
 * Vercel can reject an oversized request before the Server Action runs; report it
 * inline instead of letting the rejection reach the dashboard error boundary.
 */
async function submitOrgLogo(
  previous: OrgLogoActionState,
  formData: FormData,
): Promise<OrgLogoActionState> {
  try {
    return await updateOrgLogo(previous, formData);
  } catch {
    return { error: 'upload_failed' };
  }
}

/** Tab general de org/settings: logo de la organización + campos básicos (F3-3H-2). */
export function GeneralTab() {
  const t = useTranslations('OrgSettings');
  const tSettings = useTranslations('Settings');
  const accountId = useIdentityScope()?.accountId ?? '';
  const [logoState, logoAction, logoPending] = useActionState<OrgLogoActionState, FormData>(
    async (previous, formData) => {
      try {
        const result = await submitOrgLogo(previous, formData);
        if (result.success === 'logo_updated') {
          hasLogoMutationCompleted.current = true;
          savedLogoPreview.current = submittedLogoPreviewRef.current;
          setConfirmedLogoRevision(submittedLogoRevisionRef.current);
          if (submittedLogoRevisionRef.current === logoRevisionRef.current && logoInputRef.current)
            logoInputRef.current.value = '';
        }
        return result;
      } finally {
        setSubmissionInFlight(false);
      }
    },
    {},
  );
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const savedLogoPreview = useRef<string | null>(null);
  const hasLogoMutationCompleted = useRef(false);
  const hasValidLogoSelection = useRef(false);
  const logoRevisionRef = useRef(0);
  const submittedLogoRevisionRef = useRef<number | null>(null);
  const submittedLogoPreviewRef = useRef<string | null>(null);
  const [hasFile, setHasFile] = useState(false);
  const [logoRevision, setLogoRevision] = useState(0);
  const [submittedLogoRevision, setSubmittedLogoRevision] = useState<number | null>(null);
  const [confirmedLogoRevision, setConfirmedLogoRevision] = useState<number | null>(null);
  const [submittedLogoPreview, setSubmittedLogoPreview] = useState<string | null>(null);
  const [submissionInFlight, setSubmissionInFlight] = useState(false);
  const [localLogoError, setLocalLogoError] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const { isDragging: isLogoDragging, dropProps: logoDropProps } = useFileDrop(logoInputRef);
  const [removePending, setRemovePending] = useState(false);
  const hasUnsavedFile =
    hasFile &&
    (submissionInFlight ||
      !(confirmedLogoRevision === submittedLogoRevision && submittedLogoRevision === logoRevision));
  const showConfirmedLogo =
    logoState.success === 'logo_updated' &&
    confirmedLogoRevision === submittedLogoRevision &&
    submittedLogoPreview !== null &&
    !submissionInFlight &&
    !hasUnsavedFile;
  const displayedLogoPreview = showConfirmedLogo ? submittedLogoPreview : logoPreview;

  const [orgInfo, setOrgInfo] = useState<(OrgInfo & { accountId: string }) | null>(null);
  const [infoState, infoAction, infoPending] = useActionState<OrgInfoActionState, FormData>(
    async (previous, formData) => {
      const result = await updateOrgInfo(previous, formData);
      const confirmed = result.data;
      if (confirmed) {
        setOrgInfo((current) =>
          current && current.accountId === formData.get('accountId') ?
            { ...current, ...confirmed }
          : current,
        );
      }
      return result;
    },
    {},
  );

  function updateField(name: keyof EditableOrgInfo, value: string) {
    setOrgInfo((current) => (current ? { ...current, [name]: value } : current));
  }

  useEffect(() => {
    let cancelled = false;
    if (accountId) {
      void getOrgLogo(accountId).then((result) => {
        if (!cancelled && result.data && !hasLogoMutationCompleted.current) {
          savedLogoPreview.current = storageUrl(result.data.logoUrl);
          if (!hasValidLogoSelection.current) setLogoPreview(savedLogoPreview.current);
        }
      });
    }
    void getOrgInfo().then((result) => {
      if (!cancelled && result.data) setOrgInfo(result.data);
    });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const handleRemove = async () => {
    if (!accountId) return;
    setRemovePending(true);
    setLocalLogoError(null);
    try {
      const result = await removeOrgLogo(accountId);
      if (result.error) {
        setLocalLogoError(result.error);
        return;
      }
      // A confirmed removal must supersede the initial read and earlier uploads.
      // eslint-disable-next-line react-hooks/immutability
      savedLogoPreview.current = null;
      // The initial read may resolve after this confirmed mutation.
      // eslint-disable-next-line react-hooks/immutability
      hasLogoMutationCompleted.current = true;
      setConfirmedLogoRevision(null);
      setSubmittedLogoPreview(null);
      setLogoPreview(null);
    } catch {
      setLocalLogoError('upload_failed');
    } finally {
      setRemovePending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="card space-y-5 p-6">
        <h2 className="text-foreground text-[14px] font-semibold">{t('general_logo_heading')}</h2>
        <p className="text-muted-foreground text-[12px]">{t('general_logo_hint')}</p>
        <form
          action={logoAction}
          onSubmit={() => {
            submittedLogoRevisionRef.current = logoRevision;
            submittedLogoPreviewRef.current = logoPreview;
            setSubmissionInFlight(true);
            setSubmittedLogoRevision(logoRevision);
            setSubmittedLogoPreview(logoPreview);
          }}
          data-testid="logo-drop-zone"
          data-dragging={isLogoDragging}
          {...logoDropProps}
          className={cn(
            '-m-3 flex flex-col items-center gap-6 rounded-xl border-2 border-dashed border-transparent p-3 transition-colors sm:flex-row',
            isLogoDragging && 'border-primary bg-primary/5',
          )}>
          <input type="hidden" name="accountId" value={accountId} />
          <div className="bg-muted relative size-16 overflow-hidden rounded-lg ring-2 ring-white">
            {displayedLogoPreview ?
              <Image
                src={displayedLogoPreview}
                alt="logo"
                fill
                unoptimized
                className="object-cover"
              />
            : <div className="flex size-full items-center justify-center">
                <span className="text-muted-foreground text-xs">—</span>
              </div>
            }
          </div>
          <div className="flex-1">
            <input
              ref={logoInputRef}
              type="file"
              name="logo"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                logoRevisionRef.current += 1;
                setLogoRevision(logoRevisionRef.current);
                const result = f ? validateOrgLogoFile(f) : null;
                hasValidLogoSelection.current = Boolean(result?.ok);
                if (!f || !result?.ok) {
                  e.target.value = '';
                  setHasFile(false);
                  setLogoPreview(savedLogoPreview.current);
                  setLocalLogoError(result && !result.ok ? result.error : null);
                  return;
                }
                setLocalLogoError(null);
                setHasFile(true);
                setLogoPreview(URL.createObjectURL(f));
              }}
            />
            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => logoInputRef.current?.click()}
                className="border-border text-foreground flex items-center gap-2 rounded-lg border px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-80">
                <FolderOpen size={16} strokeWidth={1.75} />
                {t('general_logo_upload_btn')}
              </button>
              <button
                type="submit"
                disabled={!accountId || logoPending || !hasUnsavedFile}
                className="rounded-lg px-4 py-2 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{ background: 'var(--color-cobalt)' }}>
                {logoPending ? t('general_logo_saving') : t('general_save_btn')}
              </button>
              {displayedLogoPreview && !hasUnsavedFile && (
                <button
                  type="button"
                  onClick={() => void handleRemove()}
                  disabled={!accountId || removePending || logoPending || submissionInFlight}
                  className="rounded-lg border px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-80 disabled:opacity-50"
                  style={{ borderColor: 'var(--color-poppy)', color: 'var(--color-poppy)' }}>
                  {t('general_logo_remove_btn')}
                </button>
              )}
            </div>
            <p className="text-muted-foreground mt-2 text-[12px]">{t('general_logo_drop_hint')}</p>
            {showConfirmedLogo && (
              <div
                role="status"
                className="mt-3 flex items-center gap-2 text-[12px]"
                style={{ color: 'var(--color-cobalt)' }}>
                <CheckCircle size={16} strokeWidth={1.75} />
                {t('general_logo_success')}
              </div>
            )}
            {(localLogoError || logoState.error) && (
              <p
                role="alert"
                className="bg-destructive/10 text-destructive mt-3 rounded-md px-3 py-2 text-xs font-medium">
                {(localLogoError || logoState.error) === 'file_too_large' ?
                  t('general_logo_hint')
                : tSettings(`errors.${localLogoError || logoState.error}` as 'errors.generic', {
                    default: tSettings('errors.generic'),
                  })
                }
              </p>
            )}
          </div>
        </form>
      </div>

      <div className="card space-y-5 p-6">
        <h2 className="text-foreground text-[14px] font-semibold">{t('general_section_title')}</h2>
        {orgInfo && (
          <form action={infoAction} className="space-y-4">
            <input type="hidden" name="accountId" value={orgInfo.accountId} />
            <fieldset disabled={infoPending} className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field
                name="name"
                label={t('general_field_name')}
                placeholder={t('general_field_name_placeholder')}
                value={orgInfo.name}
                onChange={updateField}
              />
              <IdentifierField
                label={t('general_field_identifier')}
                hint={t('general_field_identifier_hint')}
                copyLabel={t('general_identifier_copy')}
                copiedLabel={t('general_identifier_copied')}
                value={orgInfo.slug}
              />
              <Field
                name="website"
                label={t('general_field_website')}
                placeholder={t('general_field_website_placeholder')}
                prefix="https://"
                value={stripWebsiteScheme(orgInfo.website)}
                onChange={updateField}
              />
              <CountrySelect
                name="country"
                label={t('general_field_country')}
                value={orgInfo.country}
                onChange={(value) => updateField('country', value)}
              />
            </fieldset>

            {infoState.success === 'info_updated' && (
              <div
                role="status"
                className="bg-primary/10 text-foreground border-primary/20 flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium">
                <CheckCircle size={16} strokeWidth={1.75} className="text-primary shrink-0" />
                {t('general_info_success')}
              </div>
            )}
            {infoState.error && (
              <p role="alert" className="text-destructive text-[12px]">
                {t((INFO_ERROR_KEYS[infoState.error] ?? 'general_error_generic') as never)}
              </p>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={infoPending}
                className="rounded-lg px-4 py-2 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{ background: 'var(--color-cobalt)' }}>
                {infoPending ? t('general_info_saving') : t('general_save_btn')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function Field({
  name,
  label,
  placeholder,
  value,
  onChange,
  hint,
  prefix,
}: {
  name: keyof EditableOrgInfo;
  label: string;
  placeholder: string;
  value: string;
  onChange: (name: keyof EditableOrgInfo, value: string) => void;
  hint?: string;
  prefix?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={`org-${name}`}
        className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">
        {label}
      </label>
      <div
        className="border-border bg-background flex items-center rounded-lg border focus-within:ring-1"
        style={{ '--tw-ring-color': 'var(--color-cobalt)' } as React.CSSProperties}>
        {prefix && (
          <span className="text-muted-foreground border-border border-r px-3 py-2 text-[13px] select-none">
            {prefix}
          </span>
        )}
        <input
          id={`org-${name}`}
          name={name}
          type="text"
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(name, event.target.value)}
          className="text-foreground placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent px-3 py-2 text-[13px] outline-none"
        />
      </div>
      {hint && <span className="text-muted-foreground text-[11px]">{hint}</span>}
    </div>
  );
}

/** Read-only account identifier: it is not submitted with the form. */
function IdentifierField({
  label,
  hint,
  copyLabel,
  copiedLabel,
  value,
}: {
  label: string;
  hint: string;
  copyLabel: string;
  copiedLabel: string;
  value: string;
}) {
  const [isCopied, setIsCopied] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);

  async function copyIdentifier() {
    try {
      await navigator.clipboard.writeText(value);
      setIsCopied(true);
    } catch {
      // Clipboard access can be denied; select the text so it can be copied by hand.
      setIsCopied(false);
      inputRef.current?.select();
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor="org-identifier"
        className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">
        {label}
      </label>
      <div className="border-border bg-muted/40 flex items-center rounded-lg border">
        <input
          ref={inputRef}
          id="org-identifier"
          type="text"
          readOnly
          value={value}
          className="text-muted-foreground min-w-0 flex-1 bg-transparent px-3 py-2 font-mono text-[12px] outline-none"
        />
        <button
          type="button"
          onClick={() => void copyIdentifier()}
          aria-label={copyLabel}
          title={copyLabel}
          className="text-muted-foreground hover:text-foreground px-3 py-2">
          {isCopied ?
            <Check size={14} />
          : <Copy size={14} />}
        </button>
      </div>
      <span className="text-muted-foreground text-[11px]" aria-live="polite">
        {isCopied ? copiedLabel : hint}
      </span>
    </div>
  );
}
