import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, Optional, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthChallengePurpose, MfaMethod, OnboardingStage, type Prisma, type RoleName } from '@prisma/client';
import { HR_APP_CLIENT, isPhoneApp } from '../../common/auth/app-session';
import { secondStepOf } from '../../common/auth/second-step';
import { HrDoor } from '../../common/auth/hr-door.service';
import { isOwnSignIn } from '../../common/auth/pay-logins';
import { isPhoneAppSignIn } from '../../common/auth/phone-app-sign-in';
import { assertStepUp } from '../../common/auth/step-up';
import type { RequestUser } from '../../common/types/request-user';
import { realEmail } from '../../common/auth/no-email';
import { mfaRequiredFor, stageAfterSecurity } from '../../common/auth/onboarding-stage';
import { refusal, type SignInRefusal } from '../../common/auth/sign-in-refusals';
import * as bcrypt from 'bcrypt';
import { generateSecret, generateURI, verifySync } from 'otplib';
import * as QRCode from 'qrcode';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'crypto';
import { TenantContext } from '../../common/tenant/tenant-context';
import { OtpService, type OtpChannel } from '../../common/otp/otp.service';
import { maskPhone, toE164 } from '../../common/otp/phone';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService, type LoginContext } from './auth.service';
import { MfaEnrollVerifyDto } from './dto/mfa-enroll-verify.dto';
import { MfaLoginVerifyDto, type MfaCodeMethod } from './dto/mfa-login-verify.dto';
import { MfaRemoveMethodDto, MfaSettingsVerifyDto } from './dto/mfa-settings-verify.dto';
import type { MfaPhoneResendDto, MfaPhoneStartDto, MfaPhoneVerifyDto } from './dto/mfa-phone.dto';
import { SecurityAlertsService, type SecurityAlertExtra, type SecurityAlertKind } from './security-alerts.service';
import { PhoneShareService } from './phone-share.service';
import { tooManyCodes, WrongCodes } from './wrong-codes';

/** What a code to the mobile is for. One for the HR pages opens nothing else, and the other way round. */
type CodePurpose = 'MFA' | 'HR_ACCESS';

/** An authenticator code works for about 90 seconds; a used one is remembered for this long. */
const USED_APP_CODE_MS = 3 * 60_000;

type ChallengeRecord = Awaited<ReturnType<MfaService['findValidChallenge']>>;

/** Window in which failed login MFA codes add up across fresh challenges. */
const MFA_FAILURE_WINDOW_MS = 30 * 60_000;


/** "1 try left", "4 tries left". */
const triesLeft = (n: number) => `${n} ${n === 1 ? 'try' : 'tries'} left`;

const loginLocked = (until?: Date | null) =>
  new BadRequestException(
    refusal(
      400,
      'LOGIN_LOCKED',
      'Too many MFA attempts. Your account is temporarily locked. Try signing in again later.',
      until ? { retryAfterSeconds: Math.max(1, Math.ceil((until.getTime() - Date.now()) / 1000)) } : undefined,
    ),
  );

/** Marks an authenticator setup that is added next to mobile codes (checked again when it is verified). */
const ADD_TO_MOBILE_MARK = 'add-to-sms';

/**
 * The two ways to confirm a sign-in. A person can have both: `mfaMethod` is the main one and
 * is SMS whenever mobile codes are on; the authenticator app is on whenever a secret is stored.
 */
type FactorUser = { mfaEnabled: boolean; mfaMethod: MfaMethod | null; mfaSecretEncrypted: string | null; phoneE164: string | null };
const hasMobileCodes = (user: FactorUser) => user.mfaEnabled && user.mfaMethod === MfaMethod.SMS && !!user.phoneE164;
const hasAuthenticator = (user: FactorUser) => user.mfaEnabled && !!user.mfaSecretEncrypted;

/** What the sign-in page needs to say where the code went. */
export type LoginCodeDelivery = {
  phone: string;
  codeSent: boolean;
  channel: OtpChannel | null;
  sendError: string | null;
  /** Set when only the wait between codes, or the limit, was in the way: a new code can be asked for after it. */
  sendRetryAfterSeconds?: number;
};

@Injectable()
export class MfaService {
  private readonly logger = new Logger(MfaService.name);
  private readonly wrongProofs: WrongCodes;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly auth: AuthService,
    @Optional() private readonly securityAlerts?: SecurityAlertsService,
    @Optional() private readonly otp?: OtpService,
    @Optional() private readonly share?: PhoneShareService,
    private readonly hrDoor?: HrDoor,
  ) {
    this.wrongProofs = new WrongCodes(prisma, 'two-step-tries');
  }

  /** The phone app confirms it is the person before two-step gives their account its first number. */
  async assertFirstNumberConfirmed(user: RequestUser, headers: Record<string, unknown> | undefined): Promise<void> {
    if (user.onboardingStage && user.onboardingStage !== OnboardingStage.DONE) return;
    if (!(await isPhoneAppSignIn(this.prisma, user))) return;
    const account = await this.findActiveUser(user.id);
    if (!account.phoneE164) assertStepUp(this.config, headers, user);
  }

  /** Before two-step is changed or Google is connected: see HrDoor.assertMayAddWayIn. */
  async assertMayAddWayIn(user: Pick<RequestUser, 'id' | 'sessionId'>): Promise<void> {
    await this.hrDoor?.assertMayAddWayIn(user);
  }

  /** Some roles keep two-step on, and so does whoever sees salaries. Turning it off to set it up anew may be the way there. */
  async whyItStaysOn(userId: string, roleName: RoleName, sessionId?: string): Promise<string | null> {
    if (await this.hrDoor?.mayRenewTwoStep(userId, sessionId)) return null;
    if (mfaRequiredFor(roleName)) return 'Your role must keep two-step verification on.';
    if (!(await this.hrDoor?.isNeededBy(userId))) return null;
    return 'You can see salaries, so two-step verification has to stay on. If HR asks you to set it up again, sign in with your email and password first.';
  }

  private requireOtp(): OtpService {
    if (!this.otp) throw new BadRequestException('Mobile codes are not available right now.');
    return this.otp;
  }

  /** Ways a code can go now; WhatsApp only when Softdigit's number can send it. */
  private codeChannels(): Record<OtpChannel, boolean> {
    return this.otp?.channels() ?? { sms: false, whatsapp: false };
  }

  /** Sends a two-step code; with no text-message service it goes on WhatsApp instead. */
  private async sendMfaCode(userId: string, phoneE164: string, channel: OtpChannel = 'sms', purpose: CodePurpose = 'MFA'): Promise<{ expiresAt: Date; channel: OtpChannel }> {
    const otp = this.requireOtp();
    const ways = otp.channels();
    const use: OtpChannel = channel === 'sms' && !ways.sms && ways.whatsapp ? 'whatsapp' : channel;
    const { expiresAt } = await otp.sendVerification(userId, phoneE164, purpose, use);
    return { expiresAt, channel: use };
  }

  /** Checks a mobile code once: a used, expired or wrong code throws with words for the person. */
  private async checkMfaCode(userId: string, phoneE164: string, code: string): Promise<void> {
    await this.requireOtp().verifyVerification(userId, phoneE164, 'MFA', code, { once: true });
  }

  private phoneHash(phoneE164: string) {
    return this.hashToken(`mfa-phone:${phoneE164}`);
  }

  private normalisePhone(raw: string | null | undefined): string {
    const phone = raw ? toE164(raw) : null;
    if (!phone) throw new BadRequestException('Enter a valid mobile number, like 98765 43210.');
    return phone;
  }

  /** A number another account has needs the platform admin's approval first (PhoneShareService). */
  private claimPhone(userId: string, phoneE164: string): Promise<{ phoneShared: boolean }> {
    if (!this.share) throw new BadRequestException('Mobile codes are not available right now.');
    return this.share.claim(userId, phoneE164);
  }

  /**
   * Proves the person holds a current second factor before it is changed or removed: the code
   * just sent to the number on the account, or an authenticator code. With both on, `method`
   * says which one the code came from; left out, it is the account's main method. Wrong ones add up
   * (WrongCodes): too many close these changes for a while. They never count for the sign-in, nor lock it.
   */
  private async verifySecondFactor(
    user: FactorUser & { id: string },
    code: string | undefined,
    method?: MfaCodeMethod,
  ): Promise<void> {
    const app = method ? method === 'totp' : user.mfaMethod !== MfaMethod.SMS;
    if (!code) {
      throw new BadRequestException(app ? 'Enter the code from your authenticator app.' : 'Enter the code we sent to your mobile.');
    }
    if (!app && !hasMobileCodes(user)) throw new BadRequestException('Codes to a mobile are not on for this account.');
    // Without an app no code can be right, so this is no try either.
    if (app && !user.mfaSecretEncrypted) throw new BadRequestException('Invalid authenticator code.');
    const check = await this.wrongProofs.check(user.id, () => (app ? this.isAppProof(user, code) : this.isMobileProof(user, code)));
    if (check.end === 'closed') {
      this.logger.warn(JSON.stringify({ event: 'TWO_STEP_TOO_MANY_CODES', userId: user.id }));
      throw tooManyCodes(check.until);
    }
    if (check.end === 'wrong') {
      throw new BadRequestException(app ? 'Invalid authenticator code.' : refusal(400, 'CODE_WRONG', 'That code is not correct.'));
    }
  }

  /** Whether the code of the app is right. A right one is used up for the HR pages. */
  private async isAppProof(user: FactorUser & { id: string }, code: string): Promise<boolean> {
    if (!this.isValidTotp(this.decryptSecret(user.mfaSecretEncrypted!), code)) return false;
    await this.noteUsedAppCode(user.id, code);
    return true;
  }

  /** Whether the code to the mobile is right. A right one is used up. One that has ended, or has no tries left, throws: that is no wrong code. */
  private async isMobileProof(user: FactorUser & { id: string }, code: string): Promise<boolean> {
    try {
      await this.checkMfaCode(user.id, user.phoneE164!, code);
      return true;
    } catch (error) {
      if (error instanceof BadRequestException && (error.getResponse() as { code?: SignInRefusal }).code === 'CODE_WRONG') return false;
      throw error;
    }
  }

  private assertAppCode(user: FactorUser, code: string): void {
    if (!user.mfaSecretEncrypted || !this.isValidTotp(this.decryptSecret(user.mfaSecretEncrypted), code)) {
      throw new BadRequestException('Invalid authenticator code.');
    }
  }

  private usedAppCode(userId: string, code: string) {
    return { userId, purpose: AuthChallengePurpose.HR_ACCESS, tokenHash: this.hashToken(`used-app-code:${userId}:${code}`) };
  }

  /** Remembers a right authenticator code, wherever it was typed: the HR pages take a code only once. */
  private async noteUsedAppCode(userId: string, code: string, db: Pick<Prisma.TransactionClient, 'authChallenge'> = this.prisma): Promise<void> {
    const now = new Date();
    await db.authChallenge.create({ data: { ...this.usedAppCode(userId, code), consumedAt: now, expiresAt: new Date(now.getTime() + USED_APP_CODE_MS) } });
  }

  /** Security email after a committed change; never blocks or fails the request. */
  private alert(userId: string, kind: SecurityAlertKind, ctx: LoginContext = {}, extra: SecurityAlertExtra = {}) {
    void this.securityAlerts?.notify(
      userId,
      kind,
      { ip: ctx.ip, userAgent: ctx.userAgent, deviceName: ctx.deviceName, deviceKey: ctx.deviceId ?? ctx.userAgent },
      extra,
    );
  }

  private bcryptRounds() {
    const value = Number(this.config.get('BCRYPT_ROUNDS') ?? 12);
    return Number.isFinite(value) && value >= 10 && value <= 14 ? value : 12;
  }

  private challengeTtlMs() {
    const minutes = Number(this.config.get('MFA_CHALLENGE_TTL_MIN') ?? 15);
    return Math.max(5, minutes) * 60_000;
  }

  private loginMaxAttempts() {
    return Number(this.config.get('MFA_LOGIN_MAX_ATTEMPTS') ?? 5);
  }

  private backupCodeCount() {
    return Number(this.config.get('MFA_BACKUP_CODE_COUNT') ?? 8);
  }

  private trustedDeviceTtlMs() {
    const days = Number(this.config.get('MFA_TRUSTED_DEVICE_DAYS') ?? 15);
    return Math.max(1, days) * 24 * 60 * 60 * 1000;
  }

  private attemptsRemaining(attemptCount: number) {
    return Math.max(0, this.loginMaxAttempts() - attemptCount);
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private encryptionKey() {
    const explicit = this.config.get<string>('MFA_SECRET_ENCRYPTION_KEY')?.trim();
    const seed =
      explicit ||
      `${this.config.get<string>('JWT_SECRET') ?? ''}:${this.config.get<string>('REFRESH_SECRET') ?? ''}:retail-ims-mfa`;
    return createHash('sha256').update(seed).digest();
  }

  private encryptSecret(secret: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
  }

  private decryptSecret(payload: string) {
    const [ivRaw, tagRaw, encryptedRaw] = payload.split('.');
    if (!ivRaw || !tagRaw || !encryptedRaw) {
      throw new UnauthorizedException('Stored MFA secret is invalid');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.encryptionKey(),
      Buffer.from(ivRaw, 'base64url'),
      { authTagLength: 16 },
    );
    decipher.setAuthTag(Buffer.from(tagRaw, 'base64url'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encryptedRaw, 'base64url')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  private normalizeBackupCode(code: string) {
    return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  private generateBackupCodes() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const nextChunk = () =>
      Array.from(randomBytes(4), (byte) => alphabet[byte % alphabet.length]).join('');
    return Array.from({ length: this.backupCodeCount() }, () => `${nextChunk()}-${nextChunk()}`);
  }

  private async consumePreviousChallenges(userId: string, purpose: AuthChallengePurpose) {
    await this.prisma.authChallenge.updateMany({
      where: { userId, purpose, consumedAt: null },
      data: { consumedAt: new Date() },
    });
  }

  private async createChallenge(userId: string, purpose: AuthChallengePurpose, ctx: LoginContext) {
    const rawToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.challengeTtlMs());
    const challenge = await this.prisma.authChallenge.create({
      data: {
        userId,
        purpose,
        tokenHash: this.hashToken(rawToken),
        expiresAt,
        requestedIp: ctx.ip ?? null,
        requestedUserAgent: ctx.userAgent?.slice(0, 512) ?? null,
        ...(isPhoneApp(ctx.client) && ctx.method === 'phone' ? { signInMethod: ctx.method } : {}),
        ...(ctx.passwordSetAt ? { passwordSetAt: ctx.passwordSetAt } : {}),
      },
    });
    return { rawToken, challenge };
  }

  private async findValidChallenge(token: string, purpose: AuthChallengePurpose) {
    const challenge = await this.prisma.authChallenge.findFirst({
      where: {
        purpose,
        tokenHash: this.hashToken(token),
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: { user: true },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge || !challenge.user?.isActive) {
      throw new BadRequestException(refusal(400, 'TWO_STEP_ENDED', 'MFA challenge is invalid or expired.'));
    }
    return challenge;
  }

  private async findActiveUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        isActive: true,
        mfaEnabled: true,
        mfaMethod: true,
        mfaEnrolledAt: true,
        mfaSecretEncrypted: true,
        phoneE164: true,
        phoneVerifiedAt: true,
      },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException('Account is not active');
    }
    return user;
  }

  private async buildTotpSetup(args: {
    email: string;
    secret: string;
    expiresAt: Date;
    attemptCount: number;
    logContext: string;
  }) {
    const otpAuthUrl = generateURI({
      issuer: 'SoftdigitIMS',
      label: realEmail(args.email) ?? 'HR app',
      secret: args.secret,
      period: 30,
    });
    let qrCodeDataUrl: string | null = null;
    try {
      qrCodeDataUrl = await QRCode.toDataURL(otpAuthUrl, {
        width: 240,
        margin: 1,
      });
    } catch (error) {
      this.logger.warn(
        `QR code generation failed for ${args.logContext} (${args.email}): ${(error as Error).message}`,
      );
    }

    return {
      email: realEmail(args.email),
      manualCode: args.secret,
      qrCodeDataUrl,
      otpAuthUrl,
      attemptsRemaining: this.attemptsRemaining(args.attemptCount),
      expiresAt: args.expiresAt.toISOString(),
    };
  }

  private isValidTotp(secret: string, code: string) {
    const verification = verifySync({
      secret,
      token: code,
      period: 30,
      epochTolerance: 30,
    });
    return verification.valid;
  }

  private async generateHashedBackupCodes() {
    const backupCodes = this.generateBackupCodes();
    const backupCodeHashes = await Promise.all(
      backupCodes.map((code) =>
        bcrypt.hash(this.normalizeBackupCode(code), this.bcryptRounds()),
      ),
    );
    return { backupCodes, backupCodeHashes };
  }

  private async failChallenge(challenge: ChallengeRecord) {
    const nextCount = challenge.attemptCount + 1;
    const remainingAttempts = this.attemptsRemaining(nextCount);
    await this.prisma.authChallenge.update({
      where: { id: challenge.id },
      data: {
        attemptCount: { increment: 1 },
        consumedAt: remainingAttempts === 0 ? new Date() : undefined,
      },
    });
    let lockedUntil: Date | null = null;
    if (remainingAttempts === 0 && challenge.purpose === AuthChallengePurpose.LOGIN_MFA_VERIFY) {
      lockedUntil = await this.auth.lockAccountForMfa(challenge.userId);
    }
    return { remainingAttempts, lockedUntil };
  }

  /**
   * Reserve one login MFA attempt before the code is checked, so parallel
   * guesses on one challenge cannot exceed the cap.
   */
  private async reserveLoginAttempt(challenge: ChallengeRecord) {
    const reserved = await this.prisma.authChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null, attemptCount: { lt: this.loginMaxAttempts() } },
      data: { attemptCount: { increment: 1 } },
    });
    if (reserved.count !== 1) {
      throw loginLocked(await this.auth.lockAccountForMfa(challenge.userId));
    }
  }

  /**
   * Record a failed login MFA attempt (already counted by reserveLoginAttempt).
   * Failures are summed across every challenge since the user's last full
   * login, so signing in again for a fresh challenge does not reset the cap.
   */
  private async failLoginAttempt(challenge: ChallengeRecord) {
    const since = new Date(Math.max(Date.now() - MFA_FAILURE_WINDOW_MS, challenge.user.lastLoginAt?.getTime() ?? 0));
    const recent = await this.prisma.authChallenge.aggregate({
      where: {
        userId: challenge.userId,
        purpose: AuthChallengePurpose.LOGIN_MFA_VERIFY,
        createdAt: { gt: since },
      },
      _sum: { attemptCount: true },
    });
    const failures = Math.max(recent._sum.attemptCount ?? 0, challenge.attemptCount + 1);
    const remainingAttempts = this.attemptsRemaining(failures);
    let lockedUntil: Date | null = null;
    if (remainingAttempts === 0) {
      await this.prisma.authChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: new Date() },
      });
      lockedUntil = await this.auth.lockAccountForMfa(challenge.userId);
    }
    return { remainingAttempts, lockedUntil };
  }

  async verifyTrustedDevice(userId: string, rawToken: string | null | undefined, ctx: LoginContext = {}) {
    if (!rawToken?.trim()) {
      return false;
    }
    const device = await this.prisma.trustedMfaDevice.findFirst({
      where: {
        userId,
        tokenHash: this.hashToken(rawToken),
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    if (!device) {
      return false;
    }
    await this.prisma.trustedMfaDevice.update({
      where: { id: device.id },
      data: {
        lastUsedAt: new Date(),
        ip: ctx.ip ?? device.ip,
        userAgent: ctx.userAgent?.slice(0, 512) ?? device.userAgent,
      },
    });
    return true;
  }

  async revokeTrustedDevices(userId: string, revokedAt = new Date()) {
    await this.prisma.trustedMfaDevice.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt },
    });
  }

  async getStatus(userId: string) {
    const user = await this.findActiveUser(userId);
    const sms = hasMobileCodes(user);
    return {
      enabled: user.mfaEnabled,
      /** The main way (the one asked for first at sign-in). */
      method: user.mfaEnabled ? (user.mfaMethod === MfaMethod.SMS ? ('sms' as const) : ('totp' as const)) : null,
      /** Which of the two ways are on; a person can have both. */
      mobile: sms,
      app: hasAuthenticator(user),
      enrolledAt: user.mfaEnrolledAt?.toISOString() ?? null,
      /** The number codes go to (masked), or the verified number setup would suggest. */
      phone: user.phoneE164 && (sms || user.phoneVerifiedAt) ? maskPhone(user.phoneE164) : null,
      channels: this.codeChannels(),
      testCode: this.otp?.testCode() ?? null,
    };
  }

  async startAccountEnrollment(userId: string, ctx: LoginContext = {}, currentCode?: string) {
    const user = await this.findActiveUser(userId);
    // With mobile codes already on, the app is added next to them (a code from the mobile proves it is the person).
    const adding = hasMobileCodes(user) && !hasAuthenticator(user);
    if (user.mfaEnabled && !adding) {
      throw new BadRequestException('Authenticator app is already enabled for this account.');
    }
    if (adding) await this.verifySecondFactor(user, currentCode, 'sms');

    await this.consumePreviousChallenges(userId, AuthChallengePurpose.SIGNUP_MFA_ENROLL);
    const { rawToken, challenge } = await this.createChallenge(
      userId,
      AuthChallengePurpose.SIGNUP_MFA_ENROLL,
      ctx,
    );

    const secret = generateSecret();
    await this.prisma.authChallenge.update({
      where: { id: challenge.id },
      data: {
        totpSecretEncrypted: this.encryptSecret(secret),
        attemptCount: 0,
        codeHash: adding ? ADD_TO_MOBILE_MARK : null,
      },
    });

    const setup = await this.buildTotpSetup({
      email: user.email,
      secret,
      expiresAt: challenge.expiresAt,
      attemptCount: 0,
      logContext: 'account settings MFA',
    });

    return {
      challengeToken: rawToken,
      ...setup,
    };
  }

  async createLoginChallenge(userId: string, email: string, ctx: LoginContext = {}) {
    await this.consumePreviousChallenges(userId, AuthChallengePurpose.LOGIN_MFA_VERIFY);
    const { rawToken, challenge } = await this.createChallenge(
      userId,
      AuthChallengePurpose.LOGIN_MFA_VERIFY,
      ctx,
    );
    const user = await TenantContext.runWithSystemAccess(() =>
      this.prisma.user.findUnique({ where: { id: userId }, select: { mfaMethod: true, phoneE164: true, mfaSecretEncrypted: true } }),
    );
    const base = {
      mfaRequired: true as const,
      challengeToken: rawToken,
      email: realEmail(email),
      allowRememberDevice: true as const,
      attemptsRemaining: this.loginMaxAttempts(),
      expiresAt: challenge.expiresAt.toISOString(),
    };
    if (user?.mfaMethod !== MfaMethod.SMS || !user.phoneE164) {
      return { ...base, method: 'totp' as const, availableMethods: ['totp', 'backup_code'] as string[] };
    }
    // The code goes out straight away; a failure (wait, limit) is shown and Resend is offered.
    const delivery: LoginCodeDelivery = { phone: maskPhone(user.phoneE164), codeSent: false, channel: null, sendError: null };
    try {
      const sent = await this.sendMfaCode(userId, user.phoneE164);
      delivery.codeSent = true;
      delivery.channel = sent.channel;
    } catch (error) {
      delivery.sendError = error instanceof HttpException ? error.message : 'We couldn’t send the code. Try Resend.';
      const wait = error instanceof HttpException && (error.getResponse() as Partial<ReturnType<typeof refusal>>).details?.retryAfterSeconds;
      if (typeof wait === 'number') delivery.sendRetryAfterSeconds = wait;
      this.logger.warn(`Sign-in code for user ${userId} not sent: ${(error as Error).message}`);
    }
    const ways = this.codeChannels();
    return {
      ...base,
      method: 'sms' as const,
      // 'totp' = "Use another method": the authenticator app, when the person has added one.
      availableMethods: [...(ways.sms ? ['sms'] : []), ...(ways.whatsapp ? ['whatsapp'] : []), ...(user.mfaSecretEncrypted ? ['totp'] : []), 'backup_code'] as string[],
      ...delivery,
      testCode: this.otp?.testCode() ?? null,
    };
  }

  /** "Resend" / "Send on WhatsApp instead" on the sign-in code step. */
  async sendLoginCode(challengeToken: string, channel: OtpChannel = 'sms') {
    const challenge = await this.findValidChallenge(challengeToken, AuthChallengePurpose.LOGIN_MFA_VERIFY);
    const { mfaMethod, phoneE164 } = challenge.user;
    if (mfaMethod !== MfaMethod.SMS || !phoneE164) {
      throw new BadRequestException('This account uses an authenticator app. Enter the code from the app.');
    }
    const sent = await this.sendMfaCode(challenge.userId, phoneE164, channel);
    return { phone: maskPhone(phoneE164), channel: sent.channel, expiresAt: sent.expiresAt.toISOString() };
  }

  /**
   * Step 1 of two-step by mobile code (setup or Settings): checks the number, sends a code and
   * returns a setup token bound to that number. Adding mobile codes next to the app, or moving
   * to a new number, needs a code from a current method first.
   */
  async startPhoneEnrollment(userId: string, dto: MfaPhoneStartDto, ctx: LoginContext = {}) {
    const user = await this.findActiveUser(userId);
    const phone = this.normalisePhone(dto.phone ?? user.phoneE164);
    if (user.mfaEnabled) {
      if (hasMobileCodes(user) && user.phoneE164 === phone) {
        throw new BadRequestException('Codes already go to this number.');
      }
      await this.verifySecondFactor(user, dto.currentCode, dto.currentMethod);
    }
    await this.claimPhone(userId, phone);
    await this.consumePreviousChallenges(userId, AuthChallengePurpose.SIGNUP_MFA_ENROLL);
    const { rawToken, challenge } = await this.createChallenge(userId, AuthChallengePurpose.SIGNUP_MFA_ENROLL, ctx);
    await this.prisma.authChallenge.update({ where: { id: challenge.id }, data: { codeHash: this.phoneHash(phone) } });
    const sent = await this.sendMfaCode(userId, phone, dto.channel);
    return {
      token: rawToken,
      phone: maskPhone(phone),
      channel: sent.channel,
      channels: this.codeChannels(),
      expiresAt: sent.expiresAt.toISOString(),
      testCode: this.otp?.testCode() ?? null,
    };
  }

  private async findPhoneEnrollment(userId: string, token: string, rawPhone: string | undefined) {
    const challenge = await this.findValidChallenge(token, AuthChallengePurpose.SIGNUP_MFA_ENROLL);
    const phone = this.normalisePhone(rawPhone || challenge.user.phoneE164);
    if (challenge.userId !== userId || challenge.codeHash !== this.phoneHash(phone)) {
      throw new BadRequestException('This setup has expired. Start again.');
    }
    return { challenge, phone };
  }

  async resendPhoneEnrollment(userId: string, dto: MfaPhoneResendDto) {
    const { phone } = await this.findPhoneEnrollment(userId, dto.token, dto.phone);
    const sent = await this.sendMfaCode(userId, phone, dto.channel);
    return { phone: maskPhone(phone), channel: sent.channel, expiresAt: sent.expiresAt.toISOString() };
  }

  /**
   * Step 2: the code from the number turns two-step by mobile code on (or moves it to the new
   * number) and makes it the main way. The number becomes the account's verified number. An
   * authenticator app already on the account stays. Backup codes are made the first time
   * two-step is turned on; later changes keep the ones the person already has.
   */
  async verifyPhoneEnrollment(userId: string, dto: MfaPhoneVerifyDto, ctx: LoginContext = {}) {
    const { challenge, phone } = await this.findPhoneEnrollment(userId, dto.token, dto.phone);
    await this.checkMfaCode(userId, phone, dto.code);
    const { phoneShared } = await this.claimPhone(userId, phone);
    const firstTime = !challenge.user.mfaEnabled;
    const generated = firstTime ? await this.generateHashedBackupCodes() : null;
    const enrolledAt = new Date();
    try {
      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.authChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: enrolledAt } });
        if (claimed.count !== 1) throw new BadRequestException('This setup was already finished.');
        const stage = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { onboardingStage: true, securityReturnStage: true } });
        await tx.user.update({
          where: { id: userId },
          data: {
            mfaEnabled: true,
            mfaMethod: MfaMethod.SMS,
            mfaEnrolledAt: enrolledAt,
            // Changed in any other sign-in, it is not known any more whose it is. A change makes nothing one's own that was
            // not: an app or backup codes from before stay beside it.
            mfaOwnSince: !(await isOwnSignIn(tx, userId, ctx.sessionId)) ? null : firstTime ? enrolledAt : undefined,
            phoneE164: phone,
            phoneShared,
            phoneVerifiedAt: enrolledAt,
            ...stageAfterSecurity(stage),
          },
        });
        if (generated) {
          await tx.userBackupCode.deleteMany({ where: { userId } });
          await tx.userBackupCode.createMany({ data: generated.backupCodeHashes.map((codeHash) => ({ userId, codeHash })) });
        }
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new ConflictException('Another account has just taken this number. Try again.');
      throw error;
    }
    this.alert(userId, 'mfa_enabled', ctx);
    return {
      backupCodes: generated?.backupCodes ?? null,
      enabled: true as const,
      method: 'sms' as const,
      phone: maskPhone(phone),
      enrolledAt: enrolledAt.toISOString(),
    };
  }

  /** Settings: a code to the account's number, needed before backup codes, switching or turning off. */
  async sendSettingsCode(userId: string, channel: OtpChannel = 'sms', purpose: CodePurpose = 'MFA') {
    const user = await this.findActiveUser(userId);
    if (!hasMobileCodes(user)) {
      throw new BadRequestException('This account uses an authenticator app. Use the code from the app.');
    }
    const sent = await this.sendMfaCode(userId, user.phoneE164!, channel, purpose);
    return { phone: maskPhone(user.phoneE164!), channel: sent.channel, expiresAt: sent.expiresAt.toISOString(), testCode: this.otp?.testCode() ?? null };
  }

  async verifyAccountEnrollment(userId: string, dto: MfaEnrollVerifyDto, ctx: LoginContext = {}) {
    const challenge = await this.findValidChallenge(dto.token, AuthChallengePurpose.SIGNUP_MFA_ENROLL);
    if (challenge.userId !== userId) {
      throw new UnauthorizedException('MFA setup does not belong to this account.');
    }
    const adding = hasMobileCodes(challenge.user) && !hasAuthenticator(challenge.user) && challenge.codeHash === ADD_TO_MOBILE_MARK;
    if (challenge.user.mfaEnabled && !adding) {
      throw new BadRequestException('Authenticator app is already enabled for this account.');
    }
    const secretEncrypted = challenge.totpSecretEncrypted;
    if (!secretEncrypted) {
      throw new BadRequestException('Start MFA setup before verifying the code.');
    }

    const secret = this.decryptSecret(secretEncrypted);
    const verification = verifySync({
      secret,
      token: dto.code,
      period: 30,
      epochTolerance: 30,
    });
    if (!verification.valid) {
      const failure = await this.failChallenge(challenge);
      if (failure.remainingAttempts === 0) {
        throw new BadRequestException(
          'Too many authenticator verification attempts. Restart setup to continue.',
        );
      }
      throw new BadRequestException(
        `Invalid authenticator code. ${triesLeft(failure.remainingAttempts)}.`,
      );
    }

    // An app added next to mobile codes keeps the backup codes the person already has.
    const generated = adding ? null : await this.generateHashedBackupCodes();
    const enrolledAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      // A new password in the meantime ended this set-up, with the sign-in it began in.
      const claimed = await tx.authChallenge.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: enrolledAt } });
      if (claimed.count !== 1) throw new BadRequestException('This setup has expired. Start again.');
      // A user held at SECURITY goes back to the stage they came from (an
      // existing owner to DONE, a new owner on to SETUP) in the same update.
      const stage = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { onboardingStage: true, securityReturnStage: true },
      });
      await tx.user.update({
        where: { id: userId },
        // Added next to mobile codes, the app is the other way and mobile codes stay the main one.
        data: adding
          ? { mfaSecretEncrypted: secretEncrypted }
          : {
              mfaEnabled: true,
              mfaMethod: MfaMethod.TOTP,
              mfaEnrolledAt: enrolledAt,
              mfaOwnSince: (await isOwnSignIn(tx, userId, ctx.sessionId)) ? enrolledAt : null,
              mfaSecretEncrypted: secretEncrypted,
              ...stageAfterSecurity(stage),
            },
      });
      if (generated) {
        await tx.userBackupCode.deleteMany({ where: { userId } });
        await tx.userBackupCode.createMany({
          data: generated.backupCodeHashes.map((codeHash) => ({
            userId,
            codeHash,
          })),
        });
      }
    });
    if (adding) this.alert(userId, 'mfa_method_changed', ctx, { change: 'An authenticator app was added as another way to confirm sign-ins' });
    else this.alert(userId, 'mfa_enabled', ctx);

    return {
      backupCodes: generated?.backupCodes ?? null,
      enabled: true as const,
      /** The way set up here. */
      method: 'totp' as const,
      /** The main way, asked for first at sign-in. */
      primary: adding ? ('sms' as const) : ('totp' as const),
      enrolledAt: (adding ? challenge.user.mfaEnrolledAt ?? enrolledAt : enrolledAt).toISOString(),
    };
  }

  /** Step-up fallback (mobile A10): whether this is a current code from the account's authenticator. */
  async verifyAuthenticatorCode(userId: string, code: string): Promise<boolean> {
    const user = await this.findActiveUser(userId);
    if (!user.mfaEnabled || !user.mfaSecretEncrypted) return false;
    const isRight = this.isValidTotp(this.decryptSecret(user.mfaSecretEncrypted), code);
    if (isRight) await TenantContext.runWithSystemAccess(() => this.noteUsedAppCode(userId, code));
    return isRight;
  }

  /**
   * A fresh code for the HR pages: one sent for them, or one of the authenticator app that was not used yet, here or
   * anywhere else. So one code seen by somebody else never does both, signing in and a step that needs a fresh code.
   */
  async useFreshCode(userId: string, code: string, method: MfaCodeMethod): Promise<void> {
    const user = await this.findActiveUser(userId);
    if (method === 'sms') {
      if (!hasMobileCodes(user)) throw new BadRequestException('Codes to a mobile are not on for this account.');
      await this.requireOtp().verifyVerification(userId, user.phoneE164!, 'HR_ACCESS', code, { once: true });
      return;
    }
    this.assertAppCode(user, code);
    await TenantContext.runWithSystemAccess(() =>
      this.prisma.$transaction(async (tx) => {
        // In turn, so that two requests with the same code cannot both find it unused.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`used-app-code:${userId}`}::text))`;
        const used = await tx.authChallenge.findFirst({ where: { ...this.usedAppCode(userId, code), expiresAt: { gt: new Date() } }, select: { id: true } });
        if (used) throw new BadRequestException(refusal(400, 'CODE_ENDED', 'That code was already used. Wait for the next one.'));
        await this.noteUsedAppCode(userId, code, tx);
      }),
    );
  }

  async regenerateBackupCodes(userId: string, dto: MfaSettingsVerifyDto, ctx: LoginContext = {}) {
    const user = await this.findActiveUser(userId);
    if (!user.mfaEnabled) {
      throw new BadRequestException('Two-step verification is not on for this account.');
    }
    await this.verifySecondFactor(user, dto.code, dto.method);

    const { backupCodes, backupCodeHashes } = await this.generateHashedBackupCodes();
    await this.prisma.$transaction(async (tx) => {
      await tx.userBackupCode.deleteMany({ where: { userId } });
      await tx.userBackupCode.createMany({
        data: backupCodeHashes.map((codeHash) => ({
          userId,
          codeHash,
        })),
      });
    });
    this.alert(userId, 'backup_codes_regenerated', ctx);

    return {
      backupCodes,
      regeneratedAt: new Date().toISOString(),
    };
  }

  async disableAccountMfa(userId: string, dto: MfaSettingsVerifyDto, ctx: LoginContext = {}) {
    const user = await this.findActiveUser(userId);
    if (!user.mfaEnabled) {
      throw new BadRequestException('Two-step verification is not on for this account.');
    }
    const role = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { role: { select: { name: true } } },
    });
    const reason = await this.whyItStaysOn(userId, role.role.name, ctx.sessionId);
    if (reason) throw new ForbiddenException(reason);

    await this.verifySecondFactor(user, dto.code, dto.method);

    const disabledAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          mfaEnabled: false,
          mfaMethod: null,
          mfaEnrolledAt: null,
          mfaSecretEncrypted: null,
        },
      });
      await tx.userBackupCode.deleteMany({ where: { userId } });
      await tx.trustedMfaDevice.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: disabledAt },
      });
    });
    this.alert(userId, 'mfa_disabled', ctx);

    return {
      enabled: false as const,
      method: null,
      enrolledAt: null,
    };
  }

  /**
   * Stops using one of the two ways and keeps the other. Needs both to be on (to go to none, turn
   * two-step off instead, which a role that must keep it cannot do) and a current code from
   * either. Trusted devices are forgotten, since the way that is dropped may be the lost one.
   */
  async removeMethod(userId: string, dto: MfaRemoveMethodDto, ctx: LoginContext = {}) {
    const user = await this.findActiveUser(userId);
    if (!hasMobileCodes(user) || !hasAuthenticator(user)) {
      throw new BadRequestException('Add the other way first. To stop using two-step verification, turn it off instead.');
    }
    await this.verifySecondFactor(user, dto.code, dto.method);

    const removedAt = new Date();
    const dropApp = dto.remove === 'totp';
    await this.prisma.$transaction(async (tx) => {
      // Removing mobile codes leaves the app as the only (main) way; the number stays on the account.
      await tx.user.update({
        where: { id: userId },
        data: dropApp ? { mfaSecretEncrypted: null } : { mfaMethod: MfaMethod.TOTP },
      });
      await tx.trustedMfaDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: removedAt } });
    });
    this.alert(userId, 'mfa_method_changed', ctx, {
      change: dropApp ? 'The authenticator app was removed as a way to confirm sign-ins' : 'Codes to your mobile were removed as a way to confirm sign-ins',
    });
    // What is left: the app was dropped, so mobile codes; mobile codes were dropped, so the app.
    return { mobile: dropApp, app: !dropApp, method: dropApp ? ('sms' as const) : ('totp' as const) };
  }

  /**
   * Control Center MFA reset, for a person who lost their authenticator: removes it, the backup codes and trusted
   * devices, and sends the person to SECURITY so their next password sign-in asks them to enrol again (Google and phone
   * sign-ins follow their existing rule). No code is asked for: a platform admin acts with a reason, and the caller
   * ends every session and tells the person.
   */
  async resetBySupport(userId: string): Promise<{ wasEnabled: boolean }> {
    return TenantContext.runWithSystemAccess(async () => {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { mfaEnabled: true, mfaSecretEncrypted: true, onboardingStage: true, securityReturnStage: true },
      });
      if (!user) throw new BadRequestException('Account not found.');
      const wasEnabled = user.mfaEnabled || !!user.mfaSecretEncrypted;
      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: userId },
          data: {
            mfaEnabled: false,
            mfaMethod: null,
            mfaEnrolledAt: null,
            mfaSecretEncrypted: null,
            ...(wasEnabled && user.onboardingStage !== OnboardingStage.SECURITY
              ? { onboardingStage: OnboardingStage.SECURITY, securityReturnStage: user.onboardingStage }
              : {}),
          },
        });
        await tx.userBackupCode.deleteMany({ where: { userId } });
        await tx.trustedMfaDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      });
      return { wasEnabled };
    });
  }

  private async verifyLoginFactor(dto: MfaLoginVerifyDto, ctx: LoginContext = {}) {
    const challenge = await this.findValidChallenge(
      dto.challengeToken,
      AuthChallengePurpose.LOGIN_MFA_VERIFY,
    );

    const usingBackupCode = !!dto.backupCode?.trim();
    const usingTotp = !!dto.code?.trim();
    if (!usingBackupCode && !usingTotp) {
      throw new BadRequestException('Enter the 6-digit code or a backup code.');
    }

    // Which way the code came from: the app asked for, else the account's main way (clients
    // that send no method keep working). A way that is not on is refused without using a try.
    const useApp = dto.method ? dto.method === 'totp' : challenge.user.mfaMethod !== MfaMethod.SMS;
    if (!usingBackupCode) {
      if (useApp && !hasAuthenticator(challenge.user)) {
        throw new BadRequestException('Authenticator app is not configured for this account.');
      }
      if (!useApp && !hasMobileCodes(challenge.user)) {
        throw new BadRequestException(dto.method ? 'Codes to a mobile are not on for this account.' : 'Two-step verification is not set up for this account.');
      }
    }

    // One cap for both ways: trying the mobile code and the app does not double the guesses.
    await this.reserveLoginAttempt(challenge);

    let matchedBackupCodeId: string | null = null;

    if (usingBackupCode) {
      const candidate = this.normalizeBackupCode(dto.backupCode ?? '');
      const backupCodes = await this.prisma.userBackupCode.findMany({
        where: {
          userId: challenge.userId,
          consumedAt: null,
        },
      });

      for (const codeRow of backupCodes) {
        if (await bcrypt.compare(candidate, codeRow.codeHash)) {
          matchedBackupCodeId = codeRow.id;
          break;
        }
      }

      if (!matchedBackupCodeId) {
        const failure = await this.failLoginAttempt(challenge);
        if (failure.lockedUntil) throw loginLocked(failure.lockedUntil);
        throw new BadRequestException(
          refusal(400, 'CODE_WRONG', `Invalid backup code. ${triesLeft(failure.remainingAttempts)} before the account is locked for a while.`),
        );
      }
    } else if (!useApp) {
      let problem: { code: SignInRefusal; message: string } | null = null;
      try {
        await this.checkMfaCode(challenge.userId, challenge.user.phoneE164!, dto.code ?? '');
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        problem = { code: (error.getResponse() as { code?: SignInRefusal }).code ?? 'CODE_WRONG', message: error.message };
      }
      if (problem) {
        const failure = await this.failLoginAttempt(challenge);
        if (failure.lockedUntil) throw loginLocked(failure.lockedUntil);
        throw new BadRequestException(refusal(400, problem.code, `${problem.message} ${triesLeft(failure.remainingAttempts)} before the account is locked for a while.`));
      }
    } else {
      const secretEncrypted = challenge.user.mfaSecretEncrypted;
      if (!challenge.user.mfaEnabled || !secretEncrypted) {
        throw new BadRequestException('Authenticator app is not configured for this account.');
      }
      const secret = this.decryptSecret(secretEncrypted);
      const verification = verifySync({
        secret,
        token: dto.code ?? '',
        period: 30,
        epochTolerance: 30,
      });
      if (!verification.valid) {
        const failure = await this.failLoginAttempt(challenge);
        if (failure.lockedUntil) throw loginLocked(failure.lockedUntil);
        throw new BadRequestException(
          refusal(400, 'CODE_WRONG', `Invalid authenticator code. ${triesLeft(failure.remainingAttempts)} before the account is locked for a while.`),
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.authChallenge.updateMany({
        where: { id: challenge.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      if (claimed.count !== 1) throw new BadRequestException(refusal(400, 'TWO_STEP_ENDED', 'MFA challenge was already used. Sign in again.'));
      if (matchedBackupCodeId) {
        const backup = await tx.userBackupCode.updateMany({
          where: { id: matchedBackupCodeId, consumedAt: null },
          data: { consumedAt: new Date() },
        });
        if (backup.count !== 1) throw new BadRequestException('Backup code was already used.');
      }
      if (!usingBackupCode && useApp) await this.noteUsedAppCode(challenge.userId, dto.code!, tx);
    });
    if (matchedBackupCodeId && this.securityAlerts) {
      const userId = challenge.userId;
      void (async () => {
        const backupCodesLeft = await Promise.resolve()
          .then(() => this.prisma.userBackupCode.count({ where: { userId, consumedAt: null } }))
          .catch(() => undefined);
        this.alert(userId, 'backup_code_used', ctx, { backupCodesLeft });
      })();
    }

    const numberProven = challenge.signInMethod === 'phone';
    return { userId: challenge.userId, usingBackupCode, numberProven, secondStep: secondStepOf({ usingBackupCode, useApp, numberProven }), passwordSetAt: challenge.passwordSetAt };
  }

  async verifyOnboardingLogin(dto: MfaLoginVerifyDto, expectedUserId: string) {
    const result = await this.verifyLoginFactor(dto);
    if (result.userId !== expectedUserId) throw new UnauthorizedException('MFA challenge does not belong to this account.');
    return { verified: true };
  }

  async verifyLogin(dto: MfaLoginVerifyDto, ctx: LoginContext = {}) {
    const { userId, usingBackupCode, numberProven, secondStep, passwordSetAt } = await this.verifyLoginFactor(dto, ctx);
    const authResult = await this.auth.issueSessionForUser(userId, { ...ctx, secondStep, ...(numberProven && ctx.client === HR_APP_CLIENT ? { method: 'phone' as const } : {}), ...(passwordSetAt ? { passwordSetAt } : {}) });
    if (dto.rememberDevice && !usingBackupCode) {
      const rawToken = randomBytes(32).toString('base64url');
      await this.prisma.trustedMfaDevice.create({
        data: {
          userId,
          tokenHash: this.hashToken(rawToken),
          ip: ctx.ip ?? null,
          userAgent: ctx.userAgent?.slice(0, 512) ?? null,
          lastUsedAt: new Date(),
          expiresAt: new Date(Date.now() + this.trustedDeviceTtlMs()),
        },
      });
      return {
        ...authResult,
        trustedDeviceToken: rawToken,
      };
    }
    return authResult;
  }
}
