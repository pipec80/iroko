import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type APIRequestContext } from '@playwright/test';
import sharp from 'sharp';

import { AVATAR_MAX_BYTES } from '@/lib/validation/profile';
import { MAX_UPLOAD_BYTES } from '@/lib/validation/upload-limits';

import { isCloudBrowserTarget } from '../cloud-protection';
import { phonePhoto } from '../phone-photo';
import { selectValidFile } from './file-selection';
import { loginViaUi, querySqlAsPostgres, SUPABASE_URL } from './helpers';
import { PERSON_PASSWORD, signIn, TINY_PNG, withPerson } from './owned-person';

const SVG_TYPE = 'image/svg+xml';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const svg = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>',
);

/** Removes every file this person stored, so the owned user can be deleted. */
async function removeOwnedFiles(request: APIRequestContext, userId: string): Promise<void> {
  const key = process.env.SUPABASE_SECRET_KEY ?? '';
  const stored = querySqlAsPostgres(
    `SELECT bucket_id || '|' || name FROM storage.objects WHERE name LIKE '${userId}/%'`,
  );
  for (const line of stored.split(/\r?\n/).filter(Boolean)) {
    const [bucket, name] = line.split('|');
    const removed = await request.delete(`${SUPABASE_URL}/storage/v1/object/${bucket}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      data: { prefixes: [name] },
    });
    expect(removed.ok(), 'owned file cleanup').toBe(true);
  }
}

/** Calls the Storage API as this person, without the app in between. */
async function storageAsPerson(request: APIRequestContext, client: SupabaseClient) {
  const { data } = await client.auth.getSession();
  const headers = {
    apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '',
    Authorization: `Bearer ${data.session?.access_token}`,
  };
  const encode = (value: string) => Buffer.from(value).toString('base64');
  return {
    copy: async (from: [string, string], to: [string, string], options: object = {}) =>
      (
        await request.post(`${SUPABASE_URL}/storage/v1/object/copy`, {
          headers,
          data: {
            bucketId: from[0],
            sourceKey: from[1],
            destinationBucket: to[0],
            destinationKey: to[1],
            ...options,
          },
        })
      ).ok(),
    resumable: async (bucket: string, name: string, body: Buffer, contentType?: string) =>
      (
        await request.post(`${SUPABASE_URL}/storage/v1/upload/resumable`, {
          headers: {
            ...headers,
            'Tus-Resumable': '1.0.0',
            'Upload-Length': String(body.length),
            'Content-Type': 'application/offset+octet-stream',
            'Upload-Metadata': [
              `bucketName ${encode(bucket)}`,
              `objectName ${encode(name)}`,
              ...(contentType ? [`contentType ${encode(contentType)}`] : []),
            ].join(','),
          },
          data: body,
        })
      ).ok(),
  };
}

test.beforeEach(({ baseURL }) => {
  test.skip(
    isCloudBrowserTarget(baseURL),
    'Owned local Storage fixture; Cloud acceptance is separate',
  );
});

test('direct uploads respect the types and size of each bucket', async ({ request }) => {
  await withPerson(request, async ({ id, email }) => {
    const client = await signIn(email);
    const storage = await storageAsPerson(request, client);
    const upload = async (bucket: string, name: string, body: Buffer, contentType: string) =>
      (await client.storage.from(bucket).upload(`${id}/${name}`, body, { contentType })).error ===
      null;
    try {
      expect({
        svgAvatar: await upload('avatars', 'a.svg', svg, SVG_TYPE),
        svgLogo: await upload('org-assets', 'a.svg', svg, SVG_TYPE),
        resumableSvg: await storage.resumable('avatars', `${id}/b.svg`, svg, SVG_TYPE),
        resumableUndeclared: await storage.resumable('avatars', `${id}/c`, svg),
        htmlConfig: await upload('robot_configs', 'a.html', svg, 'text/html'),
        largeConfig: await upload(
          'robot_configs',
          'large.xlsx',
          Buffer.alloc(MAX_UPLOAD_BYTES + 1),
          XLSX_TYPE,
        ),
      }).toEqual({
        svgAvatar: false,
        svgLogo: false,
        resumableSvg: false,
        resumableUndeclared: false,
        htmlConfig: false,
        largeConfig: false,
      });
      expect({
        avatar: await upload('avatars', 'a.png', TINY_PNG, 'image/png'),
        logo: await upload('org-assets', 'a.png', TINY_PNG, 'image/png'),
        resumable: await storage.resumable('avatars', `${id}/b.png`, TINY_PNG, 'image/png'),
        config: await upload(
          'robot_configs',
          'a.xlsx',
          Buffer.alloc(MAX_UPLOAD_BYTES, 'x'),
          XLSX_TYPE,
        ),
      }).toEqual({ avatar: true, logo: true, resumable: true, config: true });

      const signed = await client.storage.from('avatars').createSignedUploadUrl(`${id}/signed.png`);
      expect(signed.error).toBeNull();
      const bySignature = (contentType: string, body: Buffer) =>
        client.storage
          .from('avatars')
          .uploadToSignedUrl(`${id}/signed.png`, signed.data?.token ?? '', body, { contentType });
      expect((await bySignature(SVG_TYPE, svg)).error).not.toBeNull();
      expect((await bySignature('image/png', TINY_PNG)).error).toBeNull();
    } finally {
      await removeOwnedFiles(request, id);
    }
  });
});

test('copying or moving a file respects the limits of its destination', async ({ request }) => {
  await withPerson(request, async ({ id, email }) => {
    const client = await signIn(email);
    const { copy } = await storageAsPerson(request, client);
    const documents = client.storage.from('documents');
    const text: [string, string] = ['documents', `${id}/${id}/note.txt`];
    const large: [string, string] = ['documents', `${id}/${id}/large.png`];
    const image: [string, string] = ['documents', `${id}/${id}/image.png`];
    try {
      for (const [[, name], body, contentType] of [
        [text, svg, 'text/plain'],
        [large, Buffer.alloc(AVATAR_MAX_BYTES + 1), 'image/png'],
        [image, TINY_PNG, 'image/png'],
      ] as const) {
        expect((await documents.upload(name, body, { contentType })).error).toBeNull();
      }
      const declared = (mimetype?: string) => ({ copyMetadata: false, metadata: { mimetype } });
      const move = async (name: string, to: string) =>
        (await documents.move(name, `${id}/${to}`, { destinationBucket: 'avatars' })).error ===
        null;

      expect({
        relabelled: await copy(text, ['documents', `${id}/${id}/x.svg`], declared(SVG_TYPE)),
        relabelledAvatar: await copy(image, ['avatars', `${id}/x.svg`], declared(SVG_TYPE)),
        undeclared: await copy(text, ['avatars', `${id}/undeclared`], declared()),
        otherType: await copy(text, ['avatars', `${id}/note.txt`]),
        tooLarge: await copy(large, ['avatars', `${id}/large.png`]),
        movedType: await move(text[1], 'moved-note.txt'),
        movedSize: await move(large[1], 'moved-large.png'),
      }).toEqual({
        relabelled: false,
        relabelledAvatar: false,
        undeclared: false,
        otherType: false,
        tooLarge: false,
        movedType: false,
        movedSize: false,
      });
      expect({
        copied: await copy(image, ['avatars', `${id}/copy.png`]),
        moved: await move(image[1], 'moved.png'),
      }).toEqual({ copied: true, moved: true });
    } finally {
      await removeOwnedFiles(request, id);
    }
  });
});

for (const { title, name, mimeType, create, size } of [
  {
    title: 'an SVG',
    name: 'avatar.svg',
    mimeType: SVG_TYPE,
    create: async () => svg,
    size: { width: 8, height: 8 },
  },
  {
    title: 'a phone photo with its location',
    name: 'photo.jpg',
    mimeType: 'image/jpeg',
    create: phonePhoto,
    size: { width: 384, height: 512 },
  },
]) {
  test(`${title} chosen on the profile page is stored as clean WebP`, async ({ page, request }) => {
    test.setTimeout(90_000);
    await withPerson(request, async ({ id, email }) => {
      expect((await (await signIn(email)).rpc('complete_onboarding')).error).toBeNull();
      try {
        await loginViaUi(page, email, PERSON_PASSWORD);
        await page.goto('/es/dashboard/account?tab=profile');
        const form = page.getByTestId('avatar-form');
        const submit = form.locator('button[type="submit"]');
        await selectValidFile(form.locator('input[name="avatar"]'), submit, {
          name,
          mimeType,
          buffer: await create(),
        });
        await submit.click();
        await expect(form.getByRole('status')).toContainText('Foto actualizada.');

        const path = querySqlAsPostgres(`SELECT avatar_url FROM public.profiles WHERE id='${id}'`);
        const stored = await request.get(`${SUPABASE_URL}/storage/v1/object/public/${path}`);
        const { format, width, height, exif } = await sharp(await stored.body()).metadata();
        expect({
          contentType: stored.headers()['content-type'],
          format,
          size: { width, height },
          hasHiddenData: exif !== undefined,
        }).toEqual({ contentType: 'image/webp', format: 'webp', size, hasHiddenData: false });
        await page.reload();
        await expect(page.locator('img[alt="avatar"]')).toBeVisible();
      } finally {
        await removeOwnedFiles(request, id);
      }
    });
  });
}
