import { BadRequestException, HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PhoneVerificationPurpose } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';
import { DummyOtpProvider } from './dummy-otp.provider';
import type { OtpProvider } from './otp-provider';

export const OTP_TTL_MS = 10 * 60_000;
export const OTP_RESEND_COOLDOWN_MS = 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_HOURLY_LIMIT = 5;

/**
 * Phone verification codes, independent of who delivers them. Each challenge is bound
 * to one user, one phone number, one purpose and an expiry: a code sent for one of them
 * never verifies another. Cooldowns, hourly caps and attempt limits live here so they
 * hold whichever provider (dummy today; AWS, MSG91 or Twilio later) is configured.
 * phone_verifications is platform data (RLS: system access only).
 */
@Injectable()
export class OtpService {
  private readonly provider: OtpProvider | null;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    const name = config.get<string>('OTP_PROVIDER')?.trim().toLowerCase();
    const nodeEnv = config.get<string>('NODE_ENV');
    // Unknown or unset: no provider, so phone verification (and the trial) is unavailable.
    this.provider = name === 'dummy' && nodeEnv !== 'production' ? new DummyOtpProvider(nodeEnv, config.get<string>('OTP_DUMMY_CODE')) : null;
  }

  /** Whether phone codes can be sent at all. */
  available(): boolean {
    return this.provider !== null;
  }

  /** True only for the local test provider, so the page can say which code to use. */
  isTestMode(): boolean {
    return this.provider?.name === 'dummy';
  }

  private requireProvider(): OtpProvider {
    if (!this.provider) throw new ServiceUnavailableException('Phone verification is not available yet.');
    return this.provider;
  }

  async sendVerification(userId: string, phoneE164: string, purpose: PhoneVerificationPurpose): Promise<{ expiresAt: Date }> {
    const provider = this.requireProvider();
    return TenantContext.runWithSystemAccess(async () => {
      const now = Date.now();
      const latest = await this.prisma.phoneVerification.findFirst({ where: { userId, purpose }, orderBy: { sentAt: 'desc' } });
      if (latest && now - latest.sentAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
        const wait = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - latest.sentAt.getTime())) / 1000);
        throw new HttpException(`Please wait ${wait} seconds before requesting another code.`, HttpStatus.TOO_MANY_REQUESTS);
      }
      const hourAgo = new Date(now - 3600_000);
      const [byUser, byPhone] = await Promise.all([
        this.prisma.phoneVerification.count({ where: { userId, purpose, sentAt: { gt: hourAgo } } }),
        this.prisma.phoneVerification.count({ where: { phoneE164, purpose, sentAt: { gt: hourAgo } } }),
      ]);
      if (byUser >= OTP_HOURLY_LIMIT || byPhone >= OTP_HOURLY_LIMIT) {
        throw new HttpException('Too many codes requested. Try again in an hour.', HttpStatus.TOO_MANY_REQUESTS);
      }
      // A new code replaces any earlier one for this user and purpose.
      await this.prisma.phoneVerification.updateMany({ where: { userId, purpose, verifiedAt: null, expiresAt: { gt: new Date(now) } }, data: { expiresAt: new Date(now) } });
      const sent = await provider.send(phoneE164, purpose);
      const expiresAt = new Date(now + OTP_TTL_MS);
      await this.prisma.phoneVerification.create({ data: {
        userId, phoneE164, purpose, provider: provider.name, codeHash: sent.codeHash ?? null, providerRef: sent.providerRef ?? null, expiresAt,
      } });
      return { expiresAt };
    });
  }

  /**
   * Checks a code against this user's live challenge for this phone and purpose.
   * Returns the verified challenge id; idempotent for an already verified challenge.
   */
  async verifyVerification(userId: string, phoneE164: string, purpose: PhoneVerificationPurpose, code: string): Promise<string> {
    const provider = this.requireProvider();
    return TenantContext.runWithSystemAccess(async () => {
      const challenge = await this.prisma.phoneVerification.findFirst({
        where: { userId, phoneE164, purpose, expiresAt: { gt: new Date() } },
        orderBy: { sentAt: 'desc' },
      });
      if (!challenge) throw new BadRequestException('This code has expired. Request a new one.');
      if (challenge.verifiedAt) return challenge.id;
      // Count the attempt before checking, so parallel guesses cannot exceed the limit.
      const reserved = await this.prisma.phoneVerification.updateMany({ where: { id: challenge.id, attempts: { lt: OTP_MAX_ATTEMPTS }, verifiedAt: null }, data: { attempts: { increment: 1 } } });
      if (!reserved.count) throw new BadRequestException('Too many attempts. Request a new code.');
      if (!(await provider.verify(challenge, code))) throw new BadRequestException('That code is not correct.');
      await this.prisma.phoneVerification.update({ where: { id: challenge.id }, data: { verifiedAt: new Date() } });
      return challenge.id;
    });
  }
}
