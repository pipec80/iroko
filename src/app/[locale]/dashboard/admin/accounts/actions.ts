'use server';

import { z } from 'zod';

import { knownRpcError, PLATFORM_ADMIN_ERRORS } from '@/lib/known-rpc-error';
import { logger } from '@/lib/logger';
import { withServerAction } from '@/lib/server-action';
import { createClient } from '@/lib/supabase/server';
import {
  adminAccountsQuerySchema,
  type AdminAccountsCursor,
  type AdminAccountsQueryInput,
} from '@/lib/validation/admin';
import type { Database } from '@/types/database';

export type AdminAccountEntry = {
  accountId: string;
  name: string;
  slug: string;
  type: Database['public']['Enums']['account_type'];
  ownerId: string | null;
  ownerEmail: string | null;
  planSlug: string | null;
  /** Catalog name shown to the customer; falls back to the slug of a retired plan. */
  planName: string | null;
  subscriptionStatus: Database['billing']['Enums']['subscription_status'] | null;
  memberCount: number;
  createdAt: string;
};

export type AdminAccountsPage = {
  entries: AdminAccountEntry[];
  nextCursor: AdminAccountsCursor | null;
};

type ActionResult = { data: AdminAccountsPage | null; error?: string };
type AdminAccountRow = Database['public']['Functions']['admin_list_accounts']['Returns'][number];
type PlanNames = ReadonlyMap<string, string>;

async function readPlanNames(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<PlanNames> {
  const { data, error } = await supabase.rpc('get_active_plans');
  if (error) {
    logger.warn(
      { action: 'admin.accounts.plan_names', code: error.code },
      'Plan names unavailable',
    );
  }
  return new Map((data ?? []).map((plan) => [plan.slug, plan.name]));
}

function toEntry(row: AdminAccountRow, planNames: PlanNames): AdminAccountEntry {
  return {
    accountId: row.account_id,
    name: row.name,
    slug: row.slug,
    type: row.type,
    ownerId: row.owner_id,
    ownerEmail: row.owner_email,
    planSlug: row.plan_slug,
    planName: planNames.get(row.plan_slug) ?? row.plan_slug,
    subscriptionStatus: row.subscription_status,
    memberCount: row.member_count,
    createdAt: row.created_at,
  };
}

/** Fetches exactly one account through the live platform-admin/AAL2 SQL gate. */
export const getAdminAccount = withServerAction(async function getAdminAccount(
  accountId: string,
): Promise<{ data: AdminAccountEntry | null; error?: string }> {
  if (!z.uuid().safeParse(accountId).success) return { data: null, error: 'validation_error' };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_admin_account', { p_account_id: accountId });
  if (error) {
    logger.warn(
      { action: 'admin.accounts.get', code: error.code, message: error.message },
      'get_admin_account failed',
    );
    return { data: null, error: knownRpcError(error, PLATFORM_ADMIN_ERRORS, 'fetch_failed') };
  }
  const account = data?.[0];
  return { data: account ? toEntry(account, await readPlanNames(supabase)) : null };
});

/**
 * Fetches one page of accounts for the super-admin back-office.
 * Authorization (platform_admins + aal2) is enforced entirely by the
 * `admin_list_accounts` RPC — a rejected caller gets `{ error: 'not_platform_admin' | 'mfa_required' }` back, not a throw.
 */
export const getAdminAccounts = withServerAction(async function getAdminAccounts(
  input: AdminAccountsQueryInput,
): Promise<ActionResult> {
  const parsed = adminAccountsQuerySchema.safeParse(input);
  if (!parsed.success) {
    return { data: null, error: 'validation_error' };
  }

  const { search, limit, cursor } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_list_accounts', {
    p_search: search ?? undefined,
    p_limit: limit,
    p_cursor_created_at: cursor?.createdAt ?? undefined,
    p_cursor_id: cursor?.id ?? undefined,
  });

  if (error) {
    logger.warn(
      { action: 'admin.accounts.list', code: error.code, message: error.message },
      'admin_list_accounts failed',
    );
    return { data: null, error: knownRpcError(error, PLATFORM_ADMIN_ERRORS, 'fetch_failed') };
  }

  const planNames = await readPlanNames(supabase);
  const entries: AdminAccountEntry[] = (data ?? []).map((row) => toEntry(row, planNames));

  const last = entries.at(-1);
  const nextCursor: AdminAccountsCursor | null =
    entries.length === limit && last ? { createdAt: last.createdAt, id: last.accountId } : null;

  return { data: { entries, nextCursor } };
});
