import 'server-only';

import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { logger } from '@/lib/logger';
import type { createClient } from '@/lib/supabase/server';

const MAX_IMAGE_PIXELS = 16_777_216;
/** Longest side of a published image: the largest one on screen is 80 px. */
const PUBLISHED_SIDE = 512;

const formats: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

/** Redraw the image upright as a small WebP without its metadata, or null if it is not valid. */
async function redrawImage(file: File): Promise<Blob | null> {
  const expected = formats[file.type];
  if (!expected) return null;

  try {
    const decoder = sharp(Buffer.from(await file.arrayBuffer()), {
      failOn: 'warning',
      limitInputPixels: MAX_IMAGE_PIXELS,
    });
    const { width, height, format } = await decoder.metadata();
    if (format !== expected || !width || !height || width * height > MAX_IMAGE_PIXELS) {
      return null;
    }

    const pixels = await decoder
      .autoOrient()
      .resize({
        width: PUBLISHED_SIDE,
        height: PUBLISHED_SIDE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp()
      .toBuffer();
    return new Blob([new Uint8Array(pixels)], { type: 'image/webp' });
  } catch {
    return null;
  }
}

type Bucket = 'avatars' | 'org-assets';
type ReferenceError = { code: string };
type PublishError = 'invalid_mime' | 'upload_failed' | 'file_too_large' | 'reference_failed';
type StorageFailure = { status?: number; statusCode?: string; code?: string };

function isTooLarge(error: StorageFailure): boolean {
  return (
    error.status === 413 ||
    error.statusCode === '413' ||
    error.statusCode === 'EntityTooLarge' ||
    error.code === 'EntityTooLarge'
  );
}

/** Publish the reference only after uploading the redrawn image to a fresh path. */
export async function publishBrandImage(
  supabase: Awaited<ReturnType<typeof createClient>>,
  bucket: Bucket,
  ownerId: string,
  file: File,
  setReference: (path: string) => PromiseLike<{ error: ReferenceError | null }>,
): Promise<{ ok: true } | { error: PublishError }> {
  const image = await redrawImage(file);
  if (!image) return { error: 'invalid_mime' };

  const prefix = bucket === 'avatars' ? 'avatar' : 'logo';
  const path = `${ownerId}/${prefix}-${randomUUID()}.webp`;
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
    const { error } = await storage.upload(path, image, {
      cacheControl: '3600',
      upsert: false,
      contentType: image.type,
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
