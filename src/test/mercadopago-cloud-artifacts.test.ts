// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { must } from '@/test/must';

const harness = vi.hoisted(() => ({
  scenario: undefined as undefined | ((args: { page: unknown }) => Promise<void>),
  capture: undefined as unknown,
  post: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock('@playwright/test', () => {
  const test = Object.assign(
    (_name: string, callback: (args: { page: unknown }) => Promise<void>) => {
      harness.scenario = callback;
    },
    {
      skip: vi.fn(),
      use: (policy: unknown) => {
        harness.capture = policy;
      },
    },
  );
  return {
    test,
    expect,
    request: {
      newContext: vi.fn(async () => ({ post: harness.post, dispose: harness.dispose })),
    },
  };
});

import './e2e/mercadopago-cloud-acceptance.spec';
import { MERCADOPAGO_PRODUCTION_URL } from './e2e/mercadopago-cloud-acceptance-config';

function configureCloudFixture() {
  vi.stubEnv('PLAYWRIGHT_BASE_URL', MERCADOPAGO_PRODUCTION_URL);
  vi.stubEnv('MERCADOPAGO_CLOUD_ACCEPTANCE', '1');
  vi.stubEnv('IROKO_E2E_TEST_USER_EMAIL', 'fixture@example.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'sb_secret_fixture_canary');
}

describe('Cloud acceptance credential containment', () => {
  it('disables every browser capture for the privileged scenario', () => {
    expect(harness.capture).toEqual({ trace: 'off', screenshot: 'off', video: 'off' });
  });

  it('does not reflect transport headers or OTP URLs in public failure output', async () => {
    configureCloudFixture();
    harness.post.mockRejectedValueOnce(
      new Error('apikey: sb_secret_fixture_canary token_hash=canary'),
    );
    try {
      await expect(must(harness.scenario)({ page: {} })).rejects.toThrow(
        /^mercadopago_cloud_acceptance_scenario_failed$/,
      );
      expect(harness.dispose).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('exchanges the raw HTTP token through the application before checkout', async () => {
    configureCloudFixture();
    harness.post.mockResolvedValueOnce({
      status: () => 200,
      json: async () => ({ hashed_token: 'fixture-hash' }),
    });
    const confirm = vi.fn(async () => ({ status: () => 302 }));
    const stopBeforeCheckout = vi.fn(async () => {
      throw new Error('fixture_stop_before_checkout');
    });
    const page = {
      request: { get: confirm },
      goto: vi.fn(),
      waitForURL: vi.fn(),
      getByTestId: () => ({ click: stopBeforeCheckout }),
    };
    try {
      if (!harness.scenario) throw new Error('scenario not registered');
      await expect(harness.scenario({ page })).rejects.toThrow(
        'mercadopago_cloud_acceptance_scenario_failed',
      );
      expect(confirm).toHaveBeenCalledWith(
        '/es/auth/confirm?token_hash=fixture-hash&type=magiclink&next=/es/dashboard/billing',
        { maxRedirects: 0 },
      );
      expect(stopBeforeCheckout).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('reports an invalid successful Auth response without leaking its contents', async () => {
    configureCloudFixture();
    harness.post.mockResolvedValueOnce({
      status: () => 200,
      json: async () => ({ unexpected: 'fixture-canary' }),
    });
    try {
      if (!harness.scenario) throw new Error('scenario not registered');
      await expect(harness.scenario({ page: {} })).rejects.toThrow(
        /^mercadopago_cloud_acceptance_invalid_generate_link_response$/,
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('never uploads the raw Cloud browser report', () => {
    const workflow = readFileSync('.github/workflows/mercadopago-sandbox-acceptance.yml', 'utf8');
    expect(workflow).toContain('--reporter=line --trace=off');
    expect(workflow).toContain(`PLAYWRIGHT_BASE_URL: ${MERCADOPAGO_PRODUCTION_URL}\n`);
    expect(workflow).not.toContain('path: playwright-report/');
    const nightly = readFileSync('.github/workflows/nightly.yml', 'utf8');
    expect(nightly).not.toContain('name: nightly-playwright-report');
  });
});
