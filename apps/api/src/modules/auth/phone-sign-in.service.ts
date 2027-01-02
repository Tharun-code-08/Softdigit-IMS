import { BadRequestException, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { AuthChallengePurpose } from '@prisma/client';
import { createHash, randomBytes, randomInt } from 'crypto';
import { MailService } from '../../common/mail/mail.service';
import {
  newPhoneCodeHtml, newPhoneCodeSubject, newPhoneCodeText,
  newPhoneSignInHtml, newPhoneSignInSubject, newPhoneSignInText, type NewPhoneSignInVia,
} from '../../common/mail/phone-sign-in.template';
import { HR_APP_CLIENT } from '../../common/auth/app-session';
import { hasRealEmail } from '../../common/auth/no-email';
import { refusal } from '../../common/auth/sign-in-refusals';
import { OtpService, type OtpRequester } from '../../common/otp/otp.service';
import { maskPhone } from '../../common/otp/phone';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService, type LoginContext } from './auth.service';
import { DeviceTrustService } from './device-trust.service';
import { MfaService } from './mfa.service';
import { signInPhone } from './phone-number.service';
import { StaffJoinService } from './staff-join.service';

export const EMAIL_CODE_TTL_MS = 10 * 60_000;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
const EXPIRED = 'This code has expired. Sign in with your number again.';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const codeEnded = () => new BadRequestException(refusal(400, 'CODE_ENDED', EXPIRED));
const numberClosed = () => new UnauthorizedException(refusal(401, 'NUMBER_CLOSED', 'This number can no longer be used to sign in. Sign in with Google or your email.'));
const notEmailed = () => new ServiceUnavailableException(refusal(503, 'CODE_NOT_SENT', 'We could not email your sign-in code. Sign in with Google or your email and password.'));

/** "as•••@example.com": enough to recognise the mailbox. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '•••';
  return `${local.slice(0, Math.min(2, local.length))}•••@${domain}`;
}

type SignInUser = { id: string; email: string; name: string; mfaEnabled: boolean };

/**
 * Signing in to the phone app with the account's verified mobile number (mobile roadmap A4/A5).
 *
 * Every number gets the same answer: a code goes only to a number an active account uses, and
 * any other number gets a placeholder that behaves the same way (limits, expiry, wrong-code
 * messages) without sending anything, so nobody can find out which numbers have accounts and
 * strangers cannot run up SMS costs.
 *
 * After the SMS code: an account with an authenticator is asked for it (as for Google; it also
 * stands in for the new-phone email code). Otherwise a phone the account remembers signs in
 * straight away, and any other phone first needs a code sent to the account's email. A number
 * sign-in on a phone the account did not remember is reported to the account's email. An account
 * without an email (shop staff in the HR app) has no email step.
 *
 * In the HR app a number may also open an invitation (StaffJoinService): it gets a real code, and
 * the sign-in accepts the invitation.
 */
@Injectable()
export class PhoneSignInService {
  private readonly logger = new Logger(PhoneSignInService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
    private readonly devices: DeviceTrustService,
    private readonly mail: MailService,
    private readonly staffJoin: StaffJoinService,
  ) {}

  /** What the sign-in screen offers; number sign-in only while a text-message provider is on. */
  options() {
    return { phone: this.otp.available(), testMode: this.otp.isTestMode() };
  }

  async start(rawPhone: string, requester: OtpRequester, deviceToken?: string | null, client?: string | null) {
    const phone = signInPhone(rawPhone);
    if (!this.otp.available()) throw new ServiceUnavailableException(refusal(503, 'CODE_NOT_SENT', 'Signing in with a mobile number is not available yet. Sign in with Google or your email.'));
    // A number on two accounts signs in the first; the approved second only when the first no longer has it.
    const user = await TenantContext.runWithSystemAccess(() =>
      this.prisma.user.findFirst({ where: { phoneE164: phone, isActive: true, deletedAt: null }, orderBy: { phoneShared: 'asc' }, select: { id: true } }),
    );
    const userId = user?.id ?? null;
    // A phone the account remembers is never blocked by the per-number cap (someone else asking
    // for codes to this number cannot lock its owner out).
    const trusted = userId ? await this.devices.isTrusted(userId, requester.deviceId, deviceToken) : false;
    const invited = !userId && client === HR_APP_CLIENT && (await this.staffJoin.knowsNumber(phone));
    const sent = await this.otp.startChallenge({ userId, phoneE164: phone, purpose: 'SIGN_IN', requester: { ...requester, client }, trusted, invited });
    return { ticket: sent.ticket, phoneMasked: maskPhone(phone), expiresAt: sent.expiresAt.toISOString(), testMode: this.otp.isTestMode() };
  }

  async verify(ticket: string, code: string, ctx: LoginContext, deviceToken?: string | null) {
    const challenge = await this.otp.verifyChallenge(ticket, 'SIGN_IN', code);
    const userId = challenge.userId ?? (ctx.client === HR_APP_CLIENT ? await this.staffJoin.openWithProvenNumber(challenge.phoneE164, ctx) : null);
    if (!userId) throw numberClosed();
    const user = await TenantContext.runWithSystemAccess(() => this.prisma.user.findUnique({ where: { id: userId } }));
    // The number may have been removed or the account closed since the code was sent.
    if (!user?.isActive || user.deletedAt || user.phoneE164 !== challenge.phoneE164) {
      throw numberClosed();
    }
    const trusted = await this.devices.isTrusted(user.id, ctx.deviceId, deviceToken);
    if (user.mfaEnabled) {
      if (!trusted) await this.notifyNewPhone(user, ctx);
      return this.mfa.createLoginChallenge(user.id, user.email, { ...ctx, method: 'phone' });
    }
    if (trusted || !hasRealEmail(user.email)) return this.signIn(user.id, ctx);
    return this.sendEmailCode(user, ctx);
  }

  /** HR's one-time code in place of the SMS code. It works while text messages are off or used up. */
  async verifyHrCode(rawPhone: string, code: string, ctx: LoginContext) {
    const opened = await this.staffJoin.openWithHrCode(signInPhone(rawPhone), code, ctx);
    const result = await this.auth.issueSessionForUser(opened.userId, { ...ctx, method: 'hr_code' }, opened.companyId);
    await this.staffJoin.endIfHiddenMeanwhile(opened);
    return { ...result, mfaRequired: false as const };
  }

  /** The new-phone step: the code sent to the account's email, then the session. */
  async verifyEmailCode(ticket: string, code: string, ctx: LoginContext) {
    if (!ticket || !/^\d{6}$/.test(code ?? '')) throw new BadRequestException(refusal(400, 'CODE_WRONG', 'That code is not correct.'));
    const challenge = await TenantContext.runWithSystemAccess(() =>
      this.prisma.authChallenge.findFirst({ where: { tokenHash: sha256(ticket), purpose: AuthChallengePurpose.PHONE_SIGN_IN_EMAIL } }),
    );
    if (!challenge || challenge.consumedAt || challenge.expiresAt.getTime() <= Date.now() || challenge.deviceId !== (ctx.deviceId ?? null)) {
      throw codeEnded();
    }
    // Count the try before checking, so parallel guesses cannot exceed the limit.
    const reserved = await TenantContext.runWithSystemAccess(() =>
      this.prisma.authChallenge.updateMany({ where: { id: challenge.id, consumedAt: null, attemptCount: { lt: EMAIL_CODE_MAX_ATTEMPTS } }, data: { attemptCount: { increment: 1 } } }),
    );
    if (!reserved.count) throw new BadRequestException(refusal(400, 'CODE_TRIES_USED', 'Too many attempts. Sign in with your number again.'));
    if (challenge.codeHash !== sha256(`${ticket}:${code}`)) {
      const left = EMAIL_CODE_MAX_ATTEMPTS - challenge.attemptCount - 1;
      throw new BadRequestException(
        left > 0 ? refusal(400, 'CODE_WRONG', 'That code is not correct.') : refusal(400, 'CODE_TRIES_USED', 'That code is not correct. Sign in with your number again.'),
      );
    }
    const now = new Date();
    const consumed = await TenantContext.runWithSystemAccess(() =>
      this.prisma.authChallenge.updateMany({ where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now } }),
    );
    if (!consumed.count) throw codeEnded();
    const user = await TenantContext.runWithSystemAccess(() => this.prisma.user.findUnique({ where: { id: challenge.userId } }));
    if (!user?.isActive || user.deletedAt || !user.phoneE164) {
      throw numberClosed();
    }
    await this.notifyNewPhone(user, ctx);
    return this.signIn(user.id, ctx);
  }

  private async signIn(userId: string, ctx: LoginContext) {
    const result = await this.auth.issueSessionForUser(userId, { ...ctx, method: 'phone' });
    return { ...result, mfaRequired: false as const };
  }

  private async sendEmailCode(user: SignInUser, ctx: LoginContext) {
    const testCode = this.otp.testCode();
    // Outside local test mode the code can only reach the person by email.
    if (!testCode && !this.mail.isConfigured()) throw notEmailed();
    const ticket = randomBytes(32).toString('base64url');
    const code = testCode ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + EMAIL_CODE_TTL_MS);
    await TenantContext.runWithSystemAccess(async () => {
      // Only the newest emailed code for this person works.
      await this.prisma.authChallenge.updateMany({
        where: { userId: user.id, purpose: AuthChallengePurpose.PHONE_SIGN_IN_EMAIL, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      await this.prisma.authChallenge.create({ data: {
        userId: user.id, purpose: AuthChallengePurpose.PHONE_SIGN_IN_EMAIL, tokenHash: sha256(ticket), codeHash: sha256(`${ticket}:${code}`),
        deviceId: ctx.deviceId ?? null, expiresAt, requestedIp: ctx.ip ?? null, requestedUserAgent: ctx.userAgent?.slice(0, 512) ?? null,
      } });
    });
    if (this.mail.isConfigured()) {
      const content = { userName: user.name, code, deviceName: ctx.deviceName || 'a phone', expiresMinutes: EMAIL_CODE_TTL_MS / 60_000 };
      try {
        await this.mail.sendPlatformMail({ template: 'phone_sign_in_code', sensitive: true, to: user.email, subject: newPhoneCodeSubject(), text: newPhoneCodeText(content), html: newPhoneCodeHtml(content) });
      } catch {
        if (!testCode) throw notEmailed();
      }
    }
    return { emailCodeRequired: true as const, ticket, emailMasked: maskEmail(user.email), expiresAt: expiresAt.toISOString(), testMode: Boolean(testCode) };
  }

  /** A Google sign-in on a phone the account does not remember is reported to its email too (mobile A8), and so is one that came back by itself. */
  async noticeIfNewPhone(userId: string, ctx: LoginContext, deviceToken: string | null, via: NewPhoneSignInVia) {
    if (await this.devices.isTrusted(userId, ctx.deviceId, deviceToken)) return;
    const user = await TenantContext.runWithSystemAccess(() => this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, name: true, mfaEnabled: true } }));
    if (user) await this.notifyNewPhone(user, ctx, via);
  }

  /** Best effort: a failed notice never blocks the sign-in. */
  private async notifyNewPhone(user: SignInUser, ctx: LoginContext, via: NewPhoneSignInVia = 'phone') {
    if (!this.mail.isConfigured() || !hasRealEmail(user.email)) return;
    const content = {
      userName: user.name,
      deviceName: ctx.deviceName || 'a phone',
      when: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }),
      via,
    };
    await this.mail.sendPlatformMail({ template: 'phone_sign_in_notice', sensitive: true, to: user.email, subject: newPhoneSignInSubject(content), text: newPhoneSignInText(content), html: newPhoneSignInHtml(content) })
      .catch(() => this.logger.warn('The new sign-in notice could not be sent.'));
  }
}
