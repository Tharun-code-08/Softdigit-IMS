import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { OpsSignalsService } from '../ops-signals/ops-signals.service';
import { ConfigService } from '@nestjs/config';
import type { PhoneVerificationPurpose, Prisma } from '@prisma/client';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { PlatformWhatsApp, WhatsAppCodeError } from '../whatsapp/platform-whatsapp';
import { PrismaService } from '../../prisma/prisma.service';
import { isPhoneApp } from '../auth/app-session';
import { refusal } from '../auth/sign-in-refusals';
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
/** On the HR pages a code counts for 5 minutes, so an hour of work with bank accounts needs about 12. */
export const HR_HOURLY_LIMIT = 15;

/**
 * Send limits for sign-in and add-a-number codes. They sit on whoever asks (the app's device
 * id, and more loosely the network address, since mobile carriers share addresses), plus a
 * per-number cap, so nobody can lock another person out of their own number: a trusted
 * requester (a phone the account already remembers) skips the per-number cap.
 */
export const CHALLENGE_LIMITS = {
  device: { perTenMinutes: 3, perDay: 10 },
  ip: { perTenMinutes: 10, perDay: 50 },
  /** Sign-in codes for the phone apps: on the first morning a whole shop signs in on one internet connection. */
  phoneAppIp: { perTenMinutes: 60, perDay: 150 },
  numberPerHour: 5,
} as const;
export const DEFAULT_DAILY_SMS_CAP = 500;
/** Of the day's text messages, the fraction (one in this many) that codes sent without a captcha may use. */
export const NO_CAPTCHA_DAILY_SHARE = 5;
const TEN_MINUTES_MS = 10 * 60_000;
const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

export type TicketPurpose = Extract<PhoneVerificationPurpose, 'SIGN_IN' | 'LINK' | 'SIGN_UP'>;
/** How a code reaches the person: a text message, or Softdigit's WhatsApp number. */
export type OtpChannel = 'sms' | 'whatsapp';
export const WHATSAPP_CODE_PROVIDER = 'whatsapp';
/** Locally, a "WhatsApp" code is the test code; its own name keeps the wait between codes per way of sending. */
export const WHATSAPP_TEST_PROVIDER = 'whatsapp-test';
/** `client`: the name of the phone app. */
export type OtpRequester = { deviceId?: string | null; ip?: string | null; client?: string | null };
/** userId is null for a SIGN_UP code and for an invited number: the account does not exist yet. */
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
  private readonly whatsapp: PlatformWhatsApp;
  private readonly codeKey: Buffer;

  constructor(private readonly prisma: PrismaService, config: ConfigService, @Optional() private readonly signals?: OpsSignalsService) {
    this.whatsapp = new PlatformWhatsApp(config);
    this.codeKey = createHash('sha256').update(`otp-code:${config.get<string>('JWT_SECRET') ?? ''}`).digest();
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
      const sent = await provider.send(phoneE164, purpose);
      this.signals?.note('sign_in_code_sent');
      return sent;
    } catch (error) {
      this.signals?.note('sign_in_code_failed');
      if (error instanceof SmsSendError) throw new ServiceUnavailableException(refusal(503, 'CODE_NOT_SENT', NOT_SENT));
      throw error;
    }
  }

  /** The daily text-message cap in force, for the check that warns before it is reached. */
  get dailyTextCap(): number {
    return this.dailyCap;
  }

  /**
   * Counting the codes and writing the new one in one short turn, before it is sent: whoever asks at the same moment waits and
   * counts it too. The locks are taken in the order of `who`, which is the same for everybody, and that of the day comes last.
   */
  private inTurn<T>(who: string[], work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      for (const one of who) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`otp-code:${one}`}, 0))`;
      return work(tx);
    }, { maxWait: 10_000, timeout: 10_000 });
  }

  /** Sends the code that is written already. One that was not sent does not count, so it is taken out again. */
  private async sendWritten(id: string, send: () => Promise<{ codeHash?: string | null; providerRef?: string | null }>): Promise<void> {
    const sent = await send().catch(async (error: unknown) => {
      await this.prisma.phoneVerification.deleteMany({ where: { id } }).catch((left: unknown) => this.logger.warn(`A code that was not sent is still counted: ${(left as Error).message}`));
      throw error;
    });
    await this.prisma.phoneVerification.update({ where: { id }, data: { codeHash: sent.codeHash ?? null, providerRef: sent.providerRef ?? null } });
  }

  /** All codes sent in the last 24 hours, whatever their purpose, stay under the daily cap. In the turn of the day. */
  private async assertDailyCap(tx: Prisma.TransactionClient, now: number): Promise<void> {
    // Placeholders for unknown numbers send nothing, so they do not use up the cap.
    const sent = await tx.phoneVerification.count({ where: { sentAt: { gt: new Date(now - 86_400_000) }, provider: { not: PLACEHOLDER_PROVIDER } } });
    if (sent >= this.dailyCap) {
      this.logger.warn(`Daily text-message cap reached (${this.dailyCap}); codes are paused.`);
      this.signals?.note('sign_in_code_cap_reached');
      throw new ServiceUnavailableException(refusal(503, 'CODE_NOT_SENT', 'Codes by text message are paused for now. Try again later, or sign in another way.'));
    }
  }

  private async assertRequesterLimits(tx: Prisma.TransactionClient, requester: OtpRequester, purpose: TicketPurpose, now: number): Promise<void> {
    const { deviceId, ip, client } = requester;
    const sentIn = (who: { deviceId: string } | { ip: string }, windowMs: number) => ({ ...who, purpose: { in: TICKET_PURPOSES }, sentAt: { gt: new Date(now - windowMs) } });
    const isOver = async (where: ReturnType<typeof sentIn>, limit: number) => (await tx.phoneVerification.count({ where })) >= limit;
    /** For the phone's own codes: seconds until the oldest of the last `limit` leaves the window. 0 when under the limit. */
    const phoneWait = async (id: string, limit: number, windowMs: number) => {
      const where = sentIn({ deviceId: id }, windowMs);
      if (!(await isOver(where, limit))) return 0;
      const oldest = await tx.phoneVerification.findFirst({ where, orderBy: { sentAt: 'desc' }, skip: limit - 1, select: { sentAt: true } });
      const freeAt = (oldest?.sentAt.getTime() ?? now) + windowMs;
      return Math.max(1, Math.ceil((freeAt - now) / 1000));
    };
    /** A network is shared, so its wait is a fixed time. */
    const networkWait = async (address: string, limit: number, windowMs: number, seconds: number) => ((await isOver(sentIn({ ip: address }, windowMs), limit)) ? seconds : 0);
    const { device } = CHALLENGE_LIMITS;
    // By the app alone, never by the number: the answers are the same for every number.
    const network = purpose === 'SIGN_IN' && isPhoneApp(client) ? CHALLENGE_LIMITS.phoneAppIp : CHALLENGE_LIMITS.ip;
    const waits = await Promise.all([
      ...(deviceId ? [phoneWait(deviceId, device.perTenMinutes, TEN_MINUTES_MS), phoneWait(deviceId, device.perDay, DAY_MS)] : []),
      ...(ip ? [networkWait(ip, network.perTenMinutes, TEN_MINUTES_MS, TEN_MINUTES_MS / 1000), networkWait(ip, network.perDay, DAY_MS, HOUR_MS / 1000)] : []),
    ]);
    const retryAfterSeconds = Math.max(0, ...waits);
    if (retryAfterSeconds) {
      throw new HttpException(refusal(429, 'CODE_LIMIT', 'Too many codes requested from this phone. Try again later.', { retryAfterSeconds }), HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /**
   * Sign-in and add-a-number codes: sends a code and returns a single-use ticket that the
   * code must be presented with (only its hash is stored). A sign-in code never cancels
   * another person's live code for the same number, so asking for codes to someone else's
   * number cannot stop them signing in; adding a number replaces the account's earlier code.
   * With no user (a sign-in for a number no account uses) nothing is sent, but a placeholder
   * is stored and counted the same way, so the answers never reveal whether a number is known.
   * `invited` sends a real code to a number that has no account yet but may join the HR app.
   */
  async startChallenge(args: { userId: string | null; phoneE164: string; purpose: TicketPurpose; requester: OtpRequester; trusted?: boolean; invited?: boolean }): Promise<{ ticket: string; expiresAt: Date }> {
    const provider = this.requireProvider();
    // A sign-in for a number no account uses: nothing is sent. A sign-up code has no account yet
    // either, but it is a real code (the number is being proved before the account exists).
    const placeholder = args.userId === null && args.purpose === 'SIGN_IN' && !args.invited;
    const { deviceId, ip } = args.requester;
    const who = [`number:${args.phoneE164}`, ...(ip ? [`ip:${ip}`] : []), ...(deviceId ? [`device:${deviceId}`] : []), ...(placeholder ? [] : ['day'])];
    const ticket = randomBytes(32).toString('base64url');
    const write = async (tx: Prisma.TransactionClient) => {
      const now = Date.now();
      await this.assertRequesterLimits(tx, args.requester, args.purpose, now);
      if (!args.trusted) {
        const byNumber = await tx.phoneVerification.count({
          where: { phoneE164: args.phoneE164, purpose: { in: TICKET_PURPOSES }, sentAt: { gt: new Date(now - 3600_000) } },
        });
        if (byNumber >= CHALLENGE_LIMITS.numberPerHour) {
          // Anybody can ask for a number, so the wait is a fixed time here too.
          throw new HttpException(
            refusal(429, 'CODE_LIMIT', 'Too many codes have been sent to this number. Try again in an hour, or sign in another way.', { retryAfterSeconds: HOUR_MS / 1000 }),
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
      }
      if (!placeholder) await this.assertDailyCap(tx, now);
      if (args.purpose === 'LINK' && args.userId) {
        await tx.phoneVerification.updateMany({
          where: { userId: args.userId, purpose: 'LINK', consumedAt: null, expiresAt: { gt: new Date(now) } },
          data: { expiresAt: new Date(now) },
        });
      }
      const expiresAt = new Date(now + OTP_TTL_MS);
      const { id } = await tx.phoneVerification.create({ data: {
        userId: args.userId, phoneE164: args.phoneE164, purpose: args.purpose, provider: placeholder ? PLACEHOLDER_PROVIDER : provider.name, expiresAt,
        ticketHash: sha256(ticket), deviceId: deviceId?.slice(0, 128) ?? null, ip: ip?.slice(0, 64) ?? null,
      }, select: { id: true } });
      return { id, expiresAt };
    };
    return TenantContext.runWithSystemAccess(async () => {
      const { id, expiresAt } = await this.inTurn(who, write);
      if (!placeholder) await this.sendWritten(id, () => this.deliver(provider, args.phoneE164, args.purpose));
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
    const ended = () => new BadRequestException(refusal(400, 'CODE_ENDED', EXPIRED));
    if (!ticket || typeof ticket !== 'string') throw ended();
    return TenantContext.runWithSystemAccess(async () => {
      const challenge = await this.prisma.phoneVerification.findUnique({ where: { ticketHash: sha256(ticket) } });
      // Another account's ticket is treated as unknown and left untouched (no try counted).
      const otherUser = expectedUserId !== undefined && challenge?.userId !== expectedUserId;
      if (!challenge || otherUser || challenge.purpose !== purpose || challenge.consumedAt || challenge.expiresAt.getTime() <= Date.now()) {
        throw ended();
      }
      // Count the attempt before checking, so parallel guesses cannot exceed the limit.
      const reserved = await this.prisma.phoneVerification.updateMany({
        where: { id: challenge.id, attempts: { lt: OTP_MAX_ATTEMPTS }, consumedAt: null },
        data: { attempts: { increment: 1 } },
      });
      if (!reserved.count) throw new BadRequestException(refusal(400, 'CODE_TRIES_USED', 'Too many attempts. Request a new code.'));
      const matches = challenge.provider !== PLACEHOLDER_PROVIDER && (await provider.verify(challenge, code));
      if (!matches) {
        const left = OTP_MAX_ATTEMPTS - challenge.attempts - 1;
        throw new BadRequestException(
          left > 0 ? refusal(400, 'CODE_WRONG', 'That code is not correct.') : refusal(400, 'CODE_TRIES_USED', 'That code is not correct. Request a new code.'),
        );
      }
      const now = new Date();
      const consumed = await this.prisma.phoneVerification.updateMany({
        where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now, verifiedAt: now },
      });
      if (!consumed.count) throw ended();
      return { id: challenge.id, userId: challenge.userId, phoneE164: challenge.phoneE164 };
    });
  }

  /** Whether phone codes can be sent at all. */
  available(): boolean {
    return this.provider !== null;
  }

  /** Which ways a code can be sent now. Locally (test provider) WhatsApp codes are the test code too. */
  channels(): Record<OtpChannel, boolean> {
    return { sms: this.provider !== null, whatsapp: this.isTestMode() || this.whatsapp.configured() };
  }

  private whatsappHash(code: string): string {
    return createHmac('sha256', this.codeKey).update(code).digest('hex');
  }

  /** A code on Softdigit's WhatsApp number: made here, only its keyed hash kept. */
  private async deliverOnWhatsApp(phoneE164: string): Promise<{ codeHash: string | null; providerRef: string | null }> {
    if (this.isTestMode()) {
      const sent = await this.provider!.send(phoneE164, 'MFA');
      return { codeHash: sent.codeHash ?? null, providerRef: sent.providerRef ?? null };
    }
    if (!this.whatsapp.configured()) throw new ServiceUnavailableException('Codes on WhatsApp are not available. Use the text message.');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    try {
      await this.whatsapp.sendLoginCode(phoneE164, code);
    } catch (error) {
      this.logger.warn(`WhatsApp code to ${maskPhone(phoneE164)} not sent: ${(error as Error).message}`);
      throw new ServiceUnavailableException(error instanceof WhatsAppCodeError && /being set up/.test(error.message) ? error.message : 'We couldn’t send the code on WhatsApp. Try the text message instead.');
    }
    return { codeHash: this.whatsappHash(code), providerRef: null };
  }

  private async matches(challenge: { provider: string; phoneE164: string; codeHash: string | null; providerRef: string | null }, code: string): Promise<boolean> {
    if (challenge.provider === WHATSAPP_CODE_PROVIDER) {
      if (!challenge.codeHash || !/^\d{6}$/.test(code)) return false;
      const a = Buffer.from(this.whatsappHash(code));
      const b = Buffer.from(challenge.codeHash);
      return a.length === b.length && timingSafeEqual(a, b);
    }
    return this.requireProvider().verify(challenge, code);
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
    if (!this.provider) throw new ServiceUnavailableException(refusal(503, 'CODE_NOT_SENT', 'Phone verification is not available yet.'));
    return this.provider;
  }

  /**
   * A send that came with no captcha is also held to limits of its own: by the network it came from, and to a share of
   * the day's text messages, so that such sends cannot use up the codes people sign in with.
   */
  private async assertNoCaptchaLimits(tx: Prisma.TransactionClient, ip: string, purpose: PhoneVerificationPurpose, now: number): Promise<void> {
    const over = async (who: { ip: string } | { ip: { not: null } }, windowMs: number, limit: number) =>
      (await tx.phoneVerification.count({ where: { ...who, purpose, sentAt: { gt: new Date(now - windowMs) } } })) >= limit;
    const wait = (await over({ ip }, DAY_MS, CHALLENGE_LIMITS.ip.perDay)) ? HOUR_MS / 1000 : (await over({ ip }, TEN_MINUTES_MS, CHALLENGE_LIMITS.ip.perTenMinutes)) ? TEN_MINUTES_MS / 1000 : 0;
    if (wait) {
      throw new HttpException(refusal(429, 'CODE_LIMIT', 'Too many codes requested. Try again later.', { retryAfterSeconds: wait }), HttpStatus.TOO_MANY_REQUESTS);
    }
    // Only these rows of this purpose carry an address.
    if (await over({ ip: { not: null } }, DAY_MS, Math.ceil(this.dailyCap / NO_CAPTCHA_DAILY_SHARE))) {
      this.logger.warn('The daily share of text messages sent without a captcha is used up; those codes are paused.');
      throw new ServiceUnavailableException(refusal(503, 'CODE_NOT_SENT', 'Codes by text message are paused for now. Try again later.'));
    }
  }

  /** `ip`: the network address, given only for a send that came with no captcha. */
  async sendVerification(userId: string, phoneE164: string, purpose: PhoneVerificationPurpose, channel: OtpChannel = 'sms', ip?: string): Promise<{ expiresAt: Date }> {
    const provider = channel === 'sms' ? this.requireProvider() : null;
    const write = async (tx: Prisma.TransactionClient) => {
      const now = Date.now();
      // The wait between codes is per way of sending: "send on WhatsApp instead" works straight after a text.
      // A used code is finished with, so signing in again straight away gets a new one; the hourly limit still counts it.
      const sameWay = channel === 'sms' ? { provider: { notIn: [WHATSAPP_CODE_PROVIDER, WHATSAPP_TEST_PROVIDER] } } : { provider: { in: [WHATSAPP_CODE_PROVIDER, WHATSAPP_TEST_PROVIDER] } };
      const latest = await tx.phoneVerification.findFirst({ where: { userId, purpose, ...sameWay }, orderBy: { sentAt: 'desc' } });
      if (latest && !latest.verifiedAt && now - latest.sentAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
        const wait = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - latest.sentAt.getTime())) / 1000);
        throw new HttpException(refusal(429, 'CODE_LIMIT', `Please wait ${wait} seconds before requesting another code.`, { retryAfterSeconds: wait }), HttpStatus.TOO_MANY_REQUESTS);
      }
      const hourAgo = new Date(now - 3600_000);
      const [byUser, byPhone] = await Promise.all([
        tx.phoneVerification.count({ where: { userId, purpose, sentAt: { gt: hourAgo } } }),
        tx.phoneVerification.count({ where: { phoneE164, purpose, sentAt: { gt: hourAgo } } }),
      ]);
      const limit = purpose === 'HR_ACCESS' ? HR_HOURLY_LIMIT : OTP_HOURLY_LIMIT;
      if (byUser >= limit || byPhone >= limit) {
        throw new HttpException(refusal(429, 'CODE_LIMIT', 'Too many codes requested. Try again in an hour.', { retryAfterSeconds: HOUR_MS / 1000 }), HttpStatus.TOO_MANY_REQUESTS);
      }
      if (ip) await this.assertNoCaptchaLimits(tx, ip.slice(0, 64), purpose, now);
      await this.assertDailyCap(tx, now);
      // A new code replaces any earlier one for this user and purpose.
      await tx.phoneVerification.updateMany({ where: { userId, purpose, verifiedAt: null, expiresAt: { gt: new Date(now) } }, data: { expiresAt: new Date(now) } });
      const expiresAt = new Date(now + OTP_TTL_MS);
      const name = provider?.name ?? (this.isTestMode() ? WHATSAPP_TEST_PROVIDER : WHATSAPP_CODE_PROVIDER);
      const { id } = await tx.phoneVerification.create({ data: { userId, phoneE164, purpose, provider: name, expiresAt, ...(ip ? { ip: ip.slice(0, 64) } : {}) }, select: { id: true } });
      return { id, expiresAt };
    };
    return TenantContext.runWithSystemAccess(async () => {
      const { id, expiresAt } = await this.inTurn([`number:${phoneE164}`, ...(ip ? [`ip:${ip}`] : []), `user:${userId}`, 'day'], write);
      await this.sendWritten(id, () => (provider ? this.deliver(provider, phoneE164, purpose) : this.deliverOnWhatsApp(phoneE164)));
      return { expiresAt };
    });
  }

  /**
   * Checks a code against this user's live challenge for this phone and purpose.
   * Returns the verified challenge id; idempotent for an already verified challenge, unless
   * `once` is set (two-step codes), when a used code is refused and a new one must be requested.
   */
  async verifyVerification(userId: string, phoneE164: string, purpose: PhoneVerificationPurpose, code: string, opts: { once?: boolean } = {}): Promise<string> {
    return TenantContext.runWithSystemAccess(async () => {
      const challenge = await this.prisma.phoneVerification.findFirst({
        where: { userId, phoneE164, purpose, expiresAt: { gt: new Date() } },
        orderBy: { sentAt: 'desc' },
      });
      if (!challenge) throw new BadRequestException(refusal(400, 'CODE_ENDED', 'This code has expired. Request a new one.'));
      if (challenge.verifiedAt) {
        if (opts.once) throw new BadRequestException(refusal(400, 'CODE_ENDED', 'This code was already used. Request a new one.'));
        return challenge.id;
      }
      // Count the attempt before checking, so parallel guesses cannot exceed the limit.
      const reserved = await this.prisma.phoneVerification.updateMany({ where: { id: challenge.id, attempts: { lt: OTP_MAX_ATTEMPTS }, verifiedAt: null }, data: { attempts: { increment: 1 } } });
      if (!reserved.count) {
        // The same code sent twice at once: the other request was faster, which is no wrong try.
        const now = await this.prisma.phoneVerification.findUnique({ where: { id: challenge.id }, select: { verifiedAt: true } });
        if (now?.verifiedAt && opts.once) throw new BadRequestException(refusal(400, 'CODE_ENDED', 'This code was already used. Request a new one.'));
        throw new BadRequestException(refusal(400, 'CODE_TRIES_USED', 'Too many attempts. Request a new code.'));
      }
      if (!(await this.matches(challenge, code))) throw new BadRequestException(refusal(400, 'CODE_WRONG', 'That code is not correct.'));
      // Claimed only if still unused, so two requests with one code cannot both pass.
      const claimed = await this.prisma.phoneVerification.updateMany({ where: { id: challenge.id, verifiedAt: null }, data: { verifiedAt: new Date() } });
      if (!claimed.count && opts.once) throw new BadRequestException(refusal(400, 'CODE_ENDED', 'This code was already used. Request a new one.'));
      return challenge.id;
    });
  }
}
