import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { LoginEmailCard } from '@/components/dashboard/account/login-email-card';

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}`,
}));
vi.mock('@/app/[locale]/dashboard/account/actions', () => ({ updateEmailAction: vi.fn() }));

describe('LoginEmailCard role label', () => {
  it('should show the translated role next to the email instead of the raw role code', () => {
    render(<LoginEmailCard email="user@example.test" role="owner" />);

    expect(screen.getByText('(Team.role_owner)')).toBeTruthy();
    expect(screen.queryByText('(owner)')).toBeNull();
  });

  it('should hide the label when the role is unknown', () => {
    render(<LoginEmailCard email="user@example.test" role="superuser" />);

    expect(screen.queryByText(/\(.*superuser.*\)/)).toBeNull();
  });
});
