import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceMailService } from '../../email-senders/workspace-mail.service';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { EmailSendService } from '../inbox/email-send.service';
import { isEmailAddress } from '../people/email-address';
import { TasksService } from '../tasks/tasks.service';
import { calendarFile } from './calendar-file';
import { clockText, momentText, zoneText } from './meeting-store';

type Tx = Prisma.TransactionClient;
const DAY = 86_400_000;
/** More in a day would be a campaign, and hurt the name of the company's sender. */
const MOST_A_DAY = 200;
/** A program that stopped in the middle: nobody knows whether the mail went, so it is not sent again by itself. */
const HUNG_MS = 10 * 60_000;
const AT_ONCE = 100;

const ROW = {
  contact: { select: { id: true, name: true, email: true, personId: true } },
  meeting: { include: { host: { select: { name: true } }, lead: { select: { enquiryAt: true, deletedAt: true } }, deal: { select: { deletedAt: true, lead: { select: { enquiryAt: true } } } }, shop: { select: { shopName: true, company: { select: { companyName: true } } } } } },
} satisfies Prisma.CrmMeetingPersonInclude;
type Row = Prisma.CrmMeetingPersonGetPayload<{ include: typeof ROW }>;

export type Invitee = { email: string | null; personId: string };

/**
 * Invitations to the people of a customer, with a calendar file (#1176). A change or a cancellation goes to whoever has one.
 * They wait in the database first and are taken one by one, so each goes once, also when the program stops in between.
 */
@Injectable()
export class MeetingInvites {
  private readonly logger = new Logger(MeetingInvites.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: ContactPermissionService,
    private readonly mail: EmailSendService,
    private readonly addresses: WorkspaceMailService,
    private readonly tasks: TasksService,
  ) {}

  /** Why this person gets no invitation, or null. Whoever has one is told of a change unless they said stop since. */
  async refusal(companyId: string, shopId: string, { email, personId }: Invitee, enquiryAt: Date | null, hasOne = false, db: Tx | PrismaService = this.prisma): Promise<string | null> {
    if (!email || !isEmailAddress(email.trim().toLowerCase())) return 'No email address';
    const said = await this.permissions.mayContact(companyId, shopId, personId, [{ channel: 'EMAIL', purpose: 'SERVICE' }, { channel: 'EMAIL', purpose: 'ENQUIRY' }], enquiryAt, new Date(), db);
    if (said.some((one) => one.state === 'NO')) return 'Asked for no more messages';
    return hasOne || said.some((one) => one.state === 'YES') ? null : 'Did not agree to messages about service, and their enquiry is older than 7 days';
  }

  /** Everybody of the customer who was told of the meeting hears of the change. */
  async changed(tx: Tx, meetingId: string): Promise<void> {
    await tx.crmMeetingPerson.updateMany({ where: { meetingId, contactId: { not: null }, removedAt: null, OR: [{ invitedAt: { not: null } }, { invite: 'SENDING' }] }, data: { invite: 'WAITING', inviteNote: null } });
  }

  /** The meeting is off: whoever was told hears it, and what has not gone yet does not go. */
  async cancelled(tx: Tx, meetingId: string): Promise<void> {
    await tx.crmMeetingPerson.updateMany({ where: { meetingId, invite: 'WAITING', invitedAt: null }, data: { invite: 'NONE' } });
    await this.changed(tx, meetingId);
  }

  /** Takes people out again. Whoever has an invitation stays until the cancellation has gone. */
  async takeOut(tx: Tx, where: Prisma.CrmMeetingPersonWhereInput): Promise<void> {
    await tx.crmMeetingPerson.deleteMany({ where: { ...where, invitedAt: null, invite: { not: 'SENDING' } } });
    await tx.crmMeetingPerson.updateMany({ where, data: { removedAt: new Date(), invite: 'WAITING', inviteNote: null } });
  }

  /** Every minute: what was not sent at once, for every company. */
  async sweep(now = new Date()): Promise<void> {
    const companies = await TenantContext.runWithSystemAccess(async () => await this.prisma.crmMeetingPerson.findMany({ where: { OR: [{ invite: 'WAITING' }, { invite: 'SENDING', updatedAt: { lt: new Date(now.getTime() - HUNG_MS) } }] }, distinct: ['companyId'], select: { companyId: true } }));
    for (const { companyId } of companies) {
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
        await this.prisma.crmMeetingPerson.updateMany({ where: { companyId, invite: 'SENDING', updatedAt: { lt: new Date(now.getTime() - HUNG_MS) } }, data: { invite: 'FAILED', inviteNote: 'The mail may or may not have gone' } });
        await this.deliver(companyId, {});
      }).catch((error: unknown) => this.logger.error(`Invitations of company ${companyId} were not sent: ${error instanceof Error ? error.message : String(error)}`));
    }
  }

  /** Sends what waits for one meeting, or for all. Never throws for one of them. */
  async deliver(companyId: string, { meetingId }: { meetingId?: string }): Promise<void> {
    const waiting = await this.prisma.crmMeetingPerson.findMany({ where: { companyId, invite: 'WAITING', ...(meetingId ? { meetingId } : {}) }, orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }], take: AT_ONCE, select: { id: true } });
    for (const { id } of waiting) {
      const mine = await this.prisma.crmMeetingPerson.updateMany({ where: { id, invite: 'WAITING' }, data: { invite: 'SENDING' } });
      if (mine.count === 0) continue;
      const row = await this.prisma.crmMeetingPerson.findFirst({ where: { id }, include: ROW });
      if (!row?.contact) continue;
      const settled = await this.send(row).catch((error: unknown) => ({ invite: 'FAILED', inviteNote: (error instanceof Error ? error.message : String(error)).slice(0, 300), invitedAt: row.invitedAt }));
      // Moved again while the mail was on its way: then it waits once more, and the newer one goes too.
      if (row.removedAt && settled.invite !== 'FAILED') await this.prisma.crmMeetingPerson.deleteMany({ where: { id, invite: 'SENDING' } });
      else await this.prisma.crmMeetingPerson.updateMany({ where: { id, invite: 'SENDING' }, data: settled });
    }
  }

  private async send(row: Row): Promise<{ invite: string; inviteNote: string | null; invitedAt?: Date }> {
    const { meeting, contact, companyId } = row;
    const off = meeting.state === 'CANCELLED' || row.removedAt !== null;
    const binned = Boolean(meeting.lead?.deletedAt ?? meeting.deal?.deletedAt);
    // What is over, or went into the Bin, is nobody's news any more.
    if (meeting.endsAt <= new Date() || binned || (!off && meeting.state !== 'PLANNED') || (off && !row.invitedAt)) return { invite: row.invitedAt ? 'SENT' : 'NONE', inviteNote: null };
    const enquiryAt = meeting.lead?.enquiryAt ?? meeting.deal?.lead?.enquiryAt ?? (await this.lastEnquiry(contact!.id));
    const no = await this.refusal(companyId, meeting.shopId, contact!, enquiryAt, row.invitedAt !== null);
    if (no) return { invite: 'NOT_ALLOWED', inviteNote: no };
    if (!off && (await this.prisma.crmMeetingPerson.count({ where: { companyId, invitedAt: { gte: new Date(Date.now() - DAY) } } })) >= MOST_A_DAY) return { invite: 'FAILED', inviteNote: `Your company can send ${MOST_A_DAY} invitations a day` };

    const [timeZone, organiser] = [await this.tasks.zone(companyId), await this.addresses.receivingAddress(companyId)];
    const { companyName } = meeting.shop.company!;
    const shop = companyName === meeting.shop.shopName ? companyName : `${companyName}, ${meeting.shop.shopName}`;
    const to = contact!.email!.trim().toLowerCase();
    const news = off ? 'Cancelled' : row.invitedAt ? 'Changed' : 'Meeting';
    const text = [
      'Hello,',
      off ? `This meeting with ${shop} does not take place:` : row.invitedAt ? `Your meeting with ${shop} has changed:` : `${meeting.host?.name ? `${meeting.host.name} from ${shop}` : shop} invites you to a meeting:`,
      [meeting.title, `${momentText(meeting.startsAt, timeZone)} to ${clockText(meeting.endsAt, timeZone)} (${zoneText(timeZone, meeting.startsAt)})`, ...(off ? [] : [meeting.place && `Where: ${meeting.place}`, meeting.link && `Link: ${meeting.link}`])].filter(Boolean).join('\n'),
      off ? 'The attached file takes it out of your calendar.' : 'The attached file puts it into your calendar. To change or cancel it, please answer this email.',
    ].join('\n\n');
    // Without an address that receives answers, a calendar could not answer either: then the file is only to be kept.
    const file = calendarFile(organiser ? (off ? 'CANCEL' : 'REQUEST') : 'PUBLISH', [{
      id: meeting.id, sequence: meeting.sequence, title: meeting.title, startsAt: meeting.startsAt, endsAt: meeting.endsAt, changedAt: new Date(), place: meeting.place, link: meeting.link, cancelled: off,
      ...(organiser ? { organiser: { name: companyName, email: organiser }, guest: to } : {}),
    }]);
    // Written down before it goes: whoever cancels while it is on its way has to know that there is somebody to tell. When
    // the meeting was changed in the meantime, this one does not go, and the next round has the new words.
    if (!off) {
      const still = await this.prisma.crmMeetingPerson.updateMany({ where: { id: row.id, invite: 'SENDING', removedAt: null, meeting: { sequence: meeting.sequence, state: 'PLANNED' } }, data: { invitedAt: row.invitedAt ?? new Date() } });
      if (still.count === 0) return { invite: 'WAITING', inviteNote: null };
    }
    await this.mail.start({
      companyId, to, toName: contact!.name, subject: `${news}: ${meeting.title}`, text,
      attachment: { filename: 'meeting.ics', content: Buffer.from(file, 'utf8'), contentType: `text/calendar; charset=utf-8; method=${organiser ? (off ? 'CANCEL' : 'REQUEST') : 'PUBLISH'}` },
    });
    return { invite: 'SENT', inviteNote: null, invitedAt: new Date() };
  }

  /** When this person last asked the shop for something. */
  async lastEnquiry(contactId: string): Promise<Date | null> {
    return (await this.prisma.crmLead.findFirst({ where: { contactId, deletedAt: null }, orderBy: { enquiryAt: 'desc' }, select: { enquiryAt: true } }))?.enquiryAt ?? null;
  }
}
