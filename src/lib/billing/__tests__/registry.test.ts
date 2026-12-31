import { describe, it, expect, vi, afterEach } from 'vitest';
import { env } from '@/env';

vi.mock('@/env', () => ({
  env: {
    SITE_URL: 'http://localhost:3000',
    MOCK_BILLING_SECRET: 'cd'.repeat(32),
    BILLING_DEFAULT_PROVIDER: 'mock',
    STRIPE_SECRET_KEY: 'sk_test_x',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_x',
    MERCADOPAGO_ACCESS_TOKEN: 'TEST-token',
    MERCADOPAGO_WEBHOOK_SECRET: 'mp_webhook_test',
    LOG_LEVEL: 'silent',
  },
}));

import { getPaymentProvider, availableProviders, hasProviderCredentials } from '../registry';

describe('payment provider registry', () => {
  it('imports without payment secrets but rejects use without falling back', async () => {
    const saved = { ...env };
    Object.assign(env, {
      MOCK_BILLING_SECRET: undefined,
      STRIPE_SECRET_KEY: undefined,
      STRIPE_WEBHOOK_SECRET: undefined,
      MERCADOPAGO_ACCESS_TOKEN: undefined,
      MERCADOPAGO_WEBHOOK_SECRET: undefined,
    });
    try {
      vi.resetModules();
      const registry = await import('../registry');
      expect(registry.availableProviders()).toEqual([]);
      expect(() => registry.getPaymentProvider('mock')).toThrow('provider_not_configured');
      expect(() => registry.getPaymentProvider('stripe')).toThrow('provider_not_configured');
    } finally {
      Object.assign(env, saved);
    }
  });
  afterEach(() => {
    Object.assign(env, {
      NODE_ENV: 'test',
      ALLOW_MOCK_BILLING: undefined,
      BILLING_DEFAULT_PROVIDER: 'mock',
    });
  });
  it('hides and denies explicit mock access in production with a real default', () => {
    Object.assign(env, { NODE_ENV: 'production', BILLING_DEFAULT_PROVIDER: 'stripe' });
    expect(availableProviders()).not.toContain('mock');
    expect(() => getPaymentProvider('mock')).toThrow('mock_billing_disabled');
    expect(getPaymentProvider().name).toBe('stripe');
    Object.assign(env, { ALLOW_MOCK_BILLING: 'true' });
    expect(availableProviders()).toContain('mock');
    expect(getPaymentProvider('mock').name).toBe('mock');
  });
  it('should always expose the mock provider', () => {
    expect(availableProviders()).toContain('mock');
  });

  it('should return the mock provider by default', () => {
    expect(getPaymentProvider().name).toBe('mock');
  });

  it('rejects use when no provider was chosen', () => {
    Object.assign(env, { BILLING_DEFAULT_PROVIDER: undefined });
    expect(() => getPaymentProvider()).toThrow('provider_not_configured');
  });

  it('should throw for an unknown provider name', () => {
    expect(() => getPaymentProvider('nonexistent')).toThrow('provider_not_configured');
  });

  it('mock createCheckout returns a signed mock-checkout url', async () => {
    const provider = getPaymentProvider('mock');
    const { url } = await provider.createCheckout({
      accountId: 'a1',
      customerEmail: 'owner@example.com',
      planSlug: 'pro',
      interval: 'month',
      successUrl: 'https://app/ok',
      cancelUrl: 'https://app/no',
    });
    expect(url).toContain('/billing/mock-checkout');
    expect(url).toContain('data=');
  });

  it('mock verifyWebhook rejects a tampered body', async () => {
    const provider = getPaymentProvider('mock');
    expect(await provider.verifyWebhook('{"not":"signed"}', 'bad-sig')).toBeNull();
  });

  it('should register stripe only when its API and webhook secrets are set', () => {
    expect(availableProviders()).toContain('stripe');
  });

  it('should register mercadopago only when its API credentials and delivery URL are set', () => {
    expect(availableProviders()).toContain('mercadopago');
  });

  it('fails closed when a real provider has only one of its required credentials', () => {
    expect(
      hasProviderCredentials('stripe', {
        STRIPE_SECRET_KEY: 'sk_test_x',
      }),
    ).toBe(false);
    expect(
      hasProviderCredentials('mercadopago', {
        MERCADOPAGO_WEBHOOK_SECRET: 'mp_webhook_test',
      }),
    ).toBe(false);
    expect(
      hasProviderCredentials('mercadopago', {
        MERCADOPAGO_ACCESS_TOKEN: 'TEST-token',
      }),
    ).toBe(false);
    expect(
      hasProviderCredentials('mercadopago', {
        MERCADOPAGO_ACCESS_TOKEN: 'TEST-token',
        MERCADOPAGO_WEBHOOK_SECRET: 'mp_webhook_test',
      }),
    ).toBe(true);
  });
});
