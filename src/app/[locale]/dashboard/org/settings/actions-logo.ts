'use server';

import { revalidatePath } from 'next/cache';

import { getActiveAccountId, requireAccountRole } from '@/lib/active-account';
import { prepareBrandImage, publishBrandImage } from '@/lib/brand-image-upload';
import { withServerAction } from '@/lib/server-action';
import { createClient } from '@/lib/supabase/server';
import { ORG_LOGO_MAX_BYTES, validateOrgLogoFile } from '@/lib/validation/profile';
import { hasOversizedUploadFields } from '@/lib/validation/upload-limits';

export type OrgLogoActionState = { error?: string; success?: string };
type ActionResult<T> = { data: T | null; error?: string };

/** Logo actual de la cuenta activa, para precargar el preview en org/settings. */
export const getOrgLogo = withServerAction(async function getOrgLogo(
  expectedAccountId: string,
): Promise<ActionResult<{ logoUrl: string | null }>> {
  const accountId = await getActiveAccountId();
  if (!accountId) return { data: null, error: 'no_active_account' };
  if (expectedAccountId !== accountId) return { data: null, error: 'fetch_failed' };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_my_accounts');
  if (error) return { data: null, error: 'fetch_failed' };

  const account = data?.find(
    (a: { account_id: string; logo_url: string | null }) => a.account_id === accountId,
  );
  if (!account) return { data: null, error: 'not_found' };
  return { data: { logoUrl: account.logo_url } };
});

export const updateOrgLogo = withServerAction(async function updateOrgLogo(
  _prev: OrgLogoActionState,
  formData: FormData,
): Promise<OrgLogoActionState> {
  const file = formData.get('logo');
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'no_file' };
  }
  if (hasOversizedUploadFields(formData, 'logo')) return { error: 'file_too_large' };

  const clientCheck = validateOrgLogoFile(file);
  if (!clientCheck.ok) return { error: clientCheck.error };

  const accountId = await getActiveAccountId();
  if (!accountId) return { error: 'no_active_account' };
  if (formData.get('accountId') !== accountId) return { error: 'update_failed' };

  try {
    await requireAccountRole(accountId, ['owner', 'admin']);
  } catch {
    return { error: 'upload_failed' };
  }

  const prepared = await prepareBrandImage(file, ORG_LOGO_MAX_BYTES);
  if ('error' in prepared) return { error: prepared.error };

  const supabase = await createClient();
  const result = await publishBrandImage(
    supabase,
    'org-assets',
    accountId,
    prepared.image,
    (path) => supabase.rpc('set_account_logo', { p_account_id: accountId, p_path: path }),
  );
  if ('error' in result) {
    return { error: result.error === 'reference_failed' ? 'update_failed' : result.error };
  }

  revalidatePath('/[locale]/dashboard/org/settings', 'page');
  return { success: 'logo_updated' };
});

export const removeOrgLogo = withServerAction(async function removeOrgLogo(
  expectedAccountId: string,
): Promise<OrgLogoActionState> {
  const accountId = await getActiveAccountId();
  if (!accountId) return { error: 'no_active_account' };
  if (expectedAccountId !== accountId) return { error: 'update_failed' };

  const supabase = await createClient();
  const { error: rpcError } = await supabase.rpc('set_account_logo', {
    p_account_id: accountId,
  });
  if (rpcError) return { error: 'update_failed' };

  revalidatePath('/[locale]/dashboard/org/settings', 'page');
  return { success: 'logo_removed' };
});
