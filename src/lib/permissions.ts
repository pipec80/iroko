import type { Database } from '@/types/database';

export type MembershipRole = Database['public']['Enums']['membership_role'];

/**
 * Matriz RBAC canónica — debe reflejar exactamente las policies de
 * supabase/migrations/20260815000000_rbac_matrix.sql. Es la única fuente de
 * verdad de permisos en el frontend: ningún componente debe comparar
 * `role === 'owner'` de forma inline por su cuenta.
 *
 * Esto NO reemplaza el enforcement de la DB — RLS sigue siendo lo único que
 * hace cumplir estas reglas. Su propósito es que la UI deje de ofrecer
 * acciones que la DB va a rechazar de todas formas.
 */
const EDITOR_ROLES: readonly MembershipRole[] = ['owner', 'admin', 'member'];
export const ADMIN_ROLES: readonly MembershipRole[] = ['owner', 'admin'];
export const BILLING_MUTATION_ROLES: readonly MembershipRole[] = ['owner'];

/** owner/admin/member — crea y edita projects/documents, sube a Storage documents. */
export function canEditContent(role: MembershipRole | null): boolean {
  return role != null && EDITOR_ROLES.includes(role);
}

/** Solo owner — projects/documents. Acción destructiva, no se sube a member. */
export function canDeleteContent(role: MembershipRole | null): boolean {
  return role === 'owner';
}

/** owner/admin — invitar, remover miembros, editar info de la cuenta. */
export function canManageMembers(role: MembershipRole | null): boolean {
  return role != null && ADMIN_ROLES.includes(role);
}

/** Owner only — checkout and subscription changes. */
export function canManageBilling(role: MembershipRole | null): boolean {
  return role != null && BILLING_MUTATION_ROLES.includes(role);
}

/** Owner and admin can read billing history. */
export function canReadBilling(role: MembershipRole | null): boolean {
  return role != null && ADMIN_ROLES.includes(role);
}

/** owner/admin — API keys, webhooks, audit log, logo de la organización. */
export function canManageOrgSettings(role: MembershipRole | null): boolean {
  return role != null && ADMIN_ROLES.includes(role);
}

type TeamMembership = { role: string; status: 'active' | 'pending' };

/**
 * Whether to offer "leave team": a team must always keep at least one active
 * owner, so the only owner has to transfer ownership first. leave_team
 * enforces the same rule; this only avoids offering an action it would reject.
 */
export function canLeaveTeam(
  role: MembershipRole | null,
  members: readonly TeamMembership[],
): boolean {
  if (role == null) return false;
  if (role !== 'owner') return true;
  const activeOwners = members.filter((m) => m.role === 'owner' && m.status === 'active');
  return activeOwners.length > 1;
}
