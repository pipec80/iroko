import { routing } from '@/i18n/routing-config';
import packageJson from '../../package.json';

/** Single source of truth for locale types — derived from routing.ts. */
export type AppLocale = (typeof routing.locales)[number];

/**
 * Central application configuration.
 * Change values here to re-skin the entire app without touching individual components.
 */
export type AppConfig = {
  /** Public product name shown in UI and metadata. */
  name: string;
  /** Short brand wordmark (used in navbar, sidebar, emails). */
  brand: string;
  /** One-line product description for metadata and OG tags. */
  description: string;
  /** Package version, read from package.json — never hardcode this elsewhere. */
  version: string;
  /** Primary support email address. */
  supportEmail: string;
  /** Default i18n locale. */
  defaultLocale: AppLocale;
  /** All available locales. */
  locales: typeof routing.locales;
  /**
   * Feature toggles — set to false to hide a module or vertical.
   * These are build-time constants: only inlined NEXT_PUBLIC_ variables may feed them.
   */
  features: {
    /** Show the Billing module (plan + invoices page). */
    billing: boolean;
    /** Projects availability at navigation, page and action boundaries; SQL/RLS remains independent. */
    projects: boolean;
    /** Show the Members module. */
    members: boolean;
    /** Show the Activity module (audit log viewer, owner/admin only). */
    activityLog: boolean;
    /** Show the cookie consent banner (GDPR/ePrivacy). Set false to hide it entirely. */
    cookieConsent: boolean;
    /** Enable PostHog product analytics. Still gated by analytics consent when true. */
    analytics: boolean;
    /** Show the post-signup onboarding wizard. false = onboarding_completed se asume completo. */
    onboarding: boolean;
    /** Offer native passkey login and management when Auth is configured for the same origin. */
    passkeys: boolean;
    /** Offer SAML sign-in for organizations with an enabled private provider mapping. */
    saml: boolean;
    /** Offer enrolled phone factors in addition to the existing authenticator flow. */
    phoneMfa: boolean;
    /** Offer SMS sign-in for accounts with a verified Auth phone and confirmed email. */
    phoneOtp: boolean;
    /** Per-vertical toggles. */
    verticals: {
      /** Robot example availability: navigation, route and actions; SQL roles remain independent. */
      robot: boolean;
    };
  };
  /** References to design system tokens (CSS variable names). */
  theme: {
    /** Primary brand color CSS var. */
    primaryColor: string;
    /** Accent color CSS var. */
    accentColor: string;
  };
};

/** Singleton app configuration. Import this anywhere; never import process.env directly. */
export const appConfig: AppConfig = {
  name: 'Iroko',
  brand: 'Iroko',
  description:
    'SaaS foundation in development with authentication, accounts, permissions and configurable integrations.',
  version: packageJson.version,
  supportEmail: 'pipec800@gmail.com',
  defaultLocale: routing.defaultLocale,
  locales: routing.locales,
  features: {
    // Off when no payment provider was chosen; next.config.ts derives it at build time.
    billing: process.env.NEXT_PUBLIC_BILLING_ENABLED !== 'false',
    // The reference Projects/editor surface is opt-in for acceptance (ADR 0005).
    projects: process.env.NEXT_PUBLIC_PROJECTS_ENABLED === 'true',
    members: true,
    activityLog: true,
    cookieConsent: true,
    analytics: true,
    onboarding: false,
    passkeys: process.env.NEXT_PUBLIC_AUTH_PASSKEYS_ENABLED === 'true',
    saml: process.env.NEXT_PUBLIC_AUTH_SAML_ENABLED === 'true',
    phoneMfa: process.env.NEXT_PUBLIC_AUTH_PHONE_MFA_ENABLED === 'true',
    phoneOtp: false,
    verticals: {
      // Opt-in for acceptance. Database access is governed separately by RLS.
      robot: process.env.NEXT_PUBLIC_ROBOT_ENABLED === 'true',
    },
  },
  theme: {
    primaryColor: 'var(--color-poppy)',
    accentColor: 'var(--color-cobalt)',
  },
};
