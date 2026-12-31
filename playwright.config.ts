import { existsSync, readFileSync } from 'fs';

import { defineConfig, devices } from '@playwright/test';
import { appConfig } from './src/config/app.config';
import {
  cloudCapturePolicy,
  cloudProtectionStatePath,
  isCloudBrowserTarget,
} from './src/test/cloud-protection';
import { offeredE2eScope } from './src/test/e2e-scope';

// .env.local is loaded by Next.js for the dev server automatically, but Playwright
// test workers are separate Node.js processes that don't inherit those vars. Load
// it here so tests can access SUPABASE_SECRET_KEY and other server-side secrets.
if (existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf-8').split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)/);
    if (!m) continue;
    const [, key, raw] = m;
    if (key && raw && !process.env[key]) process.env[key] = raw.replace(/^(['"])(.*)\1$/, '$2');
  }
}

// E2E: desactivar Turnstile — Chromium headless no soporta el widget.
// Misma estrategia que CI: sin la variable, CaptchaField no renderiza nada
// y captchaReady arranca en true → botones habilitados desde el inicio.
delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

const hosted = isCloudBrowserTarget(process.env.PLAYWRIGHT_BASE_URL);
const protectedCloud = hosted && Boolean(process.env.VERCEL_AUTOMATION_BYPASS_SECRET);

/**
 * Playwright configuration for Next.js E2E testing.
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './src/test/e2e',
  // Shared by local/CI selection: exclusions replace deferred UI positives.
  // Direct SQL/Storage authorization cases remain selected, preserving RLS evidence.
  ...offeredE2eScope({
    projects: appConfig.features.projects,
    robot: appConfig.features.verticals.robot,
  }),
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: hosted ? 'line' : 'html',
  ...(protectedCloud ? { globalSetup: './src/test/cloud-protection-setup.ts' } : {}),
  use: {
    // PLAYWRIGHT_BASE_URL overrides local default — used by nightly production monitoring.
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000',
    ...cloudCapturePolicy(hosted),
    // Only a host-scoped cookie reaches browser workers, never bypass headers.
    ...(protectedCloud ? { storageState: cloudProtectionStatePath(__dirname) } : {}),
  },

  /* Configure projects for major browsers.
   * `pnpm test:e2e` pins --project=chromium (the full suite, for speed —
   * running every spec on every configured project by default would double
   * CI time). `pnpm test:e2e:webkit` pins --project=webkit --grep @smoke:
   * those are the read-only, no-auth-fixture flows already safe against
   * production, so they're cheap to duplicate across a second engine
   * without re-running the full ~4-8 min E2E suite.
   */
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],

  // Skip local server when PLAYWRIGHT_BASE_URL is set (production monitoring)
  ...(process.env.PLAYWRIGHT_BASE_URL ?
    {}
  : {
      webServer: {
        command:
          'cross-env NODE_ENV=production pnpm build && cross-env NODE_ENV=production pnpm start --hostname 127.0.0.1',
        url: 'http://localhost:3000/es/login',
        // An existing server on port 3000 may run a different build or fixture profile.
        reuseExistingServer: false,
        timeout: 180_000,
        stdout: 'pipe',
        stderr: 'pipe',
        env: {
          MOCK_BILLING_FIXTURE: 'true',
          NEXT_PUBLIC_TURNSTILE_SITE_KEY: '',
          // O2T-07: builds run outside Vercel (environment=local) and send no
          // analytics unless opted in; analytics.spec.ts intercepts /ingest and
          // posthog-js drops headless traffic, so nothing reaches PostHog.
          NEXT_PUBLIC_ANALYTICS_LOCAL_CAPTURE: 'true',
          HOSTNAME: 'localhost',
          PORT: '3000',
        },
      },
    }),
});
