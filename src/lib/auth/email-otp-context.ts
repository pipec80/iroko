import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { z } from 'zod';

import { env } from '@/env';
import { routing } from '@/i18n/routing-config';
import { isHttpsOrigin } from '@/lib/config/site-origin';

const TTL_SECONDS = 3600;
type Surface = 'login' | 'signup';

const contextSchema = z.object({
  email: z.string().email(),
  next: z.string(),
  locale: z.enum(routing.locales),
});
const envelopeSchema = contextSchema.extend({
  expiresAt: z.number().int(),
});

type Context = z.infer<typeof contextSchema>;

export function emailOtpEnabled(): boolean {
  return env.AUTH_EMAIL_OTP_ENABLED === 'true' && Boolean(env.AUTH_EMAIL_OTP_COOKIE_SECRET);
}

function cookieName(surface: Surface): string {
  return `iroko-email-otp-${surface}`;
}

function sign(surface: Surface, body: string, secret: string): Buffer {
  return createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(`iroko-email-otp:${surface}:${body}`)
    .digest();
}

/** Binds numeric verification to the email and continuation chosen by the sending action. */
export async function writeEmailOtpContext(
  surface: Surface,
  context: Omit<Context, 'locale'> & { locale: string },
): Promise<void> {
  const secret = env.AUTH_EMAIL_OTP_COOKIE_SECRET;
  if (!emailOtpEnabled() || !secret) return;

  const expiresAt = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  const envelope = envelopeSchema.safeParse({ ...context, expiresAt });
  if (!envelope.success) return;
  const body = Buffer.from(JSON.stringify(envelope.data)).toString('base64url');
  const signature = sign(surface, body, secret).toString('hex');
  const store = await cookies();
  store.set(cookieName(surface), `${body}.${signature}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsOrigin(env.SITE_URL),
    path: '/',
    maxAge: TTL_SECONDS,
  });
}

export async function readEmailOtpContext(surface: Surface): Promise<Context | null> {
  const secret = env.AUTH_EMAIL_OTP_COOKIE_SECRET;
  if (!emailOtpEnabled() || !secret) return null;

  const value = (await cookies()).get(cookieName(surface))?.value;
  if (!value) return null;

  const [body, signature, extra] = value.split('.');
  if (!body || !signature || extra !== undefined || !/^[0-9a-f]{64}$/.test(signature)) return null;
  if (!timingSafeEqual(Buffer.from(signature, 'hex'), sign(surface, body, secret))) return null;

  try {
    const parsed = envelopeSchema.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString()));
    if (parsed.success && parsed.data.expiresAt > Math.floor(Date.now() / 1000))
      return contextSchema.parse(parsed.data);
  } catch {
    return null;
  }
  return null;
}

export async function clearEmailOtpContext(surface: Surface): Promise<void> {
  (await cookies()).delete(cookieName(surface));
}
