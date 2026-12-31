import type { NextConfig } from 'next';
import withBundleAnalyzer from '@next/bundle-analyzer';
import { withSentryConfig } from '@sentry/nextjs/config';
import createNextIntlPlugin from 'next-intl/plugin';

import { DEFAULT_POSTHOG_HOST, posthogHosts } from './src/lib/analytics/posthog-hosts';
import { assertServices, isBillingConfigured } from './src/lib/config/services';
import { isLocalValidation } from './src/lib/local-validation';
import { isSentryUploadAuthorized } from './src/lib/sentry-build-policy';

const withNextIntl = createNextIntlPlugin();
// `next dev`, `next build` and `next start` all load this file, so a half configured
// service stops here. Required variables wait for src/instrumentation.ts: type
// generation loads this file without them.
assertServices(process.env);
const localValidation = isLocalValidation(process.env);
// Absent when only types are generated; src/env.ts requires it to run the app.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
if (
  process.env.SENTRY_UPLOAD_SOURCE_MAPS &&
  !['true', 'false'].includes(process.env.SENTRY_UPLOAD_SOURCE_MAPS)
) {
  throw new Error('SENTRY_UPLOAD_SOURCE_MAPS must be true, false or absent.');
}
const sentryUploadAuthorized = isSentryUploadAuthorized({
  uploadSourceMaps: process.env.SENTRY_UPLOAD_SOURCE_MAPS,
  ci: process.env.CI,
  tokenPresent: Boolean(process.env.SENTRY_AUTH_TOKEN),
  localValidation,
  githubRepository: process.env.GITHUB_REPOSITORY,
  githubRef: process.env.GITHUB_REF,
  githubEvent: process.env.GITHUB_EVENT_NAME,
  vercel: process.env.VERCEL,
  vercelEnv: process.env.VERCEL_ENV,
  vercelProjectId: process.env.VERCEL_PROJECT_ID,
  trustedGithubRepository: process.env.SENTRY_UPLOAD_GITHUB_REPOSITORY,
  trustedVercelProjectId: process.env.SENTRY_UPLOAD_VERCEL_PROJECT_ID,
});
const posthog = posthogHosts(process.env.POSTHOG_HOST || DEFAULT_POSTHOG_HOST);

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_LOCAL_VALIDATION: String(localValidation),
    NEXT_PUBLIC_POSTHOG_UI_HOST: posthog.ui,
    NEXT_PUBLIC_BILLING_ENABLED: String(isBillingConfigured(process.env)),
  },
  // Off because the CSP in src/proxy.ts uses a per-request nonce: scripts in a
  // prerendered static shell have no access to it, so the browser would block them
  // (nextjs.org/docs/app/guides/content-security-policy, "Static vs Dynamic Rendering").
  cacheComponents: false,
  poweredByHeader: false,
  devIndicators: {
    position: 'bottom-right',
  },
  logging:
    process.env.NODE_ENV === 'development' ?
      { fetches: { fullUrl: true }, browserToTerminal: true }
    : undefined,
  pageExtensions: ['ts', 'tsx'],
  images: {
    // Node.js uses its own CA bundle (not the Windows cert store), so in dev
    // environments with SSL-inspection proxies the server-side fetch inside
    // /_next/image fails.  Disabling optimization in dev makes the <Image>
    // component emit a plain <img> that the browser fetches directly — no
    // Node.js TLS involved.
    unoptimized: process.env.NODE_ENV !== 'production',
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
        port: '',
        pathname: '/**',
      },
      // Public files of this project only: any other Supabase project is a foreign host.
      ...(supabaseUrl ? [new URL('/storage/v1/object/public/**', supabaseUrl)] : []),
    ],
  },
  reactCompiler: true,
  serverExternalPackages: ['exceljs'],
  typedRoutes: true,
  trailingSlash: false,
  // Required by the PostHog reverse-proxy rewrites below (posthog.com/docs/advanced/proxy/nextjs).
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: '/ingest/static/:path*', destination: `${posthog.assets}/static/:path*` },
      { source: '/ingest/:path*', destination: `${posthog.ingest}/:path*` },
    ];
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  experimental: {
    serverActions: {
      // Vercel Functions reject request bodies above 4.5 MB (see upload-limits.ts).
      bodySizeLimit: '4.5mb',
    },
    turbopackFileSystemCacheForDev: true,
    turbopackFileSystemCacheForBuild: true,
    typedEnv: true,
  },
};

const baseConfig = withBundleAnalyzer({
  enabled: process.env.ANALYZE === 'true',
})(withNextIntl(nextConfig));

export default localValidation ? baseConfig : (
  withSentryConfig(baseConfig, {
    org: process.env.SENTRY_ORG || 'iroko',
    project: process.env.SENTRY_PROJECT || 'iroko',

    // Route Sentry requests through your server (avoids ad-blockers)
    tunnelRoute: '/sentry-tunnel',

    // Sube más source maps para mejor stack traces en el cliente
    widenClientFileUpload: true,

    // An inherited token alone never authorizes build-time provider effects.
    authToken: sentryUploadAuthorized ? process.env.SENTRY_AUTH_TOKEN : undefined,
    sourcemaps: { disable: !sentryUploadAuthorized },
    release: { create: sentryUploadAuthorized, finalize: sentryUploadAuthorized },
    telemetry: sentryUploadAuthorized,
    // Turbopack otherwise initializes the native CLI even with all effects off.
    useRunAfterProductionCompileHook: sentryUploadAuthorized,

    // Silencia output de Sentry en local; en CI sí muestra (para detectar errores de upload)
    silent: process.env.CI !== 'true',

    webpack: {
      // Quita el logger de Sentry del bundle de cliente (~3.5KB)
      treeshake: { removeDebugLogging: true },
      // Monitoreo automático de cron jobs en Vercel
      automaticVercelMonitors: sentryUploadAuthorized,
      unstable_sentryWebpackPluginOptions: { disable: !sentryUploadAuthorized },
    },
  })
);
