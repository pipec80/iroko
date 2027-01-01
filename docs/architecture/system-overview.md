# System Overview

MVP direction accepted 2026-10-28: [ADR0005](../adr/0005-replicable-saas-mvp-and-bounded-acceptance.md).
The reusable SaaS core precedes any Robot/client vertical. Existing runtime
boundaries remain; no new architecture, provider or generic plugin engine is
introduced. Editor/Robot exclusion has configuration/authorization guards and
unit evidence under015-T1 (2026-10-29); bounded local browser exclusion passed2/2
later that day. Independent composition/reuse was accepted locally in015 on
2026-11-10;016 technical acceptance closed under the2026-11-17 ADR0005 amendment.
Provider acceptance remains separately in011, with billing enabled.
This map does not establish acceptance of the deferred modules themselves.

Status: current architectural map with explicitly marked planned areas
Architectural baseline reviewed:2026-09-24. Acceptance pointers synchronized:
2026-11-17; no new implementation or runtime audit.

## Purpose and boundary

Iroko is an internal-first SaaS foundation built as a modular monolith. The web
application owns presentation and application orchestration; Supabase owns
identity, persistent data, row-level authorization, migrations, and background
Edge Functions. External services provide delivery, analytics, observability,
and payments.

The [product strategy](product-strategy.md) defines the reusable foundation's
promise and minimal complete integrations. Supabase-first does not require
every application worker to execute in an Edge Function.

The [foundation recipes](../modules/foundation-recipes.md) map extension points
to the current modules. The [independent installation guide](../runbooks/independent-installation.md)
defines the derived setup and upgrade contract. Its T3 local drill has
[bounded acceptance evidence](../quality/reusable-foundation-evidence.md);
that result does not certify commercial installation or all provider operations.

This overview describes stable boundaries. The
[execution-plan index](../exec-plans/README.md) explains active, deferred and
completed work, while decision rationale belongs in [ADRs](../adr/).

## System context

```text
Visitors / members / tenant administrators
                    |
                    v
          Next.js application (Vercel)
             |        |         |
             |        |         +--> Observability and analytics
             |        +------------> Payment providers
             v
       Supabase Auth + PostgreSQL + RLS
                    |
                    +---------------> Edge Functions / email worker
```

The deployment labels show the intended/current integration shape, not a fresh
cloud-health assertion. Live external behavior is **[NO VERIFICADO]** in this
documentation pass.

## Main building blocks

### Web application

- `src/app/[locale]/(public)`: public marketing routes.
- `src/app/[locale]/(auth)`: authentication and confirmation routes.
- `src/app/[locale]/dashboard`: protected product routes.
- `src/proxy.ts`: locale routing, CSP construction, and edge security headers.
  The project intentionally has no `middleware.ts`.
- `src/components`, `src/hooks`, and `src/lib`: shared UI, client behavior, and
  domain/application services.
- `src/env.ts`: validated environment-variable contract.

### Data and authorization

- `supabase/migrations`: executable, ordered database change history.
- `supabase/schemas`: human-readable mirrors of current schema intent while the
  documented Windows diff limitation remains.
- PostgreSQL RLS is the tenant-data authorization boundary. UI filtering and
  route guards improve UX but do not replace database authorization.
- Generated database types live in `src/types/database.ts`.

[Plan 010](../exec-plans/completed/010-tenant-isolation-and-regression-tests.md)
records the completed remediation for its Storage, checkout and invitation
tenant-isolation gaps, plus regression coverage. This evidence does not prove
that every tenant boundary outside that explicit scope is remediated.

### Background and external integrations

- Supabase Edge Functions include the email queue worker.
- Billing recovery/reconciliation run in the existing Node route, invoked by
  Supabase `pg_cron`/`pg_net`; PostgreSQL owns durable state. The reducer is not
  duplicated into Deno. See [ADR 0003](../adr/0003-mercadopago-reliability-boundaries.md).
- Sentry handles error reporting; Pino handles structured server logging.
- PostHog handles product analytics.
- Billing Platform v2 defines a provider-neutral core and staged provider
  certification. Stripe, Paddle, Lemon Squeezy, and Mercado Pago support must
  be described according to the
  [deferred Plan 011 evidence](../exec-plans/deferred/011-billing/README.md),
  not assumed from provider-specific code alone.

## Authentication capability profiles

Iroko keeps two auth profiles. The local profile (Supabase in Docker) can
exercise every method, so it doubles as the reference for a future
self-hosted install. The Cloud profile (`[remotes.iroko]` in
`supabase/config.toml` plus Vercel flags) enables only what the Supabase Free
plan offers as generally available. Anything else stays off at the route and
action boundary, not only in documentation
([ADR 0005](../adr/0005-replicable-saas-mvp-and-bounded-acceptance.md)).

| Method           | Local / self-hosted    | Cloud Free     | Why off in Cloud                   | Switch                                                        |
| ---------------- | ---------------------- | -------------- | ---------------------------------- | ------------------------------------------------------------- |
| Email + password | On                     | On             | —                                  | `[auth.email]`                                                |
| Email OTP        | On                     | On (primary)   | —                                  | `AUTH_EMAIL_OTP_ENABLED` + `otp/` templates                   |
| Google OAuth     | Off until enabled      | On             | —                                  | `[auth.external.google]`                                      |
| TOTP MFA         | On                     | On             | —                                  | `[auth.mfa.totp]`                                             |
| Magic link       | On                     | Off            | Product choice: OTP replaces it    | `AUTH_MAGIC_LINK_ENABLED`                                     |
| Passkeys         | On (`rp_id` localhost) | Off            | Beta in Cloud                      | `[auth.passkey]`, `NEXT_PUBLIC_AUTH_PASSKEYS_ENABLED`         |
| OAuth Server     | To be tested           | Off            | Beta in Cloud                      | `[auth.oauth_server]` (commented)                             |
| SMS MFA          | On (test receiver)     | Off            | Pro plan                           | `[auth.mfa.phone]`, `NEXT_PUBLIC_AUTH_PHONE_MFA_ENABLED`      |
| Phone OTP        | On (test receiver)     | Off            | Needs a paid SMS provider (Twilio) | `[auth.sms]`                                                  |
| SAML SSO         | On (Keycloak)          | Off            | Pro plan `[NO VERIFICADO]`         | `NEXT_PUBLIC_AUTH_SAML_ENABLED` (`/sso` answers 404 when off) |
| Web3 wallet      | To be confirmed        | Not configured | `[NO VERIFICADO]`                  | —                                                             |

Email templates map one-to-one to the enabled methods. In Cloud the
`otp/confirmation.html` and `otp/magic_link.html` variants send only the code;
the base templates (link flow) serve the local profile. Recovery, email change
and invitations use links in both profiles. Per-method evidence lives in the
`docs/audits/2026-12-01-iroko-auth-0*` audits.

Every email is written in the recipient's language (`es`, `en`, `pt`, `fr`;
Spanish when unknown). `profiles.locale` is the source. A database trigger copies
it to `raw_user_meta_data.app_locale`, the only account field the Supabase Auth
templates and subjects can read. App emails (`src/lib/email`) take their texts from
the `Emails` messages. The user can edit that metadata: it picks a text, never a
permission. A new language needs its texts in `messages/`, in every file of
`supabase/templates/` and in the subjects of `supabase/config.toml`;
`auth-templates.test.ts` fails when one is missing.

## Key runtime flows

1. `src/proxy.ts` establishes locale and security headers before route
   handling.
2. Server-side application code obtains the Supabase identity and executes
   typed operations.
3. PostgreSQL/RLS enforces the final data-access boundary.
4. Provider callbacks and asynchronous work enter through bounded server or
   Edge Function interfaces and must be idempotent where retries are possible.
5. Logs, errors, and product events are sent through their configured
   observability boundaries without exposing secrets or personal data.

## Change map

| If changing                                               | Read first                                                                                                                                                                                            |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tenant membership, authorization, or RLS                  | [Completed Plan 010](../exec-plans/completed/010-tenant-isolation-and-regression-tests.md) and relevant migrations/tests                                                                              |
| Billing contracts or providers                            | [Billing Platform v2 design](billing-platform-v2-design.md) and [deferred Plan 011 evidence](../exec-plans/deferred/011-billing/README.md)                                                            |
| Security or pricing truth                                 | [Plan 012](../exec-plans/completed/012-security-hardening-and-pricing-truth.md)                                                                                                                       |
| Commercial readiness                                      | [Deferred Plan 013](../exec-plans/deferred/013-launch-readiness-roadmap.md)                                                                                                                           |
| Completion claims                                         | [Definition of Done](../quality/definition-of-done.md) and the plan's acceptance evidence                                                                                                             |
| Adaptation, module availability, installation or upgrades | [Product strategy](product-strategy.md), [reuse audit](../audits/2026-09-24-reusable-saas-readiness.md) and completed local [Plan 015](../exec-plans/completed/015-reusable-foundation-acceptance.md) |

## Deliberate non-claims

- This is not a microservice architecture.
- A configured integration is not necessarily certified in production.
- A completed historical plan is not automatically fresh runtime evidence.
- Commercial packaging, installation, support, licensing, and upgrade guarantees
  are not yet product capabilities.
