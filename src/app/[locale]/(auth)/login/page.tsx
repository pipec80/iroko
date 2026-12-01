import { emailOtpEnabled } from '@/lib/auth/email-otp-context';

import { LoginClient } from './login-client';

export default function LoginPage() {
  return <LoginClient emailOtpEnabled={emailOtpEnabled()} />;
}
