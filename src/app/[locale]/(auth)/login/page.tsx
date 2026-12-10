import { appConfig } from '@/config/app.config';
import { env } from '@/env';
import { emailOtpEnabled } from '@/lib/auth/email-otp-context';

import { LoginClient } from './login-client';

export default function LoginPage() {
  return (
    <LoginClient
      emailOtpEnabled={emailOtpEnabled()}
      magicLinkEnabled={env.AUTH_MAGIC_LINK_ENABLED === 'true'}
      passkeysEnabled={appConfig.features.passkeys}
      samlEnabled={appConfig.features.saml}
      phoneMfaEnabled={appConfig.features.phoneMfa}
      phoneOtpEnabled={appConfig.features.phoneOtp}
    />
  );
}
