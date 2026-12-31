import { z } from 'zod';

import { normalizeNavigationLink } from './navigation-link';

import { AUDIT_ACTIONS, AUDIT_RESOURCE_TYPES } from './audit-log';

export const ADMIN_ACCOUNTS_DEFAULT_PAGE_SIZE = 20;
export const ADMIN_ACCOUNTS_MAX_PAGE_SIZE = 100;

const adminAccountsCursorSchema = z.object({
  createdAt: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});

/** Query filters for `getAdminAccounts`. All fields optional; omit `cursor` for the first page. */
export const adminAccountsQuerySchema = z.object({
  search: z.string().trim().min(1).nullable().default(null),
  limit: z
    .number()
    .int()
    .min(1)
    .max(ADMIN_ACCOUNTS_MAX_PAGE_SIZE)
    .default(ADMIN_ACCOUNTS_DEFAULT_PAGE_SIZE),
  cursor: adminAccountsCursorSchema.nullable().default(null),
});

export type AdminAccountsCursor = z.infer<typeof adminAccountsCursorSchema>;
export type AdminAccountsQueryInput = z.input<typeof adminAccountsQuerySchema>;
export type AdminAccountsQuery = z.output<typeof adminAccountsQuerySchema>;

const platformAuditLogCursorSchema = z.object({
  createdAt: z.string().datetime({ offset: true }),
  id: z.number().int().positive(),
});

/** Query filters for `getPlatformAuditLogs` — same shape as the account-scoped audit-log schema, plus accountId/actorId filters. */
export const platformAuditLogQuerySchema = z.object({
  limit: z.number().int().min(1).max(100).default(20),
  cursor: platformAuditLogCursorSchema.nullable().default(null),
  accountId: z.string().uuid().nullable().default(null),
  actorId: z.string().uuid().nullable().default(null),
  action: z.enum(AUDIT_ACTIONS).nullable().default(null),
  resourceType: z.enum(AUDIT_RESOURCE_TYPES).nullable().default(null),
});

export type PlatformAuditLogCursor = z.infer<typeof platformAuditLogCursorSchema>;
export type PlatformAuditLogQueryInput = z.input<typeof platformAuditLogQuerySchema>;
export type PlatformAuditLogQuery = z.output<typeof platformAuditLogQuerySchema>;

/** Input for `sendPlatformAlert` — subject/body of the broadcast email. */
export const platformAlertSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
});

export type PlatformAlertInput = z.input<typeof platformAlertSchema>;

export const IMPERSONATION_REASON_MIN_LENGTH = 3;
export const IMPERSONATION_REASON_MAX_LENGTH = 500;

/** Input for `startImpersonation` — the reason stored in the session record. */
export const impersonationReasonSchema = z
  .string()
  .trim()
  .min(IMPERSONATION_REASON_MIN_LENGTH)
  .max(IMPERSONATION_REASON_MAX_LENGTH);

export const ANNOUNCEMENT_TYPES = ['info', 'success', 'warning', 'error'] as const;

/** Input for `publishAnnouncement` — matches the announcements_type_check constraint. */
export const announcementSchema = z.object({
  type: z.enum(ANNOUNCEMENT_TYPES).default('info'),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().max(2000).optional().or(z.literal('')),
  link: z
    .string()
    .optional()
    .transform((value, ctx) => {
      const result = normalizeNavigationLink(value);
      if (!result.valid) {
        ctx.addIssue({ code: 'custom', message: 'invalid_link' });
        return z.NEVER;
      }
      return result.href ?? undefined;
    }),
});

export type AnnouncementInput = z.input<typeof announcementSchema>;
