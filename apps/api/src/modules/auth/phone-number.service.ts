import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { AuditAction, MfaMethod, Prisma } from '@prisma/client';
import { OtpService, type OtpRequester } from '../../common/otp/otp.service';
import { maskPhone, toE164 } from '../../common/otp/phone';
import { isOwnSignIn } from '../../common/auth/pay-logins';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { MailService } from '../../common/mail/mail.service';
import { phoneChangeHtml, phoneChangeSubject, phoneChangeText, type PhoneChangeEmail } from '../../common/mail/phone-sign-in.template';
import { PhoneShareService } from './phone-share.service';

export const NUMBER_TAKEN = 'This number is used by another account.';

/** India only for now: the SMS route (AWS SNS with DLT templates) is registered for India. */
export function signInPhone(raw: string): string {
  const phone = toE164(String(raw ?? ''));
  if (!phone) throw new BadRequestException('Enter a valid mobile number.');
  if (!phone.startsWith('+91')) throw new BadRequestException('Only Indian mobile numbers can be used for now.');
  return phone;
}

/** What says whether an account's sign-in codes go to its number. */
const FACTOR = { mfaEnabled: true, mfaMethod: true, mfaSecretEncrypted: true } as const;

export const NUMBER_HOLDS_TWO_STEP = 'Your sign-in codes go to this number. Change the number instead, or turn off two-step verification on the website first.';

/**
 * Taking the number away from an account on mobile codes: its authenticator app becomes the main
 * way. Without one the number is its only two-step, so the change is refused rather than leaving
 * the account asked for a code it cannot receive.
 */
function withoutNumber(user: { mfaEnabled: boolean; mfaMethod: MfaMethod | null; mfaSecretEncrypted: string | null }, refusal: string) {
  const data = { phoneE164: null, phoneShared: false, phoneVerifiedAt: null };
  if (!user.mfaEnabled || user.mfaMethod !== MfaMethod.SMS) return data;
  if (!user.mfaSecretEncrypted) throw new ConflictException(refusal);
  return { ...data, mfaMethod: MfaMethod.TOTP };
}

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/**
 * The person's own mobile number (mobile roadmap A3): added once with an SMS code, then used to
 * sign in to the phone app. One account per number; a second one needs the platform admin's
 * approval (PhoneShareService). Changing or removing it (A11) needs a step-up pass from the phone app.
 */
type ChangeCtx = { ip?: string | null; userAgent?: string | null; deviceId?: string | null; deviceName?: string | null; requestId?: string };

@Injectable()
export class PhoneNumberService {
  private readonly logger = new Logger(PhoneNumberService.name);

  constructor(private readonly prisma: PrismaService, private readonly otp: OtpService, private readonly audit: AuditService, private readonly mail: MailService, private readonly share: PhoneShareService) {}

  /** Best effort: a failed notice never undoes the change. */
  private async notify(to: { email: string; name: string }, content: Omit<PhoneChangeEmail, 'userName' | 'when'>) {
    if (!this.mail.isConfigured()) return;
    const c: PhoneChangeEmail = { ...content, userName: to.name, when: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) };
    await this.mail.sendPlatformMail({ template: 'phone_change_code', sensitive: true, to: to.email, subject: phoneChangeSubject(c), text: phoneChangeText(c), html: phoneChangeHtml(c) })
      .catch(() => this.logger.warn('The number change notice could not be sent.'));
  }

  private account(userId: string) {
    return TenantContext.runWithSystemAccess(() => this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, email: true, name: true, phoneE164: true, ...FACTOR } }));
  }

  /** Change the number (A11): a code to the new one. */
  async startChange(actor: RequestUser, rawPhone: string, requester: OtpRequester) {
    const phone = signInPhone(rawPhone);
    const user = await this.findUser(actor.id);
    if (!user.phoneE164) throw new ConflictException('Your account has no mobile number yet. Add one instead.');
    if (user.phoneE164 === phone) throw new ConflictException('This is already your number.');
    await this.share.claim(actor.id, phone);
    const sent = await this.otp.startChallenge({ userId: actor.id, phoneE164: phone, purpose: 'LINK', requester });
    return { ticket: sent.ticket, phoneMasked: maskPhone(phone), expiresAt: sent.expiresAt.toISOString(), testMode: this.otp.isTestMode() };
  }

  async verifyChange(actor: RequestUser, ticket: string, code: string, ctx: ChangeCtx) {
    const challenge = await this.otp.verifyChallenge(ticket, 'LINK', code, actor.id);
    const phone = challenge.phoneE164;
    const now = new Date();
    const { phoneShared } = await this.share.claim(actor.id, phone);
    let before: string;
    try {
      before = await TenantContext.runWithSystemAccess(() =>
        this.prisma.$transaction(async (tx) => {
          const me = await tx.user.findUniqueOrThrow({ where: { id: actor.id }, select: { phoneE164: true, mfaEnabled: true, mfaMethod: true } });
          if (!me.phoneE164) throw new ConflictException('Your account has no mobile number yet. Add one instead.');
          if (me.phoneE164 === phone) throw new ConflictException('This is already your number.');
          // Two-step codes go to the new number from now on, so it counts as set up anew, like a change in the settings.
          const twoStep = me.mfaEnabled && me.mfaMethod === MfaMethod.SMS ? { mfaEnrolledAt: now, ...((await isOwnSignIn(tx, actor.id, actor.sessionId)) ? {} : { mfaOwnSince: null }) } : {};
          await tx.user.update({ where: { id: actor.id }, data: { phoneE164: phone, phoneShared, phoneVerifiedAt: now, ...twoStep } });
          return me.phoneE164;
        }),
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(NUMBER_TAKEN);
      throw error;
    }
    await this.audit.log({
      companyId: actor.companyId, userId: actor.id, action: AuditAction.UPDATE_USER,
      ipAddress: ctx.ip ?? null, userAgent: ctx.userAgent ?? null, deviceId: ctx.deviceId ?? null,
      metadata: { change: 'phone_changed', from: maskPhone(before), to: maskPhone(phone), sharedWithAnotherAccount: phoneShared },
      requestId: ctx.requestId,
    });
    const me = await this.account(actor.id);
    await this.notify(me, { kind: 'changed', phoneMasked: maskPhone(phone), deviceName: ctx.deviceName || 'a phone' });
    return { phone: maskPhone(phone), phoneVerifiedAt: now.toISOString() };
  }

  /** Remove the number (A11): it can no longer sign in to this account. */
  async remove(actor: RequestUser, ctx: ChangeCtx) {
    const me = await this.account(actor.id);
    if (!me.phoneE164) throw new ConflictException('Your account has no mobile number.');
    const data = withoutNumber(me, NUMBER_HOLDS_TWO_STEP);
    await TenantContext.runWithSystemAccess(() => this.prisma.user.update({ where: { id: actor.id }, data }));
    await this.audit.log({
      companyId: actor.companyId, userId: actor.id, action: AuditAction.UPDATE_USER,
      ipAddress: ctx.ip ?? null, userAgent: ctx.userAgent ?? null, deviceId: ctx.deviceId ?? null,
      metadata: { change: 'phone_removed', phone: maskPhone(me.phoneE164), ...('mfaMethod' in data ? { mfaMainWay: data.mfaMethod } : {}) }, requestId: ctx.requestId,
    });
    await this.notify(me, { kind: 'removed', phoneMasked: maskPhone(me.phoneE164), deviceName: ctx.deviceName || 'a phone' });
    return { phone: null };
  }

  private findUser(userId: string) {
    return TenantContext.runWithSystemAccess(() =>
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, phoneE164: true, phoneVerifiedAt: true } }),
    );
  }

  async status(userId: string) {
    const user = await this.findUser(userId);
    return {
      phone: user.phoneE164 ? maskPhone(user.phoneE164) : null,
      phoneVerifiedAt: user.phoneVerifiedAt?.toISOString() ?? null,
      canAdd: !user.phoneE164 && this.otp.available(),
      testMode: this.otp.isTestMode(),
    };
  }

  async start(actor: RequestUser, rawPhone: string, requester: OtpRequester) {
    const phone = signInPhone(rawPhone);
    const user = await this.findUser(actor.id);
    if (user.phoneE164 === phone) throw new ConflictException('This is already your number.');
    if (user.phoneE164) throw new ConflictException('Your account already has a mobile number.');
    await this.share.claim(actor.id, phone);
    const sent = await this.otp.startChallenge({ userId: actor.id, phoneE164: phone, purpose: 'LINK', requester });
    return { ticket: sent.ticket, phoneMasked: maskPhone(phone), expiresAt: sent.expiresAt.toISOString(), testMode: this.otp.isTestMode() };
  }

  /** `tellOwner`: the account's email hears that it has a number now. */
  async verify(actor: RequestUser, ticket: string, code: string, ctx: ChangeCtx, options: { tellOwner?: boolean } = {}) {
    const challenge = await this.otp.verifyChallenge(ticket, 'LINK', code, actor.id);
    const now = new Date();
    const { phoneShared } = await this.share.claim(actor.id, challenge.phoneE164);
    let updated: { count: number };
    try {
      updated = await TenantContext.runWithSystemAccess(() =>
        this.prisma.user.updateMany({ where: { id: actor.id, phoneE164: null }, data: { phoneE164: challenge.phoneE164, phoneShared, phoneVerifiedAt: now } }),
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(NUMBER_TAKEN);
      throw error;
    }
    if (!updated.count) throw new ConflictException('Your account already has a mobile number.');
    await this.audit.log({
      companyId: actor.companyId,
      userId: actor.id,
      action: AuditAction.UPDATE_USER,
      ipAddress: ctx.ip ?? null,
      userAgent: ctx.userAgent ?? null,
      deviceId: ctx.deviceId ?? null,
      metadata: { change: 'phone_added', phone: maskPhone(challenge.phoneE164) },
      requestId: ctx.requestId,
    });
    if (options.tellOwner) await this.notify(await this.account(actor.id), { kind: 'added', phoneMasked: maskPhone(challenge.phoneE164), deviceName: ctx.deviceName || 'a phone' });
    return { phone: maskPhone(challenge.phoneE164), phoneVerifiedAt: now.toISOString() };
  }
}
