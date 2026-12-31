import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({ handle: vi.fn(), warn: vi.fn() }));

vi.mock('@/lib/billing/webhook-handler', () => ({ handleProviderWebhook: mocks.handle }));

vi.mock('@/lib/logger', () => ({ logger: { warn: mocks.warn } }));
vi.mock('@/lib/validation/upload-limits', () => ({ VERCEL_FUNCTION_BODY_LIMIT_BYTES: 64 }));

import { POST } from '../route';

function req(body: string, sig?: string) {
  return new Request('http://localhost/api/webhooks/mock', {
    method: 'POST',
    headers: sig ? { 'x-webhook-signature': sig } : {},
    body,
  });
}

describe('POST /api/webhooks/[provider]', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should pass provider, body and signature to the handler', async () => {
    mocks.handle.mockResolvedValue({ status: 200, body: { result: 'applied' } });
    const res = await POST(req('{"x":1}', 'sig'), {
      params: Promise.resolve({ provider: 'mock' }),
    });
    expect(res.status).toBe(200);
    expect(mocks.handle).toHaveBeenCalledWith('mock', '{"x":1}', 'sig');
  });

  it('should propagate the handler error status', async () => {
    mocks.handle.mockResolvedValue({ status: 400, body: { error: 'invalid_signature' } });
    const res = await POST(req('{}'), { params: Promise.resolve({ provider: 'mock' }) });
    expect(res.status).toBe(400);
  });

  it('rejects oversized UTF-8 bytes before passing a body to the provider handler', async () => {
    mocks.handle.mockResolvedValue({ status: 200, body: {} });
    const request = req(JSON.stringify({ text: 'á'.repeat(35) }));
    const result = await POST(request, { params: Promise.resolve({ provider: 'mock' }) });

    expect(result.status).toBe(413);
    expect(mocks.handle).not.toHaveBeenCalled();
  });

  it('passes the original UTF-8 text and whitespace through to the provider handler', async () => {
    mocks.handle.mockResolvedValue({ status: 200, body: {} });
    const rawBody = '{"text":"á"}\r\n';
    await POST(req(rawBody, 'sig'), { params: Promise.resolve({ provider: 'mock' }) });

    expect(mocks.handle).toHaveBeenCalledExactlyOnceWith('mock', rawBody, 'sig');
  });

  it.each([
    ['a missing id', '{"type":"payment"}', undefined, 0],
    ['a usable id', '{"id":123}', '123', 0],
    ['an id too large to read exactly', '{"id":123456789012345678901}', undefined, 1],
  ])('tells apart %s', async (_name, body, webhookId, warnings) => {
    mocks.handle.mockResolvedValue({ status: 200, body: {} });
    await POST(req(body), { params: Promise.resolve({ provider: 'mercadopago' }) });
    expect(mocks.handle).toHaveBeenCalledWith(
      'mercadopago',
      body,
      expect.any(String),
      expect.objectContaining({ webhookId }),
    );
    expect(mocks.warn).toHaveBeenCalledTimes(warnings);
  });
});
