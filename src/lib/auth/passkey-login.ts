import { selectMfaOptions, type MfaOption } from './phone-mfa';

type PasskeyAuth = {
  signInWithPasskey(): Promise<{ data: { session: unknown } | null; error: unknown }>;
  mfa: {
    listFactors(): Promise<{
      data: { all: readonly { id: string; status: string; factor_type?: string }[] } | null;
      error: unknown;
    }>;
  };
  signOut(options: { scope: 'local' }): Promise<unknown>;
};

type PasskeyLogin =
  | { status: 'failed' }
  | { status: 'mfa'; factorId: string; options?: MfaOption[] }
  | { status: 'signedIn' };

/** A native passkey signs in at AAL1. Preserve the existing step-up for enrolled accounts. */
export async function signInWithPasskeyAndCheckMfa(
  auth: PasskeyAuth,
  phoneMfa = false,
): Promise<PasskeyLogin> {
  const signedIn = await auth.signInWithPasskey().catch(() => null);
  if (!signedIn || signedIn.error || !signedIn.data?.session) return { status: 'failed' };

  const result = await auth.mfa.listFactors().catch(() => null);
  if (!result?.data || result.error) {
    await auth.signOut({ scope: 'local' }).catch(() => {});
    return { status: 'failed' };
  }

  const factor = result.data.all.find(({ status }) => status === 'verified');
  if (!factor) return { status: 'signedIn' };
  const options = selectMfaOptions(result.data.all, phoneMfa);
  return {
    status: 'mfa',
    factorId: options[0]?.id ?? factor.id,
    ...(phoneMfa ? { options } : {}),
  };
}
