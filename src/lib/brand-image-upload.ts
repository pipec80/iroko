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
type ReferenceError = { code: string; message: string };

/** Publish the reference only after uploading to a fresh path. */
export async function publishBrandImage(
  supabase: Awaited<ReturnType<typeof createClient>>,
  bucket: Bucket,
  ownerId: string,
  image: PreparedImage,
  setReference: (path: string) => PromiseLike<{ error: ReferenceError | null }>,
): Promise<{ ok: true } | { uploadFailed: true } | { referenceError: ReferenceError }> {
  const prefix = bucket === 'avatars' ? 'avatar' : 'logo';
  const path = `${ownerId}/${prefix}-${randomUUID()}.${image.extension}`;
  const storage = supabase.storage.from(bucket);
  const { error: uploadError } = await storage.upload(path, image.body, {
    cacheControl: '3600',
    upsert: false,
    contentType: image.contentType,
  });
  if (uploadError) return { uploadFailed: true };

  const { error: referenceError } = await setReference(`${bucket}/${path}`);
  if (!referenceError) return { ok: true };

  // These SQLSTATE classes report an explicit rejection. A transport, transaction or
  // gateway error may hide a successful commit, so preserve the object then.
  if (/^(?:22|23|42|P0)[0-9A-Z]{3}$/.test(referenceError.code)) {
    try {
      const { error } = await storage.remove([path]);
      if (error) logger.warn({ action: 'storage.brandImageCleanup', bucket }, 'Cleanup failed');
    } catch {
      logger.warn({ action: 'storage.brandImageCleanup', bucket }, 'Cleanup failed');
    }
  }
  return { referenceError };
}
