import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { OtpService, type OtpRequester } from '../../common/otp/otp.service';
import { maskPhone } from '../../common/otp/phone';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService, type LoginContext } from './auth.service';
import { MfaService } from './mfa.service';
import { signInPhone } from './phone-number.service';

/**
 * Signing in to the phone app with the account's verified mobile number (mobile roadmap A4).
 * Every number gets the same answer: a code goes only to a number an active account uses, and
 * any other number gets a placeholder that behaves the same way (limits, expiry, wrong-code
 * messages) without sending anything, so nobody can find out which numbers have accounts and
 * strangers cannot run up SMS costs. Two-step follows the Google rule: an account with an
 * authenticator is asked for its code; nobody is forced to set one up by a number sign-in.
 */
@Injectable()
export class PhoneSignInService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
  ) {}

  /** What the sign-in screen offers; number sign-in only while a text-message provider is on. */
  options() {
    return { phone: this.otp.available(), testMode: this.otp.isTestMode() };
  }

  async start(rawPhone: string, requester: OtpRequester) {
    const phone = signInPhone(rawPhone);
    if (!this.otp.available()) throw new ServiceUnavailableException('Signing in with a mobile number is not available yet. Sign in with Google or your email.');
    const user = await TenantContext.runWithSystemAccess(() =>
      this.prisma.user.findUnique({ where: { phoneE164: phone }, select: { id: true, isActive: true, deletedAt: true } }),
    );
    const userId = user?.isActive && !user.deletedAt ? user.id : null;
    const sent = await this.otp.startChallenge({ userId, phoneE164: phone, purpose: 'SIGN_IN', requester });
    return { ticket: sent.ticket, phoneMasked: maskPhone(phone), expiresAt: sent.expiresAt.toISOString(), testMode: this.otp.isTestMode() };
  }

  async verify(ticket: string, code: string, ctx: LoginContext) {
    const challenge = await this.otp.verifyChallenge(ticket, 'SIGN_IN', code);
    const user = await TenantContext.runWithSystemAccess(() => this.prisma.user.findUnique({ where: { id: challenge.userId } }));
    // The number may have been removed or the account closed since the code was sent.
    if (!user?.isActive || user.deletedAt || user.phoneE164 !== challenge.phoneE164) {
      throw new UnauthorizedException('This number can no longer be used to sign in. Sign in with Google or your email.');
    }
    if (user.mfaEnabled) return this.mfa.createLoginChallenge(user.id, user.email, ctx);
    const result = await this.auth.issueSessionForUser(user.id, { ...ctx, method: 'phone' });
    return { ...result, mfaRequired: false as const };
  }
}
