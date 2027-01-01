import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { CrmMeeting, Prisma } from '@prisma/client';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, startOfDayIn } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { visibleContacts, visibleDeals, visibleLeads, visibleMeetings, type CrmScope } from '../access/crm-access';
import { applyFact, lockLead, qualifyIfReady } from '../leads/lead-store';
import { LeadsService } from '../leads/leads.service';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { TasksService } from '../tasks/tasks.service';
import { MeetingInvites } from './meeting-invites.service';
import { lockTimeOf, momentText, takenTimes, writeHistory } from './meeting-store';
import type { AddMeetingDto, ChangeMeetingDto, FinishMeetingDto, MeetingAboutDto, MeetingListDto } from './meetings.dto';

type Tx = Prisma.TransactionClient;
type News = 'INVITED' | 'MOVED' | 'CANCELLED' | 'BOOKED';

const PERSON = { select: { id: true, name: true, email: true } } as const;
const ROW = {
  host: PERSON,
  shop: { select: { id: true, shopName: true } },
  lead: { select: { contact: { select: { name: true } } } },
  deal: { select: { title: true } },
  contact: { select: { name: true } },
  people: { where: { removedAt: null }, orderBy: { createdAt: 'asc' }, include: { user: PERSON, contact: { select: { id: true, name: true, phone: true } } } },
} satisfies Prisma.CrmMeetingInclude;
type Row = Prisma.CrmMeetingGetPayload<{ include: typeof ROW }>;

const DAY = 86_400_000;
const MOST = 300;
const MOST_CHOICES = 30;
const who = (one: { id: string; name: string | null; email: string } | null) => one && { id: one.id, name: one.name ?? one.email };
const notFound = () => new NotFoundException('Meeting not found');
const plus = (at: Date, minutes: number) => new Date(at.getTime() + minutes * 60_000);

/** Meetings with customers (#1176): planned, held, and told to the calendars of those who come. */
@Injectable()
export class MeetingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly tasks: TasksService,
    private readonly invites: MeetingInvites,
    private readonly outbox: OutboxService,
  ) {}

  /** The meetings of one record, or of some days. */
  async list(user: RequestUser, { leadId, dealId, contactId, from, to }: MeetingListDto) {
    const { scope } = await this.leads.open(user);
    const about: Prisma.CrmMeetingWhereInput = leadId ? { leadId } : dealId ? { dealId } : contactId ? { OR: [{ contactId }, { lead: { contactId } }, { people: { some: { contactId, removedAt: null } } }] } : {};
    const days = leadId || dealId || contactId ? {} : { startsAt: { gte: from ? new Date(from) : new Date(Date.now() - DAY), ...(to ? { lt: new Date(to) } : {}) } };
    const rows = await this.prisma.crmMeeting.findMany({ where: { AND: [visibleMeetings(scope), about, days] }, include: ROW, orderBy: [{ startsAt: leadId || dealId || contactId ? 'desc' : 'asc' }, { id: 'asc' }], take: MOST });
    return this.json(scope, rows);
  }

  /** The person's own meetings of today, and those of the last week that nobody said anything about. Null while meetings are switched off. */
  async ofToday(user: RequestUser) {
    const { scope, setup } = await this.leads.open(user);
    if (!setup.features.meetings) return null;
    const timeZone = await this.tasks.zone(scope.companyId);
    const today = businessDate(new Date(), timeZone);
    const [start, end] = [today, new Date(today.getTime() + DAY)].map((day) => startOfDayIn(day.toISOString().slice(0, 10), timeZone)) as [Date, Date];
    const mine: Prisma.CrmMeetingWhereInput = { OR: [{ hostId: scope.userId }, { people: { some: { userId: scope.userId, removedAt: null } } }] };
    const [rows, over] = await Promise.all([
      this.prisma.crmMeeting.findMany({ where: { AND: [visibleMeetings(scope), mine, { state: { not: 'CANCELLED' }, startsAt: { gte: start, lt: end } }] }, include: ROW, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], take: 50 }),
      this.prisma.crmMeeting.findMany({ where: { AND: [visibleMeetings(scope), { hostId: scope.userId, state: 'PLANNED', startsAt: { gte: new Date(start.getTime() - 7 * DAY), lt: start } }] }, include: ROW, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], take: 50 }),
    ]);
    return { today: await this.json(scope, rows), open: await this.json(scope, over) };
  }

  /** The people of the customer who can come, and why one cannot be invited by email. */
  async choices(user: RequestUser, { leadId, dealId, contactId }: MeetingAboutDto) {
    const { scope } = await this.leads.open(user);
    const lead = leadId ? await this.prisma.crmLead.findFirst({ where: { AND: [visibleLeads(scope), { id: leadId }] }, select: { contactId: true, enquiryAt: true } }) : null;
    const deal = dealId ? await this.prisma.crmDeal.findFirst({ where: { AND: [visibleDeals(scope), { id: dealId }] }, select: { contactId: true, contacts: { select: { contactId: true } }, lead: { select: { enquiryAt: true } } } }) : null;
    const named = lead ? [lead.contactId] : deal ? [deal.contactId, ...deal.contacts.map((one) => one.contactId)] : contactId ? [contactId] : [];
    const first = await this.prisma.crmContact.findMany({ where: { AND: [visibleContacts(scope), { id: { in: named } }] }, select: { organisationId: true } });
    if (first.length === 0) throw new NotFoundException('Person not found');
    const companies = first.flatMap((one) => one.organisationId ?? []);
    const people = await this.prisma.crmContact.findMany({ where: { AND: [visibleContacts(scope), { OR: [{ id: { in: named } }, { organisationId: { in: companies } }] }] }, select: { id: true, name: true, email: true, personId: true, shopId: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: MOST_CHOICES });
    const enquiryAt = lead?.enquiryAt ?? deal?.lead?.enquiryAt ?? null;
    return Promise.all(people.sort((a, b) => Number(named.includes(b.id)) - Number(named.includes(a.id))).map(async (one) => ({
      id: one.id, name: one.name, email: one.email, main: named[0] === one.id,
      refusal: one.shopId ? await this.invites.refusal(scope.companyId, one.shopId, one, (named.includes(one.id) ? enquiryAt : null) ?? (await this.invites.lastEnquiry(one.id))) : 'No shop yet',
    })));
  }

  async add(user: RequestUser, dto: AddMeetingDto) {
    const { scope, setup } = await this.leads.open(user);
    const companyId = scope.companyId;
    const linked = Object.fromEntries((['leadId', 'dealId', 'contactId'] as const).flatMap((key) => (dto[key] ? [[key, dto[key]]] : []))) as Pick<AddMeetingDto, 'leadId' | 'dealId' | 'contactId'>;
    if (Object.keys(linked).length > 1) throw new BadRequestException('A meeting belongs to one record');
    const shopId = await this.tasks.shopFor(scope, linked, dto.shopId);
    const hostId = dto.hostId ?? scope.userId;
    const colleagues = [...new Set(dto.colleagueIds ?? [])].filter((id) => id !== hostId);
    await this.tasks.assertWorksIn(companyId, shopId, hostId, ...colleagues);
    const contacts = await this.contactsIn(scope, shopId, dto.contactIds ?? []);
    const startsAt = new Date(dto.startsAt);
    const endsAt = plus(startsAt, dto.minutes);
    const invite = this.mayInvite(user, dto.invite) && endsAt > new Date();
    const { id, clash } = await this.prisma.$transaction(async (tx) => {
      await lockTimeOf(tx, [hostId, ...colleagues]);
      const taken = await takenTimes(tx, companyId, [hostId], startsAt, endsAt);
      const meeting = await tx.crmMeeting.create({
        data: {
          companyId, shopId, title: dto.title, startsAt, endsAt, place: dto.place ?? null, link: dto.link ?? null, note: dto.note ?? null, hostId, createdById: scope.userId, ...linked,
          people: { create: [...colleagues.map((userId) => ({ companyId, userId })), ...contacts.map((contactId) => ({ companyId, contactId, invite: invite ? 'WAITING' : 'NONE' }))] },
        },
      });
      await writeHistory(tx, setup, meeting, 'PLANNED', scope.userId);
      await this.tell(tx, meeting, 'INVITED', [hostId, ...colleagues], scope.userId);
      return { id: meeting.id, clash: (taken.get(hostId) ?? []).length > 0 };
    });
    if (invite) await this.invites.deliver(companyId, { meetingId: id });
    return { ...(await this.get(scope, id)), clash };
  }

  async change(user: RequestUser, id: string, dto: ChangeMeetingDto) {
    const { scope, setup } = await this.leads.open(user);
    const companyId = scope.companyId;
    const before = await this.prisma.crmMeeting.findFirst({ where: { AND: [visibleMeetings(scope), { id }] }, select: { shopId: true, hostId: true, people: { where: { removedAt: null }, select: { userId: true, contactId: true } } } });
    if (!before) throw notFound();
    const hostId = dto.hostId ?? before.hostId;
    const had = before.people.flatMap((one) => one.userId ?? []);
    const colleagues = [...new Set(dto.colleagueIds ?? had)].filter((one) => one !== hostId);
    const fresh = [...(dto.hostId && dto.hostId !== before.hostId ? [dto.hostId] : []), ...colleagues.filter((one) => !had.includes(one))];
    if (fresh.length > 0) await this.tasks.assertWorksIn(companyId, before.shopId, ...fresh);
    const hadContacts = before.people.flatMap((one) => one.contactId ?? []);
    // Somebody this person may not open is not on their screen, so leaving them out there takes nobody out.
    const open = await this.tasks.mayOpen(scope, hadContacts.map((contactId) => ({ contactId })));
    const gone = dto.contactIds ? hadContacts.filter((one) => open.has(one) && !dto.contactIds!.includes(one)) : [];
    const added = await this.contactsIn(scope, before.shopId, (dto.contactIds ?? []).filter((one) => !hadContacts.includes(one)));
    const mayInvite = this.mayInvite(user, dto.invite);
    const clash = await this.prisma.$transaction(async (tx) => {
      await lockTimeOf(tx, [...(hostId ? [hostId] : []), ...colleagues]);
      const meeting = await this.locked(tx, scope, id);
      if (meeting.state !== 'PLANNED') throw new BadRequestException('This meeting is over. Plan a new one');
      const startsAt = dto.startsAt ? new Date(dto.startsAt) : meeting.startsAt;
      const endsAt = plus(startsAt, dto.minutes ?? (meeting.endsAt.getTime() - meeting.startsAt.getTime()) / 60_000);
      const moved = startsAt.getTime() !== meeting.startsAt.getTime() || endsAt.getTime() !== meeting.endsAt.getTime();
      const told = moved || (['title', 'place', 'link'] as const).some((key) => dto[key] !== undefined && dto[key] !== meeting[key]);
      const now = await tx.crmMeeting.update({ where: { id }, data: { title: dto.title, place: dto.place, link: dto.link, note: dto.note, hostId, startsAt, endsAt, ...(told ? { sequence: { increment: 1 } } : {}), ...(moved ? { remindedAt: null } : {}) } });
      if (dto.colleagueIds || dto.hostId) {
        await tx.crmMeetingPerson.deleteMany({ where: { meetingId: id, userId: { not: null, notIn: colleagues } } });
        await tx.crmMeetingPerson.createMany({ data: colleagues.filter((one) => !had.includes(one)).map((userId) => ({ companyId, meetingId: id, userId })), skipDuplicates: true });
      }
      if (gone.length > 0) await this.invites.takeOut(tx, { meetingId: id, removedAt: null, contactId: { in: gone } });
      for (const contactId of added) await tx.crmMeetingPerson.upsert({ where: { meetingId_contactId: { meetingId: id, contactId } }, create: { companyId, meetingId: id, contactId }, update: { removedAt: null } });
      if (told) await this.invites.changed(tx, id);
      if (mayInvite && endsAt > new Date()) await tx.crmMeetingPerson.updateMany({ where: { meetingId: id, contactId: { not: null }, removedAt: null, invite: { in: ['NONE', 'NOT_ALLOWED', 'FAILED'] } }, data: { invite: 'WAITING', inviteNote: null } });
      if (moved) await writeHistory(tx, setup, now, 'MOVED', scope.userId);
      await this.tell(tx, now, 'INVITED', fresh, scope.userId);
      if (told) await this.tell(tx, now, 'MOVED', [hostId, ...colleagues].filter((one): one is string => one !== null && !fresh.includes(one)), scope.userId);
      return moved && hostId ? ((await takenTimes(tx, companyId, [hostId], startsAt, endsAt, id)).get(hostId) ?? []).length > 0 : false;
    });
    await this.invites.deliver(companyId, { meetingId: id });
    // Whoever took themselves out of it may no longer see it.
    return this.get(scope, id).then((saved) => ({ ...saved, clash }), (error: unknown) => {
      if (error instanceof NotFoundException) return { id, givenAway: true as const };
      throw error;
    });
  }

  /** What became of it. A meeting that took place is a talk with the person, and moves the lead like an answered call. */
  async finish(user: RequestUser, id: string, { state, outcome }: FinishMeetingDto) {
    const { scope, setup } = await this.leads.open(user);
    await this.prisma.$transaction(async (tx) => {
      const meeting = await this.locked(tx, scope, id);
      if (meeting.state === 'CANCELLED') throw new BadRequestException('This meeting was cancelled. Plan a new one');
      if (state === 'CANCELLED' && meeting.state !== 'PLANNED') throw new BadRequestException('This meeting is over');
      const now = await tx.crmMeeting.update({ where: { id }, data: { state, ...(outcome === undefined ? {} : { outcome: outcome || null }), ...(state === 'CANCELLED' ? { sequence: { increment: 1 } } : {}) } });
      if (state === meeting.state || state === 'PLANNED') return;
      await writeHistory(tx, setup, now, state, scope.userId);
      if (state === 'CANCELLED') {
        await this.invites.cancelled(tx, id);
        await this.tell(tx, now, 'CANCELLED', await this.staffOf(tx, now), scope.userId);
      }
      if (state === 'HELD' && now.leadId) await this.talked(tx, setup, now.leadId, scope.userId);
    });
    if (state === 'CANCELLED') await this.invites.deliver(scope.companyId, { meetingId: id });
    return this.get(scope, id);
  }

  /** Tells colleagues. Not whoever did it. */
  async tell(tx: Tx, meeting: CrmMeeting, what: News, userIds: string[], actorId: string | null): Promise<void> {
    const others = [...new Set(userIds)].filter((id) => id !== actorId);
    if (others.length === 0 || meeting.endsAt <= new Date()) return;
    const actor = actorId ? await tx.user.findUnique({ where: { id: actorId }, select: { name: true, email: true } }) : null;
    const when = momentText(meeting.startsAt, await this.tasks.zone(meeting.companyId));
    for (const userId of others) await this.outbox.emit(tx, { eventType: 'crm.meeting-news', eventVersion: 1, aggregateType: 'crm_meeting', aggregateId: meeting.id, companyId: meeting.companyId, payload: { userId, meetingId: meeting.id, what, title: meeting.title, when, ...(actor ? { by: actor.name ?? actor.email } : {}) } });
  }

  // ── inside ────────────────────────────────────────────────────────────────

  /** What the shop writes to a customer is not for another system, nor for support. */
  private mayInvite(user: RequestUser, asked = false): boolean {
    if (asked && (user.apiKeyId || user.supportSessionId)) throw new BadRequestException('An API key or support access cannot invite customers');
    return asked;
  }

  private async staffOf(tx: Tx, meeting: CrmMeeting): Promise<string[]> {
    const people = await tx.crmMeetingPerson.findMany({ where: { meetingId: meeting.id, userId: { not: null } }, select: { userId: true } });
    return [meeting.hostId, ...people.map((one) => one.userId)].filter((one): one is string => one !== null);
  }

  private async talked(tx: Tx, setup: CrmSetup, leadId: string, actorId: string): Promise<void> {
    const lead = await lockLead(tx, leadId);
    if (!lead) return;
    await qualifyIfReady(tx, setup, await applyFact(tx, setup, lead, 'answered', actorId, 'A meeting took place'), actorId);
  }

  /** People of the customer whom this person may see, known to the shop of the meeting. */
  private async contactsIn(scope: CrmScope, shopId: string, ids: string[]): Promise<string[]> {
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return [];
    const found = await this.prisma.crmContact.findMany({ where: { AND: [visibleContacts(scope), { id: { in: wanted }, shopId }] }, select: { id: true } });
    if (found.length !== wanted.length) throw new NotFoundException('One of these people was not found in this shop');
    return wanted;
  }

  private async locked(tx: Tx, scope: CrmScope, id: string): Promise<CrmMeeting> {
    await tx.$queryRaw`SELECT 1 FROM crm_meetings WHERE id = ${id}::uuid FOR UPDATE`;
    const meeting = await tx.crmMeeting.findFirst({ where: { AND: [visibleMeetings(scope), { id }] } });
    if (!meeting) throw notFound();
    return meeting;
  }

  private async get(scope: CrmScope, id: string) {
    const row = await this.prisma.crmMeeting.findFirst({ where: { AND: [visibleMeetings(scope), { id }] }, include: ROW });
    if (!row) throw notFound();
    return (await this.json(scope, [row]))[0]!;
  }

  /**
   * The record a meeting is about is told only to whoever may open it, as with tasks. Who of the customer comes is told to
   * everybody who sees the meeting, because they meet them; the number only to who may open the person, and to whom they booked with.
   */
  private async json(scope: CrmScope, rows: Row[]) {
    const open = await this.tasks.mayOpen(scope, [...rows, ...rows.flatMap((row) => row.people.map(({ contactId }) => ({ contactId })))]);
    const about = (row: Row) => {
      const found = row.leadId ? { kind: 'lead' as const, id: row.leadId, name: row.lead!.contact.name }
        : row.dealId ? { kind: 'deal' as const, id: row.dealId, name: row.deal!.title }
          : row.contactId ? { kind: 'person' as const, id: row.contactId, name: row.contact!.name } : null;
      return found && open.has(found.id) ? found : null;
    };
    return rows.map((row) => ({
      id: row.id, title: row.title, startsAt: row.startsAt, endsAt: row.endsAt, place: row.place, link: row.link, note: row.note, state: row.state, outcome: row.outcome,
      host: who(row.host), shop: { id: row.shop.id, name: row.shop.shopName }, about: about(row), booked: row.bookingPageId !== null || row.submissionId !== null,
      colleagues: row.people.flatMap((one) => (one.user ? [who(one.user)!] : [])),
      people: row.people.flatMap((one) => (one.contact ? [{ id: open.has(one.contact.id) ? one.contact.id : null, name: one.contact.name, phone: open.has(one.contact.id) || (row.submissionId !== null && row.hostId === scope.userId) ? one.contact.phone : null, invite: one.invite, inviteNote: one.inviteNote, invitedAt: one.invitedAt }] : [])),
    }));
  }
}
