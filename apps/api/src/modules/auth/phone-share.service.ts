import { ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PlatformNotificationCategory, PlatformNotificationSeverity, Prisma } from '@prisma/client';
import { MailService } from '../../common/mail/mail.service';
import { phoneShareHtml, phoneShareSubject, phoneShareText, type PhoneShareEmail } from '../../common/mail/phone-sign-in.template';
import { maskPhone } from '../../common/otp/phone';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformNotificationService } from '../platform-notifications/platform-notification.service';

export const NUMBER_NEEDS_APPROVAL = 'This number is on another account. SoftdigitIMS has to approve using it on both, and we have sent the request. Try again once it is approved.';
export const NUMBER_NOT_APPROVED = 'SoftdigitIMS did not approve this number for your account. Use a different number.';
export const NUMBER_ON_TWO_ACCOUNTS = 'This number is already on two accounts. Use a different number.';

export type PhoneShareStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

const PERSON = {
  id: true, name: true, email: true,
  shop: { select: { company: { select: { id: true, companyName: true } } } },
  memberships: { where: { status: 'ACTIVE' as const }, select: { company: { select: { id: true, companyName: true } } } },
} satisfies Prisma.UserSelect;
type Person = Prisma.UserGetPayload<{ select: typeof PERSON }>;

/** Every workspace a person works in: their home shop's and their memberships'. */
export function workspacesOf(person: Person): { id: string; companyName: string }[] {
  const all = [person.shop?.company, ...person.memberships.map((m) => m.company)].filter((c): c is { id: string; companyName: string } => Boolean(c));
  return [...new Map(all.map((c) => [c.id, c])).values()];
}

const who = (person: Person) => ({ id: person.id, name: person.name, email: person.email, workspaces: workspacesOf(person).map((c) => c.companyName) });

/**
 * Who may put a mobile number on their account. A number belongs to one account; a second one may use it only
 * after a platform admin approves that account for that number, and never a third.
 */
@Injectable()
export class PhoneShareService {
  private readonly logger = new Logger(PhoneShareService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notifications?: PlatformNotificationService,
    @Optional() private readonly mail?: MailService,
  ) {}

  /**
   * How `userId` may hold `phone` now: as its first account, or as the approved second (`phoneShared`). Throws when
   * they may not; a number on another account records a request for the platform admin first.
   */
  claim(userId: string, phone: string): Promise<{ phoneShared: boolean }> {
    return TenantContext.runWithSystemAccess(async () => {
      const holders = await this.prisma.user.findMany({ where: { phoneE164: phone }, select: { id: true, phoneShared: true } });
      const own = holders.find((h) => h.id === userId);
      if (own) return { phoneShared: own.phoneShared };
      if (!holders.length) return { phoneShared: false };
      if (holders.length > 1) throw new ConflictException(NUMBER_ON_TWO_ACCOUNTS);
      const request = await this.prisma.phoneShareRequest.findUnique({ where: { userId_phoneE164: { userId, phoneE164: phone } } });
      if (request?.status === 'APPROVED') {
        // Whoever is on the number already counts as its first from here on (they may have been a second whose first
        // left), so signing in by number never moves to the newcomer.
        if (holders[0].phoneShared) await this.prisma.user.update({ where: { id: holders[0].id }, data: { phoneShared: false } });
        return { phoneShared: true };
      }
      if (request?.status === 'REJECTED') throw new ConflictException(NUMBER_NOT_APPROVED);
      if (!request) await this.ask(userId, phone);
      throw new ConflictException({ statusCode: 409, code: 'NUMBER_NEEDS_APPROVAL', message: NUMBER_NEEDS_APPROVAL });
    });
  }

  /** One waiting request per person, so nobody can fill the admin's list with numbers. */
  private async ask(userId: string, phone: string) {
    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        await tx.phoneShareRequest.deleteMany({ where: { userId, status: 'PENDING' } });
        return (await tx.phoneShareRequest.create({ data: { userId, phoneE164: phone }, select: { id: true } })).id;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return; // already asked
      throw error;
    }
    this.logger.log(JSON.stringify({ event: 'PHONE_SHARE_REQUESTED', requestId: id, userId }));
    // Best effort: the request is saved and listed in the Control Center either way. At most one email per person a day.
    await this.notifications
      ?.dispatch({
        category: PlatformNotificationCategory.SUPPORT,
        severity: PlatformNotificationSeverity.INFO,
        notificationKey: 'phone_share_request',
        title: 'A mobile number needs your approval',
        message: `An account asks to use ${maskPhone(phone)}, a number another account already has. Approve or reject it under Number requests.`,
        actionUrl: '/number-requests',
        referenceType: 'PHONE_SHARE_REQUEST',
        referenceId: userId,
        dedupeHours: 24,
        emailImmediate: true,
        emailDedupe: { templateId: 'platform_phone_share_request', entityType: 'phone_share_request', entityId: id },
      })
      .catch(() => this.logger.warn('The admins could not be told about a number request.'));
  }

  /** The Control Center's list, waiting ones first. */
  list(status?: PhoneShareStatus) {
    return TenantContext.runWithSystemAccess(async () => {
      const rows = await this.prisma.phoneShareRequest.findMany({
        where: status ? { status } : {},
        orderBy: { createdAt: 'desc' },
        take: 200,
        include: { user: { select: PERSON } },
      });
      const holders = await this.prisma.user.findMany({ where: { phoneE164: { in: rows.map((r) => r.phoneE164) } }, select: { ...PERSON, phoneE164: true } });
      const items = rows.map((r) => ({
        id: r.id,
        status: r.status as PhoneShareStatus,
        phone: maskPhone(r.phoneE164),
        createdAt: r.createdAt,
        decidedAt: r.decidedAt,
        decidedBy: r.decidedBy,
        requester: who(r.user),
        holders: holders.filter((h) => h.phoneE164 === r.phoneE164 && h.id !== r.userId).map(who),
        inUse: holders.some((h) => h.phoneE164 === r.phoneE164 && h.id === r.userId),
      }));
      // A waiting request for a number no other account has needs no decision: its account can simply add it.
      const open = items.filter((i) => i.status !== 'PENDING' || i.holders.length > 0);
      return { items: open.sort((a, b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING')), pending: open.filter((i) => i.status === 'PENDING').length };
    });
  }

  /**
   * The platform admin's yes or no. It can be changed until the account has put the number on itself. The person
   * who asked is told either way; on a yes, so is the account that already has the number.
   */
  async decide(id: string, approve: boolean, adminEmail: string) {
    const status: PhoneShareStatus = approve ? 'APPROVED' : 'REJECTED';
    const { row, holders, changed } = await TenantContext.runWithSystemAccess(async () => {
      const found = await this.prisma.phoneShareRequest.findUnique({ where: { id }, include: { user: { select: { ...PERSON, phoneE164: true } } } });
      if (!found) throw new NotFoundException('Request not found.');
      if (found.user.phoneE164 === found.phoneE164) throw new ConflictException('This account already uses the number.');
      const others = await this.prisma.user.findMany({ where: { phoneE164: found.phoneE164, id: { not: found.userId } }, select: { email: true, name: true } });
      if (approve && others.length > 1) throw new ConflictException('This number is already on two accounts.');
      if (found.status === status) return { row: found, holders: others, changed: false };
      await this.prisma.phoneShareRequest.update({ where: { id }, data: { status, decidedAt: new Date(), decidedBy: adminEmail.toLowerCase() } });
      return { row: found, holders: others, changed: true };
    });
    if (changed) {
      const phoneMasked = maskPhone(row.phoneE164);
      await this.tell(row.user, { kind: approve ? 'approved' : 'rejected', phoneMasked });
      if (approve) for (const holder of holders) await this.tell(holder, { kind: 'holder', phoneMasked });
    }
    return { id, status, changed, previousStatus: row.status as PhoneShareStatus, userId: row.userId, phone: maskPhone(row.phoneE164), companyIds: workspacesOf(row.user).map((c) => c.id) };
  }

  /** Best effort: a failed notice never undoes the decision. */
  private async tell(to: { email: string; name: string }, content: Pick<PhoneShareEmail, 'kind' | 'phoneMasked'>) {
    if (!this.mail?.isConfigured()) return;
    const c: PhoneShareEmail = { ...content, userName: to.name };
    await this.mail
      .sendPlatformMail({ template: 'phone_share_request', sensitive: true, to: to.email, subject: phoneShareSubject(c), text: phoneShareText(c), html: phoneShareHtml(c) })
      .catch(() => this.logger.warn('A number approval notice could not be sent.'));
  }
}
