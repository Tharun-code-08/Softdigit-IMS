import { Logger } from '@nestjs/common';
import type { PhoneVerificationPurpose } from '@prisma/client';
import type { OtpProvider } from './otp-provider';
import { maskPhone } from './phone';

/** Stored in place of a hash: the one test code is known to everybody, so there is nothing to protect. */
const TEST_CODE_SENT = 'local-test-code';

/**
 * Local development and tests only: sends nothing and accepts one fixed code
 * (OTP_DUMMY_CODE, default 000000). A known code must never verify anything in
 * production, so this refuses to exist there; there is no override. Env validation
 * also rejects OTP_PROVIDER=dummy in production before the app starts.
 */
export class DummyOtpProvider implements OtpProvider {
  readonly name = 'dummy';
  private readonly logger = new Logger('DummyOtpProvider');
  private readonly code: string;

  constructor(nodeEnv: string | undefined, code: string | undefined) {
    if (nodeEnv === 'production') throw new Error('The dummy OTP provider cannot run in production.');
    this.code = /^\d{6}$/.test(code ?? '') ? code! : '000000';
  }

  async send(phoneE164: string, purpose: PhoneVerificationPurpose) {
    this.logger.log(`Dummy ${purpose} OTP for ${maskPhone(phoneE164)}: nothing sent; use the configured test code.`);
    return { codeHash: TEST_CODE_SENT };
  }

  async verify(challenge: { codeHash: string | null }, code: string) {
    return challenge.codeHash === TEST_CODE_SENT && code === this.code;
  }
}
