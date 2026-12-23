import { Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import type { PhoneVerificationPurpose } from '@prisma/client';
import type { OtpProvider } from './otp-provider';
import { maskPhone } from './phone';

/** Keyed like the real provider's codes. The key is no secret: this only ever holds the fixed local test code. */
const hash = (code: string) => createHmac('sha256', 'local-test-code').update(code).digest('hex');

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
    return { codeHash: hash(this.code) };
  }

  async verify(challenge: { codeHash: string | null }, code: string) {
    if (!challenge.codeHash || !/^\d{6}$/.test(code)) return false;
    const a = Buffer.from(hash(code));
    const b = Buffer.from(challenge.codeHash);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
