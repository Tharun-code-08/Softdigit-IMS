import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { OtpService, type OtpRequester } from '../../common/otp/otp.service';
import { maskPhone, toE164 } from '../../common/otp/phone';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

export const NUMBER_TAKEN = 'This number is used by another account.';

/** India only for now: the SMS route (AWS SNS with DLT templates) is registered for India. */
export function signInPhone(raw: string): string {
  const phone = toE164(String(raw ?? ''));
  if (!phone) throw new BadRequestException('Enter a valid mobile number.');
  if (!phone.startsWith('+91')) throw new BadRequestException('Only Indian mobile numbers can be used for now.');
  return phone;
}

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/**
 * The person's own mobile number (mobile roadmap A3): added once with an SMS code, then used to
 * sign in to the phone app. One account per number. Changing or moving a number is a later
 * slice (with fresh proof), so an account that already has a number cannot replace it here.
 */
@Injectable()
export class PhoneNumberService {
  constructor(private readonly prisma: PrismaService, private readonly otp: OtpService, private readonly audit: AuditService) {}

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
    const taken = await TenantContext.runWithSystemAccess(() => this.prisma.user.findUnique({ where: { phoneE164: phone }, select: { id: true } }));
    if (taken) throw new ConflictException(NUMBER_TAKEN);
    const sent = await this.otp.startChallenge({ userId: actor.id, phoneE164: phone, purpose: 'LINK', requester });
    return { ticket: sent.ticket, phoneMasked: maskPhone(phone), expiresAt: sent.expiresAt.toISOString(), testMode: this.otp.isTestMode() };
  }

  async verify(actor: RequestUser, ticket: string, code: string, ctx: { ip?: string | null; userAgent?: string | null; deviceId?: string | null; requestId?: string }) {
    const challenge = await this.otp.verifyChallenge(ticket, 'LINK', code, actor.id);
    const now = new Date();
    let updated: { count: number };
    try {
      updated = await TenantContext.runWithSystemAccess(() =>
        this.prisma.user.updateMany({ where: { id: actor.id, phoneE164: null }, data: { phoneE164: challenge.phoneE164, phoneVerifiedAt: now } }),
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
    return { phone: maskPhone(challenge.phoneE164), phoneVerifiedAt: now.toISOString() };
  }
}
