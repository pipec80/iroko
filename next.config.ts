import type { NextConfig } from 'next';
import withBundleAnalyzer from '@next/bundle-analyzer';
import { withSentryConfig } from '@sentry/nextjs/config';
import createNextIntlPlugin from 'next-intl/plugin';

import { isLocalValidation } from './src/lib/local-validation';
import { isSentryUploadAuthorized } from './src/lib/sentry-build-policy';

const withNextIntl = createNextIntlPlugin();
const localValidation = isLocalValidation(process.env);
if (
  process.env.SENTRY_UPLOAD_SOURCE_MAPS !== undefined &&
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
});

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_LOCAL_VALIDATION: String(localValidation) },
  // cacheComponents (PPR) deshabilitado: incompatibilidad confirmada y documentada
  // por next-intl (github.com/amannn/next-intl/issues/1493) — con cacheComponents
  // activo, el shell estático se genera una sola vez y sirve el mismo locale para
  // TODAS las URLs de idioma (bug real detectado en F3-C5). next/root-params
  // resolvería esto manteniendo PPR, pero aún tiene un issue abierto del lado
  // cliente (BaseLink/usePathname + Suspense) al momento de este fix — se prefiere
  // la opción estable (SSR normal) hasta que la integración madure.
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
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        port: '',
        pathname: '/storage/v1/object/public/**',
      },
      {
        protocol: 'http',
        hostname: '127.0.0.1',
        port: '54321',
        pathname: '/storage/v1/object/public/**',
      },
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '54321',
        pathname: '/storage/v1/object/public/**',
      },
      {
        protocol: 'https',
        hostname: 'api.dicebear.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'www.gstatic.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'upload.wikimedia.org',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'i.pravatar.cc',
        port: '',
        pathname: '/**',
      },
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
      {
        source: '/ingest/static/:path*',
        destination: 'https://us-assets.i.posthog.com/static/:path*',
      },
      { source: '/ingest/:path*', destination: 'https://us.i.posthog.com/:path*' },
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
    org: 'iroko',
    project: 'iroko',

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
