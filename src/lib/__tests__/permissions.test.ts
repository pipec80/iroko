import { describe, it, expect } from 'vitest';

import {
  canEditContent,
  canDeleteContent,
  canManageMembers,
  canManageBilling,
  canReadBilling,
  canManageOrgSettings,
  canLeaveTeam,
  type MembershipRole,
} from '../permissions';

const ALL_ROLES: MembershipRole[] = ['owner', 'admin', 'member', 'viewer'];

describe('canEditContent', () => {
  it('should allow owner, admin and member', () => {
    expect(canEditContent('owner')).toBe(true);
    expect(canEditContent('admin')).toBe(true);
    expect(canEditContent('member')).toBe(true);
  });

  it('should deny viewer and null', () => {
    expect(canEditContent('viewer')).toBe(false);
    expect(canEditContent(null)).toBe(false);
  });
});

describe('canDeleteContent', () => {
  it('should allow only owner', () => {
    expect(canDeleteContent('owner')).toBe(true);
  });

  it('should deny admin, member, viewer and null', () => {
    // Decisión consciente: subir member a editor no le da capacidad de
    // destruir, y admin tampoco la tiene — borrar sigue siendo solo-owner.
    expect(canDeleteContent('admin')).toBe(false);
    expect(canDeleteContent('member')).toBe(false);
    expect(canDeleteContent('viewer')).toBe(false);
    expect(canDeleteContent(null)).toBe(false);
  });
});

describe.each([
  ['canManageMembers', canManageMembers],
  ['canReadBilling', canReadBilling],
  ['canManageOrgSettings', canManageOrgSettings],
] as const)('%s', (_name, fn) => {
  it('should allow owner and admin', () => {
    expect(fn('owner')).toBe(true);
    expect(fn('admin')).toBe(true);
  });

  it('should deny member, viewer and null', () => {
    expect(fn('member')).toBe(false);
    expect(fn('viewer')).toBe(false);
    expect(fn(null)).toBe(false);
  });
});

describe('canManageBilling', () => {
  it('only permits the owner to change billing', () => {
    expect(canManageBilling('owner')).toBe(true);
    expect(canManageBilling('admin')).toBe(false);
    expect(canManageBilling('member')).toBe(false);
    expect(canManageBilling('viewer')).toBe(false);
    expect(canManageBilling(null)).toBe(false);
  });
});

describe('every role is covered', () => {
  it('should return a boolean for all four roles without throwing', () => {
    for (const role of ALL_ROLES) {
      expect(typeof canEditContent(role)).toBe('boolean');
      expect(typeof canDeleteContent(role)).toBe('boolean');
      expect(typeof canManageMembers(role)).toBe('boolean');
    }
  });
});

describe('canLeaveTeam', () => {
  const owner = { role: 'owner', status: 'active' } as const;
  const member = { role: 'member', status: 'active' } as const;

  it('should hide leaving for the only owner so the team never loses its owner', () => {
    expect(canLeaveTeam('owner', [owner, member])).toBe(false);
  });

  it('should allow an owner to leave when another active owner remains', () => {
    expect(canLeaveTeam('owner', [owner, { ...owner }, member])).toBe(true);
  });

  it('should not count a pending owner invitation as a remaining owner', () => {
    expect(canLeaveTeam('owner', [owner, { role: 'owner', status: 'pending' }])).toBe(false);
  });

  it('should allow members without the owner role to leave', () => {
    expect(canLeaveTeam('member', [owner, member])).toBe(true);
    expect(canLeaveTeam('admin', [owner])).toBe(true);
  });

  it('should deny leaving without a known role', () => {
    expect(canLeaveTeam(null, [owner])).toBe(false);
  });
});
