/** Single table of external services: when each one is on, off or half configured. */

// `pnpm setup:check` loads this file with Node: no imports, enums or parameter properties.

export type Variables = Record<string, string | undefined>;

/** `manual`: only Supabase knows. `unfinished`: the code of the service is not ready yet. */
export type ServiceState = 'active' | 'off' | 'incomplete' | 'manual' | 'unfinished';

export type ServiceProblem = {
  variable: string;
  reason: string;
  purpose: string;
  source: string;
};

export type ServiceReport = {
  id: string;
  name: string;
  /** The app cannot run without it. */
  required: boolean;
  /** Whether a half configured service prevents the app from starting. */
  stopsStartup: boolean;
  state: ServiceState;
  problems: ServiceProblem[];
  note?: string;
};

export const providerCredentialKeys = {
  mock: ['MOCK_BILLING_SECRET'],
  stripe: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
  mercadopago: ['MERCADOPAGO_ACCESS_TOKEN', 'MERCADOPAGO_WEBHOOK_SECRET'],
} as const;

export type BillingProviderName = keyof typeof providerCredentialKeys;

const RANDOM_SECRET = 'Créala con: openssl rand -hex 32';
const SUPABASE_KEYS = 'Supabase → Settings → API Keys. En local: supabase status';
const MERCADOPAGO_APP =
  'Mercado Pago → Tus integraciones. El token y el webhook deben ser de la misma aplicación';
const STRIPE_DASHBOARD = 'Stripe → Developers';
const GOOGLE_CLIENTS = 'Google Cloud → Google Auth Platform → Clients';

const VARIABLES = {
  SITE_URL: {
    purpose: 'Es la dirección pública de la app: arma los enlaces de los correos y el buscador',
    source: 'La dirección de tu despliegue, por ejemplo https://www.tudominio.com',
  },
  NEXT_PUBLIC_SUPABASE_URL: {
    purpose: 'Conecta la app con tu base de datos y tus usuarios',
    source: SUPABASE_KEYS,
  },
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: {
    purpose: 'Permite que el navegador use Supabase',
    source: SUPABASE_KEYS,
  },
  SUPABASE_SECRET_KEY: {
    purpose: 'Permite que el servidor haga tareas internas en Supabase',
    source: SUPABASE_KEYS,
  },
  IMPERSONATION_COOKIE_SECRET: {
    purpose: 'Firma la cookie con la que soporte entra como otro usuario',
    source: RANDOM_SECRET,
  },
  RESEND_API_KEY: {
    purpose: 'Envía los correos de la app: invitaciones, bienvenida, avisos y contacto',
    source: 'Resend → API Keys',
  },
  FROM_EMAIL: {
    purpose: 'Es el remitente de los correos de la app',
    source: 'Una dirección de un dominio verificado en Resend → Domains',
  },
  MAILPIT_URL: {
    purpose: 'Guarda los correos en tu equipo en vez de enviarlos; solo sirve en local',
    source: 'Bórrala del despliegue y usa RESEND_API_KEY',
  },
  BILLING_DEFAULT_PROVIDER: {
    purpose: 'Elige la pasarela con la que cobra la app',
    source: 'Escribe mercadopago, o mock para probar sin cobrar',
  },
  ALLOW_MOCK_BILLING: {
    purpose: 'Confirma que quieres la pasarela simulada, que no cobra, en modo producción',
    source: 'Para cobrar, cambia BILLING_DEFAULT_PROVIDER. Para una demostración, escribe true',
  },
  MOCK_BILLING_SECRET: {
    purpose: 'Firma los pagos de la pasarela simulada',
    source: RANDOM_SECRET,
  },
  STRIPE_SECRET_KEY: { purpose: 'Conecta la app con Stripe', source: STRIPE_DASHBOARD },
  STRIPE_WEBHOOK_SECRET: {
    purpose: 'Comprueba que los avisos de pago vienen de Stripe',
    source: `${STRIPE_DASHBOARD} → Webhooks`,
  },
  MERCADOPAGO_ACCESS_TOKEN: {
    purpose: 'Conecta la app con Mercado Pago',
    source: MERCADOPAGO_APP,
  },
  MERCADOPAGO_WEBHOOK_SECRET: {
    purpose: 'Comprueba que los avisos de pago vienen de Mercado Pago',
    source: MERCADOPAGO_APP,
  },
  AUTH_EMAIL_OTP_COOKIE_SECRET: {
    purpose: 'Protege el paso entre pedir el código por correo y escribirlo',
    source: RANDOM_SECRET,
  },
  AUTH_IDENTITY_LINKING_INTERNAL_URL: {
    purpose: 'Es la dirección privada de Supabase Auth que permite vincular identidades',
    source:
      'La dirección interna y protegida de tu Supabase Auth; si no la tienes, apaga esta opción',
  },
  AUTH_IDENTITY_LINKING_STATE_SECRET: {
    purpose: 'Protege la vinculación mientras la persona va y vuelve de Google',
    source: RANDOM_SECRET,
  },
  GOOGLE_CLIENT_ID: { purpose: 'Permite entrar con Google', source: GOOGLE_CLIENTS },
  SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET: {
    purpose: 'Permite entrar con Google',
    source: GOOGLE_CLIENTS,
  },
  SENTRY_AUTH_TOKEN: {
    purpose: 'Sube los mapas que hacen legibles los errores en Sentry',
    source: 'Sentry → Settings → Auth Tokens',
  },
} as const;

type VariableName = keyof typeof VARIABLES;

const MISSING = 'falta';

function problem(variable: VariableName, reason: string = MISSING): ServiceProblem {
  return { variable, reason, ...VARIABLES[variable] };
}

function has(variables: Variables, name: string): boolean {
  return Boolean(variables[name]?.trim());
}

function missing(variables: Variables, names: readonly VariableName[]): ServiceProblem[] {
  return names.filter((name) => !has(variables, name)).map((name) => problem(name));
}

function isProviderName(value: string | undefined): value is BillingProviderName {
  return value !== undefined && Object.hasOwn(providerCredentialKeys, value);
}

function isLocalAddress(value: string): boolean {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(value).hostname);
  } catch {
    return false;
  }
}

/** The E2E suite runs in production mode on a local address: that is not a deployment. */
function isPublished(variables: Variables): boolean {
  if (variables.VERCEL_ENV === 'production' || variables.VERCEL_ENV === 'preview') return true;
  const site = variables.SITE_URL?.trim();
  return variables.NODE_ENV === 'production' && Boolean(site) && !isLocalAddress(site ?? '');
}

/** True when the app has both a sender and something that delivers its email. */
export function isEmailConfigured(variables: Variables): boolean {
  return (
    has(variables, 'FROM_EMAIL') &&
    (has(variables, 'MAILPIT_URL') || has(variables, 'RESEND_API_KEY'))
  );
}

/** True when the owner chose a payment provider. */
export function isBillingConfigured(variables: Variables): boolean {
  return has(variables, 'BILLING_DEFAULT_PROVIDER');
}

type Inspection = Pick<ServiceReport, 'state' | 'problems' | 'note'>;

const OFF: Inspection = { state: 'off', problems: [] };

function settle(problems: ServiceProblem[], ready: Omit<Inspection, 'problems'>): Inspection {
  return problems.length > 0 ? { state: 'incomplete', problems } : { ...ready, problems };
}

function inspectEmail(variables: Variables): Inspection {
  const names = ['RESEND_API_KEY', 'FROM_EMAIL', 'MAILPIT_URL'] as const;
  if (!names.some((name) => has(variables, name))) return OFF;
  const hasMailpit = has(variables, 'MAILPIT_URL');
  const problems = missing(
    variables,
    hasMailpit ? ['FROM_EMAIL'] : ['RESEND_API_KEY', 'FROM_EMAIL'],
  );
  if (hasMailpit && isPublished(variables)) {
    problems.push(problem('MAILPIT_URL', 'no se permite en una app publicada'));
  }
  return settle(problems, {
    state: 'active',
    note: hasMailpit ? 'Los correos quedan en Mailpit, en tu equipo' : undefined,
  });
}

function inspectBilling(variables: Variables): Inspection {
  const realProviders = [providerCredentialKeys.mercadopago, providerCredentialKeys.stripe];
  const startedPairs = realProviders.filter((keys) => keys.some((key) => has(variables, key)));
  const chosen = variables.BILLING_DEFAULT_PROVIDER?.trim() || undefined;
  if (!chosen && startedPairs.length === 0) return OFF;

  const problems: ServiceProblem[] = [];
  if (!chosen) problems.push(problem('BILLING_DEFAULT_PROVIDER'));
  else if (!isProviderName(chosen))
    problems.push(problem('BILLING_DEFAULT_PROVIDER', 'no es una pasarela conocida'));

  const provider = isProviderName(chosen) ? chosen : undefined;
  const needed = new Set<VariableName>([
    ...(provider ? providerCredentialKeys[provider] : []),
    ...startedPairs.flat(),
  ]);
  problems.push(...missing(variables, [...needed]));

  if (provider === 'mock') {
    if (variables.NODE_ENV === 'production' && variables.ALLOW_MOCK_BILLING !== 'true')
      problems.push(problem('ALLOW_MOCK_BILLING', 'falta para usar la pasarela simulada'));
    return settle(problems, { state: 'active', note: 'Pasarela simulada: no cobra' });
  }
  if (provider === 'stripe')
    return settle(problems, {
      state: 'unfinished',
      note: 'Stripe está en desarrollo: no lo uses para cobrar',
    });
  return settle(problems, { state: 'active', note: 'Mercado Pago' });
}

/** A service that a switch turns on and that then needs other variables. */
function inspectSwitch(
  variables: Variables,
  name: string,
  needs: readonly VariableName[],
  note?: string,
): Inspection {
  if (variables[name] !== 'true') return OFF;
  return settle(missing(variables, needs), { state: 'active', note });
}

function inspectGoogle(variables: Variables): Inspection {
  const names = ['GOOGLE_CLIENT_ID', 'SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET'] as const;
  if (!names.some((name) => has(variables, name))) return OFF;
  return settle(missing(variables, names), {
    state: 'manual',
    note: 'Revisa que Google esté encendido en Supabase: [auth.external.google] en supabase/config.toml',
  });
}

function inspectKey(variables: Variables, name: string, note?: string): Inspection {
  return has(variables, name) ? { state: 'active', problems: [], note } : OFF;
}

type ServiceDefinition = Pick<ServiceReport, 'id' | 'name'> & {
  required?: boolean;
  stopsStartup?: boolean;
  inspect: (variables: Variables) => Inspection;
};

const SERVICES: readonly ServiceDefinition[] = [
  {
    id: 'supabase',
    name: 'Supabase',
    required: true,
    stopsStartup: true,
    inspect: (variables) =>
      settle(
        missing(variables, [
          'NEXT_PUBLIC_SUPABASE_URL',
          'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
          'SUPABASE_SECRET_KEY',
        ]),
        { state: 'active' },
      ),
  },
  {
    id: 'app',
    name: 'Dirección y cookies de la app',
    required: true,
    stopsStartup: true,
    inspect: (variables) =>
      settle(
        missing(variables, [
          ...(has(variables, 'VERCEL') ? (['SITE_URL'] as const) : []),
          'IMPERSONATION_COOKIE_SECRET',
        ]),
        {
          state: 'active',
          note:
            has(variables, 'SITE_URL') ? undefined : 'Sin SITE_URL se usa http://localhost:3000',
        },
      ),
  },
  { id: 'email', name: 'Correos de la app', stopsStartup: true, inspect: inspectEmail },
  { id: 'billing', name: 'Pagos', stopsStartup: true, inspect: inspectBilling },
  {
    id: 'email-otp',
    name: 'Entrar con código por correo',
    stopsStartup: true,
    inspect: (variables) =>
      inspectSwitch(
        variables,
        'AUTH_EMAIL_OTP_ENABLED',
        ['AUTH_EMAIL_OTP_COOKIE_SECRET'],
        'Las plantillas de correo de Supabase Auth también deben enviar el código',
      ),
  },
  {
    id: 'identity-linking',
    name: 'Vincular Google desde la cuenta',
    stopsStartup: true,
    inspect: (variables) =>
      inspectSwitch(variables, 'AUTH_IDENTITY_LINKING_ENABLED', [
        'AUTH_IDENTITY_LINKING_INTERNAL_URL',
        'AUTH_IDENTITY_LINKING_STATE_SECRET',
      ]),
  },
  { id: 'google', name: 'Entrar con Google', inspect: inspectGoogle },
  {
    id: 'captcha',
    name: 'Captcha (Cloudflare Turnstile)',
    inspect: (variables) => ({
      state: 'manual',
      problems: [],
      note:
        has(variables, 'NEXT_PUBLIC_TURNSTILE_SITE_KEY') ?
          'La app muestra el captcha: Supabase Auth debe tener encendido el mismo widget, con su clave secreta'
        : 'La app no muestra captcha: Supabase Auth también debe tenerlo apagado',
    }),
  },
  {
    id: 'auth-smtp',
    name: 'Correos de acceso (Supabase Auth)',
    inspect: () => ({
      state: 'manual',
      problems: [],
      note: 'Los envía Supabase, no la app: revisa el SMTP en Supabase → Authentication → Emails',
    }),
  },
  {
    id: 'webhooks',
    name: 'Webhooks salientes',
    inspect: (variables) =>
      inspectKey(
        variables,
        'WEBHOOK_WORKER_SECRET',
        'Revisa que Supabase Vault tenga el mismo valor en webhook_worker_secret',
      ),
  },
  {
    id: 'billing-reconciliation',
    name: 'Revisión periódica de cobros',
    inspect: (variables) =>
      inspectKey(
        variables,
        'BILLING_RECONCILIATION_SECRET',
        'Revisa que Supabase Vault tenga el mismo valor en billing_reconciliation_secret',
      ),
  },
  {
    id: 'sentry',
    name: 'Errores (Sentry)',
    inspect: (variables) => inspectKey(variables, 'NEXT_PUBLIC_SENTRY_DSN'),
  },
  {
    id: 'sentry-source-maps',
    name: 'Mapas de código en Sentry',
    inspect: (variables) =>
      inspectSwitch(variables, 'SENTRY_UPLOAD_SOURCE_MAPS', ['SENTRY_AUTH_TOKEN']),
  },
  {
    id: 'posthog',
    name: 'Analítica (PostHog)',
    inspect: (variables) => inspectKey(variables, 'NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN'),
  },
];

/** Reports every service from names and presence only; the result never carries a value. */
export function inspectServices(variables: Variables): ServiceReport[] {
  return SERVICES.map(({ id, name, required = false, stopsStartup = false, inspect }) => ({
    id,
    name,
    required,
    stopsStartup,
    ...inspect(variables),
  }));
}

/** One readable block per variable: what is wrong, what it is for and where to get it. */
export function describeProblem({ variable, reason, purpose, source }: ServiceProblem): string {
  return `  ${variable}: ${reason}\n    Para qué sirve: ${purpose}\n    Dónde conseguirla: ${source}`;
}

/** @throws {Error} with every half configured service; it names variables, never values. */
export function assertServices(
  variables: Variables,
  { includeRequired = false }: { includeRequired?: boolean } = {},
): void {
  if (variables.SKIP_ENV_VALIDATION === '1') return;
  const broken = inspectServices(variables).filter(
    ({ state, stopsStartup, required }) =>
      state === 'incomplete' && stopsStartup && (includeRequired || !required),
  );
  if (broken.length === 0) return;
  const details = broken.map(
    ({ name, required, problems }) =>
      `${name}${required ? '' : ' (voluntario: complétalo o borra sus variables)'}\n` +
      problems.map((item) => describeProblem(item)).join('\n'),
  );
  throw new Error(
    `Configuración incompleta. Corrige estas variables:\n\n${details.join('\n\n')}\n\n` +
      'Para ver el estado de todos los servicios: pnpm setup:check',
  );
}
