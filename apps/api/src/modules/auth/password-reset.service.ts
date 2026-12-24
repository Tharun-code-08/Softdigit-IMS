import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PasswordResetMethod } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes, randomInt } from 'crypto';
import { request } from 'undici';
import { refusal } from '../../common/auth/sign-in-refusals';
import { MailService } from '../../common/mail/mail.service';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { AuthService, type LoginContext } from './auth.service';
import { MfaService } from './mfa.service';
import { SecurityAlertsService } from './security-alerts.service';
import { CompleteAppPasswordResetDto } from './dto/complete-app-password-reset.dto';
import { CompletePasswordResetLinkDto } from './dto/complete-password-reset-link.dto';
import { CompletePasswordResetOtpDto } from './dto/complete-password-reset-otp.dto';
import { RequestPasswordResetDto } from './dto/request-password-reset.dto';

const RESET_TTL_MINUTES = 10;
const RESET_MAX_ATTEMPTS = 5;
const RESET_REQUEST_COOLDOWN_SECONDS = 60;
const RESET_MAX_REQUESTS_PER_HOUR = 5;
/** For one connection, as for codes by text message. */
const RESET_MAX_PER_NETWORK = [
  { windowMs: 600_000, limit: 10 },
  { windowMs: 86_400_000, limit: 50 },
];

/** The code does not open a reset. The website reads the message. `compared`: the code was held against a stored one. */
class ResetCodeRefused extends BadRequestException {
  constructor(message: string, readonly compared = false) {
    super(message);
  }
}

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);
  /** Stands in for the stored code when there is none. */
  private noCode?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
    @Optional() private readonly securityAlerts?: SecurityAlertsService,
  ) {}

  private normalizeEmail(email: string) {
    return email.toLowerCase().trim();
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private bcryptRounds() {
    const value = Number(this.config.get('BCRYPT_ROUNDS') ?? 12);
    return Number.isFinite(value) && value >= 10 && value <= 14 ? value : 12;
  }

  private resetTtlMs() {
    return RESET_TTL_MINUTES * 60_000;
  }

  private requestCooldownMs() {
    return RESET_REQUEST_COOLDOWN_SECONDS * 1000;
  }

  private maxOtpAttempts() {
    return RESET_MAX_ATTEMPTS;
  }

  private generateOtp(): string {
    return String(randomInt(100_000, 1_000_000));
  }

  private genericRequestResponse(method: RequestPasswordResetDto['method']) {
    return {
      ok: true,
      method,
      message:
        method === 'otp'
          ? 'If an account exists, a reset code has been sent to the email address.'
          : 'If an account exists, a reset link has been sent to the email address.',
    };
  }

  private turnstileSecret(): string | undefined {
    const secret = this.config.get<string>('TURNSTILE_SECRET_KEY')?.trim();
    return secret || undefined;
  }

  private async verifyTurnstile(responseToken?: string) {
    const secret = this.turnstileSecret();
    if (!secret) return;
    if (!responseToken) {
      throw new BadRequestException('Captcha verification failed. Please try again.');
    }

    try {
      const { statusCode, body } = await request(
        'https://challenges.cloudflare.com/turnstile/v0/siteverify',
        {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ secret, response: responseToken }).toString(),
        },
      );

      if (statusCode >= 500) {
        throw new ServiceUnavailableException('Captcha verification is unavailable. Try again.');
      }

      const payload = (await body.json()) as { success?: boolean; 'error-codes'?: string[] };
      if (!payload.success) {
        this.logger.warn(
          `Turnstile verification failed during password reset: ${JSON.stringify(payload['error-codes'] ?? [])}`,
        );
        throw new BadRequestException('Captcha verification failed. Please try again.');
      }
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof ServiceUnavailableException) {
        throw err;
      }
      this.logger.error(`Turnstile verify error during password reset: ${(err as Error).message}`);
      throw new ServiceUnavailableException('Captcha verification is unavailable. Try again.');
    }
  }

  /** Returns when the new password was set: the sign-in that follows was opened with it. */
  private async applyPasswordReset(userId: string, email: string, requestId: string, newPassword: string, ctx: LoginContext = {}): Promise<Date> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) {
      throw new ResetCodeRefused('Reset request is invalid or expired.', true);
    }

    const passwordHash = await bcrypt.hash(newPassword, this.bcryptRounds());
    const passwordChangedAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      const current = await tx.passwordResetRequest.updateMany({
        where: {
          id: requestId,
          userId,
          email,
          consumedAt: null,
          expiresAt: { gt: passwordChangedAt },
        },
        data: { consumedAt: passwordChangedAt },
      });
      if (current.count !== 1) {
        throw new ResetCodeRefused('Reset request is invalid or expired.', true);
      }

      await tx.passwordResetRequest.updateMany({
        where: {
          email,
          consumedAt: null,
        },
        data: { consumedAt: passwordChangedAt },
      });

      // Only for the address the mail went to.
      const isStillTheirs = await tx.user.updateMany({
        where: { id: userId, email },
        data: {
          passwordHash,
          passwordChangedAt,
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });
      if (isStillTheirs.count !== 1) throw new ResetCodeRefused('Reset request is invalid or expired.', true);

      // Only the person reads this mailbox. The first time for an address counts: two-step turned on after it stays theirs
      // through later resets, and one from before does not count.
      await tx.user.updateMany({
        where: { id: userId, OR: [{ loginProvenAt: null }, { loginProvenFor: null }, { loginProvenFor: { not: email } }] },
        data: { loginProvenAt: passwordChangedAt, loginProvenFor: email, mfaOwnSince: null },
      });

      await tx.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: passwordChangedAt },
      });
      await tx.signupIntent.updateMany({
        where: { userId },
        data: { expiresAt: passwordChangedAt, pkceVerifier: null, securityVerifiedAt: null },
      });
      await tx.authChallenge.updateMany({ where: { userId, consumedAt: null }, data: { consumedAt: passwordChangedAt } });
      await tx.trustedMfaDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: passwordChangedAt } });
    });
    // Remembered phones (platform data, system access only): number sign-ins ask for the emailed code again.
    await TenantContext.runWithSystemAccess(() =>
      this.prisma.trustedAppDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: passwordChangedAt } }),
    );
    // Their step-up keys too (mobile A11): after a reset, each phone confirms with a code first.
    await TenantContext.runWithSystemAccess(() => this.prisma.stepUpDevice.deleteMany({ where: { userId } }));
    // Tell the owner once the change has committed; a failed send never blocks the reset.
    void this.securityAlerts?.notify(userId, 'password_reset', {
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      deviceName: ctx.deviceName,
      deviceKey: ctx.deviceId ?? ctx.userAgent,
    });
    return passwordChangedAt;
  }

  async requestReset(dto: RequestPasswordResetDto, ctx: LoginContext = {}) {
    if (!this.mail.isConfigured()) {
      throw new ServiceUnavailableException(
        'Password reset email is not configured. Contact support to reset your password.',
      );
    }

    const email = this.normalizeEmail(dto.email);
    const method =
      dto.method === 'magic_link' ? PasswordResetMethod.MAGIC_LINK : PasswordResetMethod.OTP;

    // Cooldown and hourly cap per email, counting used-up codes too: a code burnt by
    // wrong guesses must not buy an immediate fresh one (5 guesses per code otherwise).
    const now = Date.now();
    const lastRequest = await this.prisma.passwordResetRequest.findFirst({
      where: { email, createdAt: { gt: new Date(now - this.requestCooldownMs()) } },
      select: { id: true },
    });
    if (lastRequest) return this.genericRequestResponse(dto.method);
    const lastHour = await this.prisma.passwordResetRequest.count({
      where: { email, createdAt: { gt: new Date(now - 3_600_000) } },
    });
    if (lastHour >= RESET_MAX_REQUESTS_PER_HOUR) return this.genericRequestResponse(dto.method);

    if (ctx.ip) {
      for (const { windowMs, limit } of RESET_MAX_PER_NETWORK) {
        const sent = await this.prisma.passwordResetRequest.count({ where: { requestedIp: ctx.ip, createdAt: { gt: new Date(now - windowMs) } } });
        if (sent >= limit) return this.genericRequestResponse(dto.method);
      }
    }

    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) {
      return this.genericRequestResponse(dto.method);
    }

    const expiresAt = new Date(Date.now() + this.resetTtlMs());
    const sentAt = new Date();
    const token = method === PasswordResetMethod.MAGIC_LINK ? randomBytes(32).toString('base64url') : null;
    const otp = method === PasswordResetMethod.OTP ? this.generateOtp() : null;
    const otpHash = otp ? await bcrypt.hash(otp, this.bcryptRounds()) : null;
    const linkTokenHash = token ? this.hashToken(token) : null;

    await this.prisma.passwordResetRequest.updateMany({
      where: { email, consumedAt: null },
      data: { consumedAt: sentAt },
    });

    const reset = await this.prisma.passwordResetRequest.create({
      data: {
        userId: user.id,
        email,
        method,
        otpHash,
        linkTokenHash,
        expiresAt,
        lastSentAt: sentAt,
        requestedIp: ctx.ip ?? null,
        requestedUserAgent: ctx.userAgent?.slice(0, 512) ?? null,
      },
    });

    try {
      if (method === PasswordResetMethod.OTP && otp) {
        await this.mail.sendPasswordResetOtp({
          to: email,
          userName: user.name || email.split('@')[0],
          otpCode: otp,
          expiresMinutes: RESET_TTL_MINUTES,
        });
      } else if (method === PasswordResetMethod.MAGIC_LINK && token) {
        await this.mail.sendPasswordResetLink({
          to: email,
          userName: user.name || email.split('@')[0],
          token,
          expiresMinutes: RESET_TTL_MINUTES,
        });
      }
    } catch (err) {
      await this.prisma.passwordResetRequest.delete({ where: { id: reset.id } }).catch(() => undefined);
      this.logger.error(`Password reset delivery failed for user ${user.id}: ${(err as Error).message}`);
      throw new ServiceUnavailableException(
        'Could not deliver the password reset email. Please try again in a few minutes.',
      );
    }

    return this.genericRequestResponse(dto.method);
  }

  async previewMagicLink(token: string) {
    const tokenHash = this.hashToken(token);
    const reset = await this.prisma.passwordResetRequest.findFirst({
      where: {
        method: PasswordResetMethod.MAGIC_LINK,
        linkTokenHash: tokenHash,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: { user: true },
    });

    if (!reset || !reset.user?.isActive) {
      throw new BadRequestException('Reset link is invalid or expired.');
    }

    return {
      email: reset.email,
      expiresAt: reset.expiresAt.toISOString(),
    };
  }

  async completeMagicLink(dto: CompletePasswordResetLinkDto, ctx: LoginContext = {}) {
    await this.verifyTurnstile(dto.turnstileToken);

    const tokenHash = this.hashToken(dto.token);
    const reset = await this.prisma.passwordResetRequest.findFirst({
      where: {
        method: PasswordResetMethod.MAGIC_LINK,
        linkTokenHash: tokenHash,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: { user: true },
      orderBy: { createdAt: 'desc' },
    });

    if (!reset || !reset.user?.isActive) {
      throw new BadRequestException('Reset link is invalid or expired.');
    }

    const passwordSetAt = await this.applyPasswordReset(reset.userId, reset.email, reset.id, dto.newPassword, ctx);
    return this.signInAfterReset(reset.user, { ...ctx, passwordSetAt });
  }

  /**
   * A reset proves control of the inbox, not the second factor: an account with an
   * authenticator still has to pass it, so it gets the login challenge instead of a session.
   */
  private async signInAfterReset(user: { id: string; email: string; mfaEnabled: boolean }, ctx: LoginContext) {
    if (user.mfaEnabled) return this.mfa.createLoginChallenge(user.id, user.email, ctx);
    return this.auth.issueSessionForUser(user.id, ctx);
  }

  async completeOtp(dto: CompletePasswordResetOtpDto, ctx: LoginContext = {}) {
    await this.verifyTurnstile(dto.turnstileToken);
    return this.finishOtp(dto, ctx);
  }

  /** The same step in a phone app. Every code that does not work gets one answer. */
  async completeOtpInApp(dto: CompleteAppPasswordResetDto, ctx: LoginContext) {
    try {
      return await this.finishOtp(dto, ctx);
    } catch (error) {
      if (!(error instanceof ResetCodeRefused)) throw error;
      if (!error.compared) {
        this.noCode ??= bcrypt.hash(randomBytes(16).toString('hex'), this.bcryptRounds());
        await bcrypt.compare(dto.otp, await this.noCode);
      }
      throw new BadRequestException(refusal(400, 'RESET_CODE_REFUSED', 'That code is not right, or it has ended. Ask for a new one.'));
    }
  }

  private async finishOtp(dto: CompleteAppPasswordResetDto, ctx: LoginContext) {
    const email = this.normalizeEmail(dto.email);
    const reset = await this.prisma.passwordResetRequest.findFirst({
      where: {
        email,
        method: PasswordResetMethod.OTP,
        consumedAt: null,
      },
      include: { user: true },
      orderBy: { createdAt: 'desc' },
    });

    if (!reset || !reset.user?.isActive || !reset.otpHash) {
      throw new ResetCodeRefused('Invalid or expired reset code.');
    }

    if (reset.expiresAt.getTime() <= Date.now()) {
      throw new ResetCodeRefused('Reset code has expired. Request a new code.');
    }

    if (reset.attemptCount >= this.maxOtpAttempts()) {
      throw new ResetCodeRefused('Too many attempts. Request a new reset code.');
    }

    // Reserve the attempt atomically before comparing, so parallel guesses
    // cannot all pass the cap check above and each get a try.
    const max = this.maxOtpAttempts();
    const reserved = await this.prisma.passwordResetRequest.updateMany({
      where: { id: reset.id, consumedAt: null, attemptCount: { lt: max } },
      data: { attemptCount: { increment: 1 } },
    });
    if (reserved.count !== 1) {
      throw new ResetCodeRefused('Too many attempts. Request a new reset code.');
    }

    const otpOk = await bcrypt.compare(dto.otp, reset.otpHash);
    if (!otpOk) {
      const exhausted = await this.prisma.passwordResetRequest.updateMany({
        where: { id: reset.id, consumedAt: null, attemptCount: { gte: max } },
        data: { consumedAt: new Date() },
      });
      if (exhausted.count > 0) {
        throw new ResetCodeRefused('Too many attempts. Request a new reset code.', true);
      }
      throw new ResetCodeRefused('Invalid or expired reset code.', true);
    }

    const passwordSetAt = await this.applyPasswordReset(reset.userId, reset.email, reset.id, dto.newPassword, ctx);
    return this.signInAfterReset(reset.user, { ...ctx, passwordSetAt });
  }
}
