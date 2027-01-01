// @vitest-environment node
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { publishBrandImage } from '@/lib/brand-image-upload';
import { phonePhoto } from '@/test/phone-photo';

vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));

const upload = vi.fn();
const setReference = vi.fn();

type Client = Parameters<typeof publishBrandImage>[0];
const supabase = { storage: { from: () => ({ upload }) } } as unknown as Client;

function publish(bytes: Buffer, type: string) {
  const file = new File([new Uint8Array(bytes)], 'image', { type });
  return publishBrandImage(supabase, 'avatars', 'user-1', file, setReference);
}

async function published(bytes: Buffer, type: string): Promise<Buffer> {
  expect(await publish(bytes, type)).toEqual({ ok: true });
  const [path, image, options] = upload.mock.lastCall ?? [];
  expect(path).toMatch(/^user-1\/avatar-[a-f0-9-]+\.webp$/);
  expect(options).toMatchObject({ contentType: 'image/webp' });
  return Buffer.from(await image.arrayBuffer());
}

const square = (size: number, background: string) =>
  sharp({ create: { width: size, height: size, channels: 4, background } });

describe('publishBrandImage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    upload.mockResolvedValue({ error: null });
    setReference.mockResolvedValue({ error: null });
  });

  it('should publish a phone photo upright, small and without its hidden data', async () => {
    const photo = await phonePhoto();
    const original = await sharp(photo).metadata();
    expect(original).toMatchObject({ orientation: 6, width: 1600, height: 1200 });
    expect(original.exif?.includes('Test phone')).toBe(true);

    const bytes = await published(photo, 'image/jpeg');

    const metadata = await sharp(bytes).metadata();
    expect(metadata).toMatchObject({ format: 'webp', width: 384, height: 512 });
    expect(metadata.orientation).toBeUndefined();
    expect(metadata.exif).toBeUndefined();
    const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    const [topRed, , topBlue] = data;
    const [bottomRed, , bottomBlue] = data.subarray(-info.channels);
    expect(topRed).toBeGreaterThan(topBlue ?? 255);
    expect(bottomBlue).toBeGreaterThan(bottomRed ?? 255);
  });

  it.each([
    ['image/png', () => square(40, 'red').png().toBuffer()],
    ['image/webp', () => square(40, 'red').webp().toBuffer()],
    [
      'image/svg+xml',
      async () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>'),
    ],
  ])('should publish a small %s as WebP without enlarging it', async (type, create) => {
    const metadata = await sharp(await published(await create(), type)).metadata();
    expect(metadata).toMatchObject({ format: 'webp', width: 40, height: 40 });
  });

  it('should keep the transparency of a logo', async () => {
    const logo = await square(40, 'transparent').png().toBuffer();
    const { data } = await sharp(await published(logo, 'image/png'))
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);
  });

  it('should publish an animation as its first frame, upright', async () => {
    const frames = await Promise.all(
      ['red', 'blue'].map((background) =>
        sharp({ create: { width: 800, height: 600, channels: 3, background } })
          .png()
          .toBuffer(),
      ),
    );
    const animation = await sharp(frames, { join: { animated: true } })
      .withMetadata({ orientation: 6 })
      .webp()
      .toBuffer();
    expect((await sharp(animation).metadata()).pages).toBe(2);

    const bytes = await published(animation, 'image/webp');

    const metadata = await sharp(bytes).metadata();
    expect(metadata).toMatchObject({ width: 384, height: 512 });
    expect(metadata.pages ?? 1).toBe(1);
    const [red, , blue] = await sharp(bytes).raw().toBuffer();
    expect(red).toBeGreaterThan(blue ?? 255);
  });

  it('should reject a photo that was cut short', async () => {
    const photo = await phonePhoto();
    const cut = photo.subarray(0, Math.floor(photo.length / 2));
    expect(await publish(cut, 'image/jpeg')).toEqual({ error: 'invalid_mime' });
    expect(upload).not.toHaveBeenCalled();
  });
});
