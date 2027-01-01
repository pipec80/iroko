import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  getActiveAccountId: vi.fn(),
  requireAccountRole: vi.fn().mockResolvedValue(undefined),
  rpc: vi.fn(),
  storageUpload: vi.fn(),
  storageRemove: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('@/lib/active-account', () => ({
  getActiveAccountId: mocks.getActiveAccountId,
  requireAccountRole: mocks.requireAccountRole,
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn().mockResolvedValue({
    rpc: mocks.rpc,
    storage: {
      from: () => ({ upload: mocks.storageUpload, remove: mocks.storageRemove }),
    },
  }),
}));
vi.mock('@sentry/nextjs', () => ({ withScope: vi.fn(), captureException: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { warn: mocks.warn } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { MAX_UPLOAD_BYTES, MAX_UPLOAD_EXTRA_FIELD_BYTES } from '@/lib/validation/upload-limits';

import { getOrgLogo, updateOrgLogo, removeOrgLogo } from '../actions-logo';

describe('getOrgLogo', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should return the logo path of the active account', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.rpc.mockResolvedValue({
      data: [{ account_id: 'acc-1', logo_url: 'org-assets/acc-1/logo.png' }],
      error: null,
    });
    const res = await getOrgLogo('acc-1');
    expect(res.data?.logoUrl).toBe('org-assets/acc-1/logo.png');
  });

  it('should return an error when there is no active account', async () => {
    mocks.getActiveAccountId.mockResolvedValue(null);
    const res = await getOrgLogo('acc-1');
    expect(res.data).toBeNull();
    expect(res.error).toBe('no_active_account');
  });

  it('does not read the logo for a different active account', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-2');
    await expect(getOrgLogo('acc-1')).resolves.toEqual({ data: null, error: 'fetch_failed' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('distinguishes an absent membership from an account with no logo', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.rpc
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [{ account_id: 'acc-1', logo_url: null }], error: null });
    await expect(getOrgLogo('acc-1')).resolves.toEqual({ data: null, error: 'not_found' });
    await expect(getOrgLogo('acc-1')).resolves.toEqual({ data: { logoUrl: null } });
  });
});

describe('updateOrgLogo', () => {
  beforeEach(() => vi.clearAllMocks());

  it('should return no_file when no file is provided', async () => {
    const fd = new FormData();
    const res = await updateOrgLogo({}, fd);
    expect(res.error).toBe('no_file');
  });

  it('rejects an oversized logo and oversized extra field before accessing Storage', async () => {
    const large = new File(['x'], 'logo.png', { type: 'image/png' });
    Object.defineProperty(large, 'size', { value: MAX_UPLOAD_BYTES + 1 });
    const fd = new FormData();
    fd.set('logo', large);
    expect((await updateOrgLogo({}, fd)).error).toBe('file_too_large');
    fd.set('logo', new File(['x'], 'logo.png', { type: 'image/png' }));
    fd.set('extra', 'x'.repeat(MAX_UPLOAD_EXTRA_FIELD_BYTES + 1));
    expect((await updateOrgLogo({}, fd)).error).toBe('file_too_large');
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  function makeLogoForm(
    contents = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
    type = 'image/png',
  ) {
    const fd = new FormData();
    const file = new File([new Uint8Array(contents)], 'logo.png', { type });
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => Uint8Array.from(contents).buffer,
    });
    fd.set('logo', file);
    fd.set('accountId', 'acc-1');
    return fd;
  }

  it('rejects a logo selected for a different account before uploading', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-2');
    mocks.storageUpload.mockResolvedValue({ error: null });
    mocks.rpc.mockResolvedValue({ error: null });
    expect(await updateOrgLogo({}, makeLogoForm())).toEqual({ error: 'update_failed' });
    expect(mocks.storageUpload).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('rejects declared PNG bytes that are not an image', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.storageUpload.mockResolvedValue({ error: null });
    mocks.rpc.mockResolvedValue({ error: null });
    const result = await updateOrgLogo({}, makeLogoForm(Buffer.from('not a PNG')));
    expect(result.error).toBe('invalid_mime');
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it('uploads each replacement under a distinct non-overwriting path', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.storageUpload.mockResolvedValue({ error: null });
    mocks.rpc.mockResolvedValue({ error: null });
    await updateOrgLogo({}, makeLogoForm());
    await updateOrgLogo({}, makeLogoForm());
    const [first, second] = mocks.storageUpload.mock.calls;
    expect(first?.[0]).toMatch(/^acc-1\/logo-[a-f0-9-]+\.webp$/);
    expect(second?.[0]).not.toBe(first?.[0]);
    expect(second?.[2]).toMatchObject({ upsert: false, contentType: 'image/webp' });
    expect(mocks.rpc).toHaveBeenLastCalledWith('set_account_logo', {
      p_account_id: 'acc-1',
      p_path: `org-assets/${second?.[0]}`,
    });
  });

  it('rejects a non-admin before decoding or uploading a logo', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.requireAccountRole.mockRejectedValueOnce(new Error('not_authorized'));
    expect((await updateOrgLogo({}, makeLogoForm())).error).toBe('upload_failed');
    expect(mocks.storageUpload).not.toHaveBeenCalled();
  });

  it.each([
    { error: { status: 413, message: 'upload service message' }, expected: 'file_too_large' },
    { error: { statusCode: '413', message: 'legacy SDK error' }, expected: 'file_too_large' },
    { error: { code: 'EntityTooLarge', message: 'legacy API error' }, expected: 'file_too_large' },
    { error: { status: 403, message: 'storage denied this path' }, expected: 'upload_failed' },
  ])(
    'returns a public error before attempting to publish ($expected)',
    async ({ error, expected }) => {
      mocks.getActiveAccountId.mockResolvedValue('acc-1');
      mocks.storageUpload.mockResolvedValue({ error });
      const result = await updateOrgLogo({}, makeLogoForm());
      expect(result.error).toBe(expected);
      expect(mocks.rpc).not.toHaveBeenCalled();
    },
  );

  it('keeps the candidate when the reference request throws an uncertain error', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.storageUpload.mockResolvedValue({ error: null });
    mocks.rpc.mockRejectedValueOnce(new Error('transport diagnostic with a private object path'));
    await expect(updateOrgLogo({}, makeLogoForm())).resolves.toEqual({
      error: 'update_failed',
    });
    expect(mocks.storageRemove).not.toHaveBeenCalled();
  });

  it('correlates cleanup failure without including raw provider diagnostics', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.storageUpload.mockResolvedValue({ error: null });
    mocks.rpc.mockResolvedValue({ error: { code: '42501', message: 'private database detail' } });
    mocks.storageRemove.mockRejectedValueOnce(new Error('private cleanup diagnostic'));
    expect((await updateOrgLogo({}, makeLogoForm())).error).toBe('update_failed');
    expect(mocks.warn.mock.calls).toEqual([
      [
        expect.objectContaining({
          operationId: expect.any(String),
          stage: 'reference',
          reason: 'write_rejected',
        }),
        'Brand image operation failed',
      ],
      [
        expect.objectContaining({
          operationId: mocks.warn.mock.calls[0]?.[0].operationId,
          stage: 'cleanup',
          reason: 'remove_failed',
        }),
        'Brand image operation failed',
      ],
    ]);
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('private');
  });

  it('keeps the winning reference when a competing replacement fails later', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.storageUpload.mockResolvedValue({ error: null });
    mocks.storageRemove.mockResolvedValue({ error: null });
    const entered = Promise.withResolvers<void>();
    const rejectFirst = Promise.withResolvers<{ error: { code: string; message: string } }>();
    const current: { path?: string } = {};
    mocks.rpc.mockImplementationOnce(() => {
      entered.resolve();
      return rejectFirst.promise;
    });
    mocks.rpc.mockImplementationOnce(async (_name, { p_path }: { p_path: string }) => {
      current.path = p_path;
      return { error: null };
    });

    const first = updateOrgLogo({}, makeLogoForm());
    await entered.promise;
    const winner = await updateOrgLogo({}, makeLogoForm());
    rejectFirst.resolve({ error: { code: '42501', message: 'write rejected' } });
    expect((await first).success).toBeUndefined();

    const [failedUpload, winningUpload] = mocks.storageUpload.mock.calls;
    expect(winningUpload?.[0]).not.toBe(failedUpload?.[0]);
    expect(winner.success).toBe('logo_updated');
    expect(current.path).toBe(`org-assets/${winningUpload?.[0]}`);
    expect(mocks.storageRemove).toHaveBeenCalledExactlyOnceWith([failedUpload?.[0]]);
  });

  it.each([
    { width: 1, outcome: 'logo_updated' },
    { width: 5000, outcome: 'invalid_mime' },
  ])(
    'validates SVG dimensions and publishes accepted SVG as WebP ($width)',
    async ({ width, outcome }) => {
      mocks.getActiveAccountId.mockResolvedValue('acc-1');
      mocks.storageUpload.mockResolvedValue({ error: null });
      mocks.rpc.mockResolvedValue({ error: null });
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width}"><rect width="1" height="1" fill="red"/></svg>`;
      const result = await updateOrgLogo({}, makeLogoForm(Buffer.from(svg), 'image/svg+xml'));
      if (outcome === 'invalid_mime') {
        expect(result.error).toBe(outcome);
        expect(mocks.storageUpload).not.toHaveBeenCalled();
      } else {
        expect(result.success).toBe(outcome);
        expect(mocks.storageUpload).toHaveBeenCalledWith(
          expect.stringMatching(/\.webp$/),
          expect.objectContaining({ type: 'image/webp' }),
          expect.objectContaining({ contentType: 'image/webp' }),
        );
      }
    },
  );

  it.each([
    { code: '42501', remove: true },
    { code: '', remove: false },
    { code: '08007', remove: false },
    { code: '40003', remove: false },
  ])('compensates only a definitive database rejection ($code)', async ({ code, remove }) => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.storageUpload.mockResolvedValue({ error: null });
    mocks.storageRemove.mockResolvedValue({ error: null });
    mocks.rpc.mockResolvedValue({ error: { code, message: 'request failed' } });
    const result = await updateOrgLogo({}, makeLogoForm());
    expect(result.success).toBeUndefined();
    if (remove) {
      expect(mocks.storageRemove).toHaveBeenCalledExactlyOnceWith([
        mocks.storageUpload.mock.calls[0]?.[0],
      ]);
    } else {
      expect(mocks.storageRemove).not.toHaveBeenCalled();
    }
  });
});

describe('removeOrgLogo', () => {
  beforeEach(() => vi.clearAllMocks());

  it('rejects removing a logo when the form account is no longer active', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-2');
    expect(await removeOrgLogo('acc-1')).toEqual({ error: 'update_failed' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('should clear the logo path', async () => {
    mocks.getActiveAccountId.mockResolvedValue('acc-1');
    mocks.rpc.mockResolvedValue({ error: null });
    const res = await removeOrgLogo('acc-1');
    expect(mocks.rpc).toHaveBeenCalledWith('set_account_logo', {
      p_account_id: 'acc-1',
    });
    expect(res.success).toBe('logo_removed');
  });
});
