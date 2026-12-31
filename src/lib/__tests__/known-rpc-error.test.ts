import { describe, expect, it } from 'vitest';

import { knownRpcError } from '../known-rpc-error';

const KNOWN = ['mfa_required', 'not_authenticated'] as const;

describe('knownRpcError', () => {
  it('passes a listed code through', () => {
    expect(knownRpcError({ message: 'mfa_required' }, KNOWN, 'failed')).toBe('mfa_required');
  });

  it.each([
    ['database text', { message: 'relation "private.x" does not exist' }],
    ['a listed code with extra detail', { message: 'mfa_required: detail' }],
    ['an empty message', { message: '' }],
    ['a missing message', {}],
    ['no error object', null],
  ])('answers the fallback for %s', (_name, error) => {
    expect(knownRpcError(error, KNOWN, 'failed')).toBe('failed');
  });
});
