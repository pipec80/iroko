import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';

import { appConfig } from '@/config/app.config';

const mocks = vi.hoisted(() => ({ inviteMembers: vi.fn() }));

vi.mock('@/app/[locale]/dashboard/team/actions', () => ({
  inviteMembers: mocks.inviteMembers,
}));

vi.mock('@/i18n/routing', () => ({
  Link: ({ children, ...props }: React.ComponentProps<'a'>) => <a {...props}>{children}</a>,
}));

import { InviteForm } from '../invite-form';
import es from '../../../../../messages/es.json';

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="es" messages={es}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe('InviteForm', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    appConfig.features.billing = true;
  });

  it('does not link to plans on a full team when payments are off', async () => {
    appConfig.features.billing = false;
    mocks.inviteMembers.mockResolvedValue({ error: 'seat_limit_reached' });
    renderWithIntl(<InviteForm />);
    fireEvent.click(screen.getByRole('button', { name: 'Enviar invitación' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined());
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('renders the role dropdown and the emails textarea', () => {
    renderWithIntl(<InviteForm />);
    expect(screen.getByText('Rol')).toBeDefined();
    expect(screen.getByLabelText('Correos electrónicos')).toBeDefined();
  });

  it('calls onSuccess after a successful submit', async () => {
    mocks.inviteMembers.mockResolvedValue({ success: true, count: 1 });
    const onSuccess = vi.fn();
    renderWithIntl(<InviteForm onSuccess={onSuccess} />);

    fireEvent.change(screen.getByLabelText('Correos electrónicos'), {
      target: { value: 'a@b.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar invitación' }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  });

  it('explains that the installation cannot send invitations', async () => {
    mocks.inviteMembers.mockResolvedValue({ error: 'email_unavailable' });
    renderWithIntl(<InviteForm />);
    fireEvent.click(screen.getByRole('button', { name: 'Enviar invitación' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(es.Team.error_email_unavailable),
    );
  });

  it('shows the billing link when the error is seat_limit_reached', async () => {
    mocks.inviteMembers.mockResolvedValue({ error: 'seat_limit_reached' });
    renderWithIntl(<InviteForm />);

    fireEvent.change(screen.getByLabelText('Correos electrónicos'), {
      target: { value: 'a@b.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar invitación' }));

    await waitFor(() =>
      expect(screen.getByRole('link').getAttribute('href')).toBe('/dashboard/billing'),
    );
  });

  it('shows the translated message with role="alert" for a known error code', async () => {
    mocks.inviteMembers.mockResolvedValue({ error: 'emails_required' });
    renderWithIntl(<InviteForm />);

    fireEvent.change(screen.getByLabelText('Correos electrónicos'), {
      target: { value: 'a@b.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar invitación' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Ingresa al menos un correo electrónico.');
  });

  it('falls back to the generic translated message for an unrecognized error code', async () => {
    mocks.inviteMembers.mockResolvedValue({ error: 'some_unmapped_backend_code' });
    renderWithIntl(<InviteForm />);

    fireEvent.change(screen.getByLabelText('Correos electrónicos'), {
      target: { value: 'a@b.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar invitación' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Ocurrió un error. Inténtalo de nuevo.');
  });

  it('renders the secondaryButton slot', () => {
    renderWithIntl(<InviteForm secondaryButton={<button type="button">Cancelar</button>} />);
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDefined();
  });
});
