import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthChallengePurpose } from '@prisma/client';
import { createHash, randomBytes, randomInt } from 'crypto';
import { signInFingerprint, signPlatformStepUpPass } from '@/common/auth/platform-step-up';
import { MailService } from '@/common/mail/mail.service';
import { platformStepUpCodeHtml, platformStepUpCodeSubject, platformStepUpCodeText } from '@/common/mail/phone-sign-in.template';
import { OtpService } from '@/common/otp/otp.service';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { MfaService } from './mfa.service';
import { maskEmail } from './phone-sign-in.service';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const PLATFORM_EMAIL_CODE_TTL_MS = 10 * 60_000;
export const PLATFORM_EMAIL_CODE_MAX_ATTEMPTS = 5;
/** An authenticator code stays valid for about 90 seconds; once used for a step-up it is refused for this long. */
const USED_TOTP_TTL_MS = 3 * 60_000;

type Admin = { id: string };
type Ctx = { authorization: unknown; ip?: string | null; userAgent?: string | null };

/**
 * Step-up for the Control Center (release 13): before a money or account change, the admin confirms with a fresh
 * authenticator code or a code emailed to them, and gets a 5-minute pass tied to this sign-in
 * (common/auth/platform-step-up.ts).
 *
 * "Fresh": an authenticator code that already gave a pass is refused for 3 minutes, so a code seen over the admin's
 * shoulder, or replayed from a request log, gives nothing. Emailed codes work once, for 10 minutes, 5 tries, and only
 * for the sign-in that asked for them; only the newest one works.
 */
@Injectable()
export class PlatformStepUpService {
  private readonly logger = new Logger(PlatformStepUpService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly mfa: MfaService,
    private readonly mail: MailService,
    private readonly otp: OtpService,
  ) {}

  private sys<T>(fn: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(fn);
  }

  private signIn(ctx: Ctx): string {
    const signIn = signInFingerprint(ctx.authorization);
    if (!signIn) throw new BadRequestException('Sign in again, then confirm.');
    return signIn;
  }

  /** Emailed codes are kept for one sign-in: the challenge row's device column names it. */
  private static target(signIn: string) {
    return `platform:${signIn}`;
  }

  private account(userId: string) {
    return this.sys(() => this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, email: true, mfaEnabled: true, mfaSecretEncrypted: true } }));
  }

  /** What this admin can confirm with. */
  async options(admin: Admin) {
    const account = await this.account(admin.id);
    return { authenticator: account.mfaEnabled && Boolean(account.mfaSecretEncrypted), emailMasked: maskEmail(account.email), passMinutes: 5 };
  }

  /** A 6-digit code to the admin's own email, for this sign-in only. */
  async startEmailCode(admin: Admin, ctx: Ctx) {
    const signIn = this.signIn(ctx);
    const account = await this.account(admin.id);
    const testCode = this.otp.testCode();
    if (!testCode && !this.mail.isConfigured()) throw new ServiceUnavailableException('We could not email a code right now. Use your authenticator app.');
    const ticket = randomBytes(32).toString('base64url');
    const code = testCode ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + PLATFORM_EMAIL_CODE_TTL_MS);
    await this.sys(async () => {
      // Only the newest emailed code works (codes kept as used-authenticator markers have no code hash).
      await this.prisma.authChallenge.updateMany({
        where: { userId: admin.id, purpose: AuthChallengePurpose.PLATFORM_STEP_UP_EMAIL, consumedAt: null, codeHash: { not: null } },
        data: { consumedAt: new Date() },
      });
      await this.prisma.authChallenge.create({
        data: {
          userId: admin.id,
          purpose: AuthChallengePurpose.PLATFORM_STEP_UP_EMAIL,
          tokenHash: sha256(ticket),
          codeHash: sha256(`${ticket}:${code}`),
          deviceId: PlatformStepUpService.target(signIn),
          expiresAt,
          requestedIp: ctx.ip ?? null,
          requestedUserAgent: ctx.userAgent?.slice(0, 512) ?? null,
        },
      });
    });
    if (this.mail.isConfigured()) {
      const content = { userName: account.name, code, expiresMinutes: PLATFORM_EMAIL_CODE_TTL_MS / 60_000 };
      try {
        await this.mail.sendPlatformMail({ template: 'platform_step_up_code', sensitive: true, to: account.email, subject: platformStepUpCodeSubject(), text: platformStepUpCodeText(content), html: platformStepUpCodeHtml(content) });
      } catch {
        if (!testCode) throw new ServiceUnavailableException('We could not email a code right now. Use your authenticator app.');
      }
    }
    return { ticket, emailMasked: maskEmail(account.email), expiresAt: expiresAt.toISOString(), testMode: Boolean(testCode) };
  }

  /** The emailed code (with its ticket) or a fresh authenticator code: a 5-minute pass for this sign-in. */
  async verify(admin: Admin, code: string, ticket: string | undefined, ctx: Ctx) {
    const signIn = this.signIn(ctx);
    if (!/^\d{6}$/.test(code ?? '')) throw new BadRequestException('Enter the 6-digit code.');
    if (ticket) await this.verifyEmailCode(admin.id, signIn, ticket, code);
    else await this.verifyAuthenticator(admin.id, code);
    this.logger.log(JSON.stringify({ event: 'PLATFORM_STEP_UP_PASSED', userId: admin.id, via: ticket ? 'email' : 'authenticator' }));
    return signPlatformStepUpPass(this.config, admin.id, signIn);
  }

  private async verifyAuthenticator(userId: string, code: string) {
    const account = await this.account(userId);
    if (!account.mfaEnabled || !account.mfaSecretEncrypted) throw new BadRequestException('No authenticator app is set up. Ask for a code by email.');
    if (!(await this.mfa.verifyAuthenticatorCode(userId, code))) throw new BadRequestException('That code is not correct.');
    const marker = sha256(`platform-step-up-totp:${userId}:${code}`);
    const now = new Date();
    // One step-up per authenticator code: the lock makes two requests with the same code take turns.
    const fresh = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`platform-step-up:${userId}`}::text))`;
        const used = await tx.authChallenge.findFirst({ where: { userId, purpose: AuthChallengePurpose.PLATFORM_STEP_UP_EMAIL, tokenHash: marker, expiresAt: { gt: now } }, select: { id: true } });
        if (used) return false;
        await tx.authChallenge.create({
          data: { userId, purpose: AuthChallengePurpose.PLATFORM_STEP_UP_EMAIL, tokenHash: marker, expiresAt: new Date(now.getTime() + USED_TOTP_TTL_MS), consumedAt: now },
        });
        return true;
      }),
    );
    if (!fresh) throw new BadRequestException('That code was already used. Wait for the next one.');
  }

  private async verifyEmailCode(userId: string, signIn: string, ticket: string, code: string) {
    const expired = 'This code has expired. Ask for a new one.';
    const challenge = await this.sys(() =>
      this.prisma.authChallenge.findFirst({ where: { tokenHash: sha256(ticket), purpose: AuthChallengePurpose.PLATFORM_STEP_UP_EMAIL, userId } }),
    );
    if (!challenge || !challenge.codeHash || challenge.consumedAt || challenge.expiresAt.getTime() <= Date.now() || challenge.deviceId !== PlatformStepUpService.target(signIn)) {
      throw new BadRequestException(expired);
    }
    // Count the try before checking, so parallel guesses cannot exceed the limit.
    const reserved = await this.sys(() =>
      this.prisma.authChallenge.updateMany({ where: { id: challenge.id, consumedAt: null, attemptCount: { lt: PLATFORM_EMAIL_CODE_MAX_ATTEMPTS } }, data: { attemptCount: { increment: 1 } } }),
    );
    if (!reserved.count) throw new BadRequestException('Too many attempts. Ask for a new code.');
    if (challenge.codeHash !== sha256(`${ticket}:${code}`)) throw new BadRequestException('That code is not correct.');
    const consumed = await this.sys(() => this.prisma.authChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: new Date() } }));
    if (!consumed.count) throw new BadRequestException(expired);
  }
}
