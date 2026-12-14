import 'server-only';

import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { logger } from '@/lib/logger';
import type { createClient } from '@/lib/supabase/server';

const MAX_IMAGE_PIXELS = 16_777_216;

const formats: Readonly<Record<string, { format: string; extension: string }>> = {
  'image/png': { format: 'png', extension: 'png' },
  'image/jpeg': { format: 'jpeg', extension: 'jpg' },
  'image/webp': { format: 'webp', extension: 'webp' },
  'image/svg+xml': { format: 'svg', extension: 'png' },
};

type PreparedImage = { body: Blob; extension: string; contentType: string };
type ImageResult = { image: PreparedImage } | { error: 'invalid_mime' | 'file_too_large' };

/** Verify the decoded image and publish SVG uploads as inert PNG pixels. */
export async function prepareBrandImage(file: File, maxBytes: number): Promise<ImageResult> {
  const expected = formats[file.type];
  if (!expected) return { error: 'invalid_mime' };

  try {
    const decoder = sharp(Buffer.from(await file.arrayBuffer()), {
      animated: true,
      failOn: 'warning',
      limitInputPixels: MAX_IMAGE_PIXELS,
    });
    const metadata = await decoder.metadata();
    const { width, height, format } = metadata;
    if (format !== expected.format || !width || !height || width * height > MAX_IMAGE_PIXELS) {
      return { error: 'invalid_mime' };
    }

    if (format === 'svg') {
      const raster = await decoder.png().toBuffer();
      if (raster.length > maxBytes) return { error: 'file_too_large' };
      return {
        image: {
          body: new Blob([new Uint8Array(raster)], { type: 'image/png' }),
          extension: expected.extension,
          contentType: 'image/png',
        },
      };
    }

    await decoder.stats();
    return {
      image: { body: file, extension: expected.extension, contentType: file.type },
    };
  } catch {
    return { error: 'invalid_mime' };
  }
}

type Bucket = 'avatars' | 'org-assets';
type ReferenceError = { code: string };
type PublishError = 'upload_failed' | 'file_too_large' | 'reference_failed';
type StorageFailure = { status?: number; statusCode?: string; code?: string };

function isTooLarge(error: StorageFailure): boolean {
  return (
    error.status === 413 ||
    error.statusCode === '413' ||
    error.statusCode === 'EntityTooLarge' ||
    error.code === 'EntityTooLarge'
  );
}

/** Publish the reference only after uploading to a fresh path. */
export async function publishBrandImage(
  supabase: Awaited<ReturnType<typeof createClient>>,
  bucket: Bucket,
  ownerId: string,
  image: PreparedImage,
  setReference: (path: string) => PromiseLike<{ error: ReferenceError | null }>,
): Promise<{ ok: true } | { error: PublishError }> {
  const prefix = bucket === 'avatars' ? 'avatar' : 'logo';
  const path = `${ownerId}/${prefix}-${randomUUID()}.${image.extension}`;
  const storage = supabase.storage.from(bucket);
  const startedAt = performance.now();
  const operationId = randomUUID();

  function logFailure(stage: 'upload' | 'reference' | 'cleanup', reason: string) {
    logger.warn(
      {
        action: 'storage.publishBrandImage',
        operationId,
        bucket,
        ...(bucket === 'org-assets' ? { tenantId: ownerId } : {}),
        stage,
        reason,
        durationMs: Math.round(performance.now() - startedAt),
      },
      'Brand image operation failed',
    );
  }

  try {
    const { error } = await storage.upload(path, image.body, {
      cacheControl: '3600',
      upsert: false,
      contentType: image.contentType,
    });
    if (error) {
      const reason = isTooLarge(error) ? 'file_too_large' : 'upload_failed';
      logFailure('upload', reason);
      return { error: reason };
    }
  } catch {
    logFailure('upload', 'transport_error');
    return { error: 'upload_failed' };
  }

  let referenceError: ReferenceError | null;
  try {
    ({ error: referenceError } = await setReference(`${bucket}/${path}`));
  } catch {
    logFailure('reference', 'outcome_unknown');
    return { error: 'reference_failed' };
  }
  if (!referenceError) return { ok: true };

  // A transport, transaction or gateway error may hide a successful commit.
  const rejected = /^(?:22|23|42|P0)[0-9A-Z]{3}$/.test(referenceError.code);
  logFailure('reference', rejected ? 'write_rejected' : 'outcome_unknown');
  if (rejected) {
    try {
      const { error } = await storage.remove([path]);
      if (error) logFailure('cleanup', 'remove_failed');
    } catch {
      logFailure('cleanup', 'remove_failed');
    }
  }
  return { error: 'reference_failed' };
}
