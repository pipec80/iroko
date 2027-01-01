import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: mocks.send };
  },
}));
vi.mock('@/env', () => ({
  env: { RESEND_API_KEY: 'key', FROM_EMAIL: 'a@example.test', SITE_URL: 'https://app.example' },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

import { render } from '@react-email/components';

import { toLocale } from '@/i18n/to-locale';

import { sendInvitationEmail, sendNotificationEmail, sendWelcomeEmail } from '../index';

async function delivered() {
  const [{ subject, react }] = mocks.send.mock.calls[0] as [
    { subject: string; react: React.ReactElement },
  ];
  return { subject, html: (await render(react)).replaceAll('<!-- -->', '') };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.send.mockResolvedValue({ data: { id: '1' }, error: null });
});

describe('app emails', () => {
  it.each([
    ['es', '¡Bienvenido a Iroko!', 'Ir al Dashboard'],
    ['en', 'Welcome to Iroko!', 'Go to the dashboard'],
    ['pt', 'Boas-vindas ao Iroko!', 'Ir para o painel'],
    ['fr', 'Bienvenue sur Iroko !', 'Accéder au tableau de bord'],
  ] as const)('should welcome in %s and open that dashboard', async (locale, subject, button) => {
    await sendWelcomeEmail('to@example.test', 'Ana', locale);
    const email = await delivered();

    expect(email.subject).toBe(subject);
    expect(email.html).toContain(`lang="${locale}"`);
    expect(email.html).toContain(`https://app.example/${locale}/dashboard`);
    expect(email.html).toContain(button);
    expect(email.html).toContain('Ana');
  });

  it('should greet without a gap when the person has no name', async () => {
    await sendWelcomeEmail('to@example.test', '', 'es');
    expect((await delivered()).html).toContain('¡Hola! 👋');
  });

  it.each([
    ['es', 'Te han invitado a unirte a Iroko', 'Administrador', 'Aceptar invitación'],
    ['en', 'You have been invited to join Iroko', 'Admin', 'Accept invitation'],
    ['pt', 'Você recebeu um convite para entrar no Iroko', 'Administrador', 'Aceitar convite'],
    ['fr', 'Vous êtes invité à rejoindre Iroko', 'Administrateur', 'Accepter l’invitation'],
  ] as const)(
    'should invite in %s with the translated role',
    async (locale, subject, role, button) => {
      await sendInvitationEmail('to@example.test', {
        inviterEmail: 'boss@example.test',
        teamRole: 'admin',
        inviteUrl: 'https://app.example/invite',
        locale,
      });
      const email = await delivered();

      expect(email.subject).toBe(subject);
      expect(email.html).toContain(`lang="${locale}"`);
      expect(email.html).toContain('<strong>boss@example.test</strong>');
      expect(email.html).toMatch(new RegExp(`<span[^>]*>${role}</span>`));
      expect(email.html).toContain(button);
    },
  );

  it.each([
    ['es', 'Ver detalles'],
    ['en', 'View details'],
    ['pt', 'Ver detalhes'],
    ['fr', 'Voir les détails'],
  ] as const)('should frame a notice in %s and keep its own text', async (locale, button) => {
    await sendNotificationEmail('to@example.test', {
      type: 'info',
      title: 'Title <1>',
      link: '/dashboard',
      locale,
    });
    const email = await delivered();

    expect(email.subject).toBe('Title <1>');
    expect(email.html).toContain(`lang="${locale}"`);
    expect(email.html).toContain(button);
  });
});

describe('notice button', () => {
  it.each([
    ['/dashboard/billing?tab=plan', 'https://app.example/pt/dashboard/billing?tab=plan'],
    ['/es/dashboard/billing', 'https://app.example/es/dashboard/billing'],
    ['/es', 'https://app.example/es'],
    ['https://other.example/a', 'https://other.example/a'],
  ])('should open %s as %s', async (link, href) => {
    await sendNotificationEmail('to@example.test', {
      type: 'info',
      title: 'Title',
      link,
      locale: 'pt',
    });

    expect((await delivered()).html).toContain(`href="${href}"`);
  });
});

describe('toLocale', () => {
  it.each([null, '', 'de', 7, '<b>fr</b>', { en: true }])('should read %s as Spanish', (value) => {
    expect(toLocale(value)).toBe('es');
  });

  it('should keep a supported language', () => {
    expect(toLocale('fr')).toBe('fr');
  });
});
