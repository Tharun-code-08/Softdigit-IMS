import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable,
  Optional, ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, OnboardingStage, Prisma, RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes, randomInt } from 'crypto';
import { MailService } from '../../common/mail/mail.service';
import { signupCodeHtml, signupCodeSubject, signupCodeText } from '../../common/mail/phone-sign-in.template';
import { CHALLENGE_LIMITS, OtpService, type OtpRequester } from '../../common/otp/otp.service';
import { maskPhone } from '../../common/otp/phone';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AccountEmailsService } from './account-emails.service';
import { AuthService, type LoginContext } from './auth.service';
import { signInPhone } from './phone-number.service';
import { maskEmail } from './phone-sign-in.service';

/** The emailed code works for 10 minutes; the whole sign-up (email, then number) for 30. */
export const SIGNUP_EMAIL_CODE_TTL_MS = 10 * 60_000;
export const SIGNUP_TTL_MS = 30 * 60_000;
export const SIGNUP_CODE_MAX_ATTEMPTS = 5;
export const SIGNUP_EMAILS_PER_HOUR = 5;

export const EMAIL_HAS_ACCOUNT = 'This email already has an account. Sign in with Google or your password, then add your number in Settings.';
export const NUMBER_HAS_ACCOUNT = 'This number already has an account. Sign in with your number instead.';
const EXPIRED = 'This sign-up has expired. Start again.';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

type SignupPayload = { name: string; marketingOptIn: boolean };

/**
 * Creating an account in the phone app (mobile roadmap A6). Email first: a code to the mailbox,
 * then a text-message code to the number, which is sent only after a real mailbox is proved (so
 * strangers cannot run up SMS costs). The account is created only after both proofs, and never
 * merged into an existing one: an email or number that already has an account is reported only
 * to whoever proved it. The new account has no usable password (like a Google account); it
 * starts at the survey step, and its number is verified and can sign in straight away.
 */
@Injectable()
export class MobileSignupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly auth: AuthService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    @Optional() private readonly accountEmails?: AccountEmailsService,
  ) {}

  private signupsEnabled() {
    // Start-up validation turns the setting into a real boolean, so it is compared as text.
    return !['false', '0'].includes(String(this.config.get('SIGNUP_ENABLED') ?? ''));
  }

  private system<T>(work: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(work);
  }

  private async assertStartLimits(email: string, requester: OtpRequester) {
    const now = Date.now();
    const since = (ms: number) => ({ gt: new Date(now - ms) });
    const counts = await this.system(() => Promise.all([
      this.prisma.signupVerification.count({ where: { email, createdAt: since(3600_000) } }),
      requester.deviceId ? this.prisma.signupVerification.count({ where: { deviceId: requester.deviceId, createdAt: since(10 * 60_000) } }) : 0,
      requester.deviceId ? this.prisma.signupVerification.count({ where: { deviceId: requester.deviceId, createdAt: since(86_400_000) } }) : 0,
      requester.ip ? this.prisma.signupVerification.count({ where: { ip: requester.ip, createdAt: since(10 * 60_000) } }) : 0,
      requester.ip ? this.prisma.signupVerification.count({ where: { ip: requester.ip, createdAt: since(86_400_000) } }) : 0,
    ]));
    const [byEmail, device10, deviceDay, ip10, ipDay] = counts;
    if (byEmail >= SIGNUP_EMAILS_PER_HOUR) {
      throw new HttpException('Too many codes have been sent to this email. Try again in an hour.', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (device10 >= CHALLENGE_LIMITS.device.perTenMinutes || deviceDay >= CHALLENGE_LIMITS.device.perDay
      || ip10 >= CHALLENGE_LIMITS.ip.perTenMinutes || ipDay >= CHALLENGE_LIMITS.ip.perDay) {
      throw new HttpException('Too many sign-ups from this phone. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /** Step 1: name, email and the terms; a code goes to the email (the same answer for every email). */
  async start(input: { name: string; email: string; marketingOptIn?: boolean }, requester: OtpRequester) {
    if (!this.signupsEnabled()) throw new ForbiddenException('New sign-ups are switched off. Try again later.');
    // The number is proved by text message next; without a provider the sign-up cannot finish.
    if (!this.otp.available()) throw new ServiceUnavailableException('Creating an account in the app is not available yet. Create one on the website.');
    const testCode = this.otp.testCode();
    if (!testCode && !this.mail.isConfigured()) throw new ServiceUnavailableException('We could not send email right now. Try again later.');
    const email = input.email.trim().toLowerCase();
    const name = input.name.trim().replace(/\s+/g, ' ');
    if (!name) throw new BadRequestException('Enter your name.');
    await this.assertStartLimits(email, requester);

    const ticket = randomBytes(32).toString('base64url');
    const code = testCode ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
    const now = Date.now();
    const payload: SignupPayload = { name, marketingOptIn: input.marketingOptIn === true };
    await this.system(() => this.prisma.signupVerification.create({ data: {
      email, payload, otpHash: sha256(`${ticket}:${code}`), sessionTokenHash: sha256(ticket),
      deviceId: requester.deviceId?.slice(0, 128) ?? null, ip: requester.ip?.slice(0, 64) ?? null,
      expiresAt: new Date(now + SIGNUP_TTL_MS),
    } }));
    if (this.mail.isConfigured()) {
      const content = { userName: name, code, expiresMinutes: SIGNUP_EMAIL_CODE_TTL_MS / 60_000 };
      try {
        await this.mail.sendPlatformMail({ template: 'signup_code', sensitive: true, to: email, subject: signupCodeSubject(), text: signupCodeText(content), html: signupCodeHtml(content) });
      } catch {
        if (!testCode) throw new ServiceUnavailableException('We could not send email right now. Try again later.');
      }
    }
    return { ticket, emailMasked: maskEmail(email), expiresAt: new Date(now + SIGNUP_EMAIL_CODE_TTL_MS).toISOString(), testMode: Boolean(testCode) };
  }

  /** A live sign-up for this ticket on this phone. */
  private async live(ticket: string, ctx: LoginContext) {
    if (!ticket || typeof ticket !== 'string') throw new BadRequestException(EXPIRED);
    const row = await this.system(() => this.prisma.signupVerification.findFirst({ where: { sessionTokenHash: sha256(ticket) } }));
    if (!row || row.consumedAt || row.expiresAt.getTime() <= Date.now() || row.deviceId !== (ctx.deviceId ?? null)) {
      throw new BadRequestException(EXPIRED);
    }
    return row;
  }

  private async emailHasAccount(email: string) {
    return Boolean(await this.system(() => this.prisma.user.findUnique({ where: { email }, select: { id: true } })));
  }

  private consume(id: string) {
    return this.system(() => this.prisma.signupVerification.updateMany({ where: { id, consumedAt: null }, data: { consumedAt: new Date() } }));
  }

  /** Step 2: the emailed code. An email that already has an account is told so here, to the mailbox owner only. */
  async verifyEmail(ticket: string, code: string, ctx: LoginContext) {
    const row = await this.live(ticket, ctx);
    if (!row.emailVerifiedAt) {
      if (Date.now() - row.createdAt.getTime() > SIGNUP_EMAIL_CODE_TTL_MS) throw new BadRequestException('This code has expired. Start again.');
      const reserved = await this.system(() => this.prisma.signupVerification.updateMany({
        where: { id: row.id, consumedAt: null, emailVerifiedAt: null, attemptCount: { lt: SIGNUP_CODE_MAX_ATTEMPTS } },
        data: { attemptCount: { increment: 1 } },
      }));
      if (!reserved.count) throw new BadRequestException('Too many attempts. Start again.');
      if (row.otpHash !== sha256(`${ticket}:${code}`)) {
        const left = SIGNUP_CODE_MAX_ATTEMPTS - row.attemptCount - 1;
        throw new BadRequestException(left > 0 ? 'That code is not correct.' : 'That code is not correct. Start again.');
      }
      await this.system(() => this.prisma.signupVerification.updateMany({ where: { id: row.id, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } }));
    }
    if (await this.emailHasAccount(row.email)) {
      await this.consume(row.id);
      throw new ConflictException({ statusCode: 409, code: 'EMAIL_HAS_ACCOUNT', message: EMAIL_HAS_ACCOUNT });
    }
    return { next: 'phone' as const, expiresAt: row.expiresAt.toISOString() };
  }

  /** Step 3: the number gets a text-message code (only after the email is proved). */
  async startPhone(ticket: string, rawPhone: string, ctx: LoginContext) {
    const row = await this.live(ticket, ctx);
    if (!row.emailVerifiedAt) throw new BadRequestException('Confirm your email first.');
    const phone = signInPhone(rawPhone);
    const sent = await this.otp.startChallenge({ userId: null, phoneE164: phone, purpose: 'SIGN_UP', requester: { deviceId: ctx.deviceId, ip: ctx.ip } });
    await this.system(() => this.prisma.signupVerification.update({ where: { id: row.id }, data: { phone } }));
    return { phoneTicket: sent.ticket, phoneMasked: maskPhone(phone), expiresAt: sent.expiresAt.toISOString(), testMode: this.otp.isTestMode() };
  }

  /**
   * Step 4: the text-message code, then the account and a session. A number that already has
   * an account is told so here, to the number's owner only.
   */
  async verifyPhone(ticket: string, phoneTicket: string, code: string, ctx: LoginContext) {
    const row = await this.live(ticket, ctx);
    if (!row.emailVerifiedAt || !row.phone) throw new BadRequestException('Confirm your email and number first.');
    const challenge = await this.otp.verifyChallenge(phoneTicket, 'SIGN_UP', code);
    if (challenge.phoneE164 !== row.phone) throw new BadRequestException('This code has expired. Request a new one.');
    const numberTaken = await this.system(() => this.prisma.user.findFirst({ where: { phoneE164: row.phone! }, select: { id: true } }));
    if (numberTaken) {
      await this.consume(row.id);
      throw new ConflictException({ statusCode: 409, code: 'NUMBER_HAS_ACCOUNT', message: NUMBER_HAS_ACCOUNT });
    }
    // Claim the sign-up so a repeated or parallel request cannot create two accounts.
    if (!(await this.consume(row.id)).count) throw new BadRequestException(EXPIRED);
    const payload = row.payload as SignupPayload;
    const role = await this.prisma.role.findFirst({ where: { name: RoleName.OWNER } });
    if (!role) throw new ServiceUnavailableException('System roles are not initialized.');
    const passwordHash = await bcrypt.hash(randomBytes(32).toString('base64url'), 12); // No usable password: sign in by number, or set one with "Forgot password".
    const now = new Date();
    let userId: string;
    try {
      userId = await this.system(() => this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({ data: {
          name: payload.name, email: row.email, passwordHash, roleId: role.id, onboardingStage: OnboardingStage.PROFILE,
          phoneE164: row.phone, phoneVerifiedAt: now,
        } });
        await tx.userConsent.create({ data: {
          userId: user.id, acceptedAt: now, marketingOptIn: payload.marketingOptIn === true,
          termsVersion: this.config.get<string>('TERMS_VERSION', '1.0'), privacyPolicyVersion: this.config.get<string>('PRIVACY_POLICY_VERSION', '1.0'),
          ipAddress: ctx.ip?.slice(0, 45) ?? null, userAgent: ctx.userAgent?.slice(0, 512) ?? null,
        } });
        // The same box as on the web sign-up: ticked means news and offers from the Control Center too.
        if (payload.marketingOptIn === true) {
          await tx.user.update({ where: { id: user.id }, data: { marketingOptIn: true, marketingOptInAt: now, marketingOptInSource: 'signup' } });
        }
        return user.id;
      }));
    } catch (error) {
      // Someone took the email or number between the checks and now.
      if (isUniqueViolation(error)) {
        const target = String((error as Prisma.PrismaClientKnownRequestError).meta?.target ?? '');
        throw new ConflictException(target.includes('phone')
          ? { statusCode: 409, code: 'NUMBER_HAS_ACCOUNT', message: NUMBER_HAS_ACCOUNT }
          : { statusCode: 409, code: 'EMAIL_HAS_ACCOUNT', message: EMAIL_HAS_ACCOUNT });
      }
      throw error;
    }
    await this.audit.log({
      companyId: null, userId, action: AuditAction.CREATE_USER, ipAddress: ctx.ip ?? null, userAgent: ctx.userAgent ?? null,
      deviceId: ctx.deviceId ?? null, metadata: { source: 'phone_app_signup', phone: maskPhone(row.phone) }, requestId: ctx.requestId,
    });
    const result = await this.auth.issueSessionForUser(userId, { ...ctx, method: 'phone' });
    void this.accountEmails?.welcome(userId, 'phone');
    return { ...result, mfaRequired: false as const };
  }
}
