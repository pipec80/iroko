import { describe, expect, it } from 'vitest';

import {
  hasOversizedUploadFields,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_EXTRA_FIELD_BYTES,
  VERCEL_FUNCTION_BODY_LIMIT_BYTES,
} from './upload-limits';

describe('upload transport budget', () => {
  it('caps files at 4 MiB', () => {
    expect(MAX_UPLOAD_BYTES).toBe(4 * 1024 * 1024);
  });

  it('keeps the largest accepted request under the Vercel Function body limit', () => {
    // O2.8-08: a 4.8 MB logo passed the app check but Vercel rejected the request
    // before the Server Action ran, so the user saw the dashboard error boundary.
    expect(MAX_UPLOAD_BYTES + MAX_UPLOAD_EXTRA_FIELD_BYTES).toBeLessThan(
      VERCEL_FUNCTION_BODY_LIMIT_BYTES,
    );
  });

  it('rejects large hidden fields without charging the selected file twice', () => {
    const data = new FormData();
    data.append('logo', new File([new Uint8Array(8)], 'logo.png', { type: 'image/png' }));
    expect(hasOversizedUploadFields(data, 'logo')).toBe(false);
    data.append('extra', 'x'.repeat(MAX_UPLOAD_EXTRA_FIELD_BYTES + 1));
    expect(hasOversizedUploadFields(data, 'logo')).toBe(true);
  });

  it('charges duplicate primary files to the transport budget', () => {
    const data = new FormData();
    data.append('logo', new File(['x'], 'one.png', { type: 'image/png' }));
    const duplicate = new File(['x'], 'two.png', { type: 'image/png' });
    Object.defineProperty(duplicate, 'size', { value: MAX_UPLOAD_EXTRA_FIELD_BYTES + 1 });
    data.append('logo', duplicate);
    expect(hasOversizedUploadFields(data, 'logo')).toBe(true);
  });
});
