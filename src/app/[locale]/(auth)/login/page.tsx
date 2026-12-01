import { appConfig } from '@/config/app.config';
import { emailOtpEnabled } from '@/lib/auth/email-otp-context';

import { LoginClient } from './login-client';

export default function LoginPage() {
  return (
    <LoginClient
      emailOtpEnabled={emailOtpEnabled()}
      passkeysEnabled={appConfig.features.passkeys}
      samlEnabled={appConfig.features.saml}
      phoneMfaEnabled={appConfig.features.phoneMfa}
      phoneOtpEnabled={appConfig.features.phoneOtp}
    />
  );
}
