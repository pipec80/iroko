import sharp from 'sharp';

/** A sideways 1600x1200 photo with its location: upright, it is 1200x1600 with red on top of blue. */
export async function phonePhoto(): Promise<Buffer> {
  const half = { width: 800, height: 1200, channels: 3 } as const;
  const red = await sharp({ create: { ...half, background: 'red' } })
    .png()
    .toBuffer();
  return sharp({ create: { ...half, width: 1600, background: 'blue' } })
    .composite([{ input: red, left: 0, top: 0 }])
    .withExif({
      IFD0: { Model: 'Test phone' },
      IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '33/1 26/1 0/1' },
    })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
}
