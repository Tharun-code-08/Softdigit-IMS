import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PhoneVerificationPurpose } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';
import { DummyOtpProvider } from './dummy-otp.provider';
import { AWS_SMS_ENV, SMS_PURPOSES, readAwsSmsConfig } from './aws-sms-config';
import { AwsSmsOtpProvider, SmsSendError } from './aws-sms-otp.provider';
import type { OtpProvider } from './otp-provider';
import { maskPhone } from './phone';

export const OTP_TTL_MS = 10 * 60_000;
export const OTP_RESEND_COOLDOWN_MS = 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_HOURLY_LIMIT = 5;

/**
 * Send limits for sign-in and add-a-number codes. They sit on whoever asks (the app's device
 * id, and more loosely the network address, since mobile carriers share addresses), plus a
 * per-number cap, so nobody can lock another person out of their own number: a trusted
 * requester (a phone the account already remembers) skips the per-number cap.
 */
export const CHALLENGE_LIMITS = {
  device: { perTenMinutes: 3, perDay: 10 },
  ip: { perTenMinutes: 10, perDay: 50 },
  numberPerHour: 5,
} as const;
export const DEFAULT_DAILY_SMS_CAP = 500;

export type TicketPurpose = Extract<PhoneVerificationPurpose, 'SIGN_IN' | 'LINK' | 'SIGN_UP'>;
export type OtpRequester = { deviceId?: string | null; ip?: string | null };
/** userId is null only for a SIGN_UP code (the account does not exist yet). */
export type VerifiedChallenge = { id: string; userId: string | null; phoneE164: string };
const TICKET_PURPOSES: TicketPurpose[] = ['SIGN_IN', 'LINK', 'SIGN_UP'];

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
/** Provider name on a sign-in placeholder for a number no account uses: nothing sent, never verifies. */
export const PLACEHOLDER_PROVIDER = 'none';
const EXPIRED = 'This code has expired. Request a new one.';
const NOT_SENT = 'We couldn’t send the code. Try again in a moment, or sign in another way.';

/** Every setting the AWS provider reads, collected from ConfigService. */
function awsSmsEnv(config: ConfigService): Record<string, unknown> {
  const names = [
    AWS_SMS_ENV.route, AWS_SMS_ENV.region, AWS_SMS_ENV.accessKeyId, AWS_SMS_ENV.secretAccessKey, AWS_SMS_ENV.senderId, AWS_SMS_ENV.entityId, AWS_SMS_ENV.configurationSet,
    ...SMS_PURPOSES.flatMap((p) => [AWS_SMS_ENV.templateId(p), AWS_SMS_ENV.text(p)]),
  ];
  return Object.fromEntries(names.map((n) => [n, config.get<string>(n)]));
}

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
  private readonly dailyCap: number;
  private readonly dummyCode: string | undefined;
  private readonly logger = new Logger(OtpService.name);

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    const name = config.get<string>('OTP_PROVIDER')?.trim().toLowerCase();
    const nodeEnv = config.get<string>('NODE_ENV');
    // The kill switch turns every text-message code off at once (sign-in, adding a number, the trial).
    const disabled = String(config.get('OTP_SMS_DISABLED') ?? '').trim().toLowerCase() === 'true';
    // Unknown or unset: no provider, so phone verification (and the trial) is unavailable.
    this.provider = disabled ? null : this.chooseProvider(name, nodeEnv, config);
    this.dummyCode = config.get<string>('OTP_DUMMY_CODE');
    const cap = Number(config.get('OTP_DAILY_SMS_CAP'));
    this.dailyCap = Number.isInteger(cap) && cap >= 0 ? cap : DEFAULT_DAILY_SMS_CAP;
  }

  private chooseProvider(name: string | undefined, nodeEnv: string | undefined, config: ConfigService): OtpProvider | null {
    if (name === 'dummy') return nodeEnv !== 'production' ? new DummyOtpProvider(nodeEnv, config.get<string>('OTP_DUMMY_CODE')) : null;
    if (name === 'aws-sms') {
      const { config: sms, problems } = readAwsSmsConfig(awsSmsEnv(config));
      // Production refuses to start with these problems (env validation); elsewhere codes stay off.
      if (!sms) {
        this.logger.warn(`Text-message codes are off: ${problems.join('; ')}`);
        return null;
      }
      return new AwsSmsOtpProvider(sms, config.get<string>('JWT_SECRET') ?? '');
    }
    return null;
  }

  /** Sends through the provider; a send that fails is a plain "try again", and nothing is stored. */
  private async deliver(provider: OtpProvider, phoneE164: string, purpose: PhoneVerificationPurpose) {
    try {
      return await provider.send(phoneE164, purpose);
    } catch (error) {
      if (error instanceof SmsSendError) throw new ServiceUnavailableException(NOT_SENT);
      throw error;
    }
  }

  /** All codes sent in the last 24 hours, whatever their purpose, stay under the daily cap. */
  private async assertDailyCap(now: number): Promise<void> {
    // Placeholders for unknown numbers send nothing, so they do not use up the cap.
    const sent = await this.prisma.phoneVerification.count({ where: { sentAt: { gt: new Date(now - 86_400_000) }, provider: { not: PLACEHOLDER_PROVIDER } } });
    if (sent >= this.dailyCap) {
      this.logger.warn(`Daily text-message cap reached (${this.dailyCap}); codes are paused.`);
      throw new ServiceUnavailableException('Codes by text message are paused for now. Try again later, or sign in another way.');
    }
  }

  private async assertRequesterLimits(requester: OtpRequester, now: number): Promise<void> {
    const tenMinutesAgo = new Date(now - 10 * 60_000);
    const dayAgo = new Date(now - 86_400_000);
    const purposes = TICKET_PURPOSES;
    const checks: Array<Promise<boolean>> = [];
    const over = async (where: object, limit: number) => (await this.prisma.phoneVerification.count({ where: { ...where, purpose: { in: purposes } } })) >= limit;
    if (requester.deviceId) {
      checks.push(over({ deviceId: requester.deviceId, sentAt: { gt: tenMinutesAgo } }, CHALLENGE_LIMITS.device.perTenMinutes));
      checks.push(over({ deviceId: requester.deviceId, sentAt: { gt: dayAgo } }, CHALLENGE_LIMITS.device.perDay));
    }
    if (requester.ip) {
      checks.push(over({ ip: requester.ip, sentAt: { gt: tenMinutesAgo } }, CHALLENGE_LIMITS.ip.perTenMinutes));
      checks.push(over({ ip: requester.ip, sentAt: { gt: dayAgo } }, CHALLENGE_LIMITS.ip.perDay));
    }
    if ((await Promise.all(checks)).some(Boolean)) {
      throw new HttpException('Too many codes requested from this phone. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /**
   * Sign-in and add-a-number codes: sends a code and returns a single-use ticket that the
   * code must be presented with (only its hash is stored). A sign-in code never cancels
   * another person's live code for the same number, so asking for codes to someone else's
   * number cannot stop them signing in; adding a number replaces the account's earlier code.
   * With no user (a sign-in for a number no account uses) nothing is sent, but a placeholder
   * is stored and counted the same way, so the answers never reveal whether a number is known.
   */
  async startChallenge(args: { userId: string | null; phoneE164: string; purpose: TicketPurpose; requester: OtpRequester; trusted?: boolean }): Promise<{ ticket: string; expiresAt: Date }> {
    const provider = this.requireProvider();
    return TenantContext.runWithSystemAccess(async () => {
      const now = Date.now();
      await this.assertRequesterLimits(args.requester, now);
      if (!args.trusted) {
        const byNumber = await this.prisma.phoneVerification.count({
          where: { phoneE164: args.phoneE164, purpose: { in: TICKET_PURPOSES }, sentAt: { gt: new Date(now - 3600_000) } },
        });
        if (byNumber >= CHALLENGE_LIMITS.numberPerHour) {
          throw new HttpException('Too many codes have been sent to this number. Try again in an hour, or sign in another way.', HttpStatus.TOO_MANY_REQUESTS);
        }
      }
      // A sign-in for a number no account uses: nothing is sent. A sign-up code has no account yet
      // either, but it is a real code (the number is being proved before the account exists).
      const placeholder = args.userId === null && args.purpose === 'SIGN_IN';
      if (!placeholder) await this.assertDailyCap(now);
      if (args.purpose === 'LINK' && args.userId) {
        await this.prisma.phoneVerification.updateMany({
          where: { userId: args.userId, purpose: 'LINK', consumedAt: null, expiresAt: { gt: new Date(now) } },
          data: { expiresAt: new Date(now) },
        });
      }
      const sent = placeholder ? {} : await this.deliver(provider, args.phoneE164, args.purpose);
      const ticket = randomBytes(32).toString('base64url');
      const expiresAt = new Date(now + OTP_TTL_MS);
      await this.prisma.phoneVerification.create({ data: {
        userId: args.userId, phoneE164: args.phoneE164, purpose: args.purpose, provider: placeholder ? PLACEHOLDER_PROVIDER : provider.name,
        codeHash: sent.codeHash ?? null, providerRef: sent.providerRef ?? null, expiresAt,
        ticketHash: sha256(ticket), deviceId: args.requester.deviceId?.slice(0, 128) ?? null, ip: args.requester.ip?.slice(0, 64) ?? null,
      } });
      if (!placeholder) this.logger.log(`${args.purpose} code sent to ${maskPhone(args.phoneE164)}`);
      return { ticket, expiresAt };
    });
  }

  /**
   * Checks a code against its ticket. Each code allows five tries and works once: a used,
   * expired or replaced code is refused, so it can never be replayed.
   */
  async verifyChallenge(ticket: string, purpose: TicketPurpose, code: string, expectedUserId?: string): Promise<VerifiedChallenge> {
    const provider = this.requireProvider();
    if (!ticket || typeof ticket !== 'string') throw new BadRequestException(EXPIRED);
    return TenantContext.runWithSystemAccess(async () => {
      const challenge = await this.prisma.phoneVerification.findUnique({ where: { ticketHash: sha256(ticket) } });
      // Another account's ticket is treated as unknown and left untouched (no try counted).
      const otherUser = expectedUserId !== undefined && challenge?.userId !== expectedUserId;
      if (!challenge || otherUser || challenge.purpose !== purpose || challenge.consumedAt || challenge.expiresAt.getTime() <= Date.now()) {
        throw new BadRequestException(EXPIRED);
      }
      // Count the attempt before checking, so parallel guesses cannot exceed the limit.
      const reserved = await this.prisma.phoneVerification.updateMany({
        where: { id: challenge.id, attempts: { lt: OTP_MAX_ATTEMPTS }, consumedAt: null },
        data: { attempts: { increment: 1 } },
      });
      if (!reserved.count) throw new BadRequestException('Too many attempts. Request a new code.');
      const real = challenge.userId !== null || challenge.purpose === 'SIGN_UP';
      const matches = challenge.provider !== PLACEHOLDER_PROVIDER && real && (await provider.verify(challenge, code));
      if (!matches) {
        const left = OTP_MAX_ATTEMPTS - challenge.attempts - 1;
        throw new BadRequestException(left > 0 ? 'That code is not correct.' : 'That code is not correct. Request a new code.');
      }
      const now = new Date();
      const consumed = await this.prisma.phoneVerification.updateMany({
        where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now, verifiedAt: now },
      });
      if (!consumed.count) throw new BadRequestException(EXPIRED);
      return { id: challenge.id, userId: challenge.userId, phoneE164: challenge.phoneE164 };
    });
  }

  /** Whether phone codes can be sent at all. */
  available(): boolean {
    return this.provider !== null;
  }

  /** True only for the local test provider, so the page can say which code to use. */
  isTestMode(): boolean {
    return this.provider?.name === 'dummy';
  }

  /** The fixed local test code (OTP_DUMMY_CODE, default 000000); null outside test mode. */
  testCode(): string | null {
    if (!this.isTestMode()) return null;
    return /^\d{6}$/.test(this.dummyCode ?? '') ? this.dummyCode! : '000000';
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
      await this.assertDailyCap(now);
      // A new code replaces any earlier one for this user and purpose.
      await this.prisma.phoneVerification.updateMany({ where: { userId, purpose, verifiedAt: null, expiresAt: { gt: new Date(now) } }, data: { expiresAt: new Date(now) } });
      const sent = await this.deliver(provider, phoneE164, purpose);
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
