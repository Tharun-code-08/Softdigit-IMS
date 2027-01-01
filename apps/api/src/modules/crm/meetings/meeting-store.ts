import type { CrmMeeting, Prisma } from '@prisma/client';
import { addDealEvent } from '../deals/deal-events';
import { addEvent } from '../leads/lead-store';
import type { CrmSetup } from '../setup/crm-setup.schema';

type Tx = Prisma.TransactionClient;
export type MeetingNews = 'PLANNED' | 'BOOKED' | 'MOVED' | 'HELD' | 'NO_SHOW' | 'CANCELLED';

/**
 * Nobody else gives away the time of these people until the transaction ends. Whoever plans a meeting takes this lock, and so
 * does the booking page before it looks whether a time is still free: two customers can never get the same one.
 */
export async function lockTimeOf(tx: Tx, userIds: string[]): Promise<void> {
  // Always in the same order, or two that need the same two people would wait for each other for ever.
  for (const id of [...new Set(userIds)].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`crm-time:${id}`}))`;
}

/** When these people are taken between two moments: as the host, or as a colleague who comes along. Never what it is about. */
export async function takenTimes(db: Tx, companyId: string, userIds: string[], from: Date, to: Date, but?: string): Promise<Map<string, { from: Date; to: Date }[]>> {
  const rows = await db.crmMeeting.findMany({
    where: {
      companyId, state: { in: ['PLANNED', 'HELD'] }, startsAt: { lt: to }, endsAt: { gt: from }, ...(but ? { id: { not: but } } : {}),
      AND: [{ OR: [{ leadId: null }, { lead: { deletedAt: null } }] }, { OR: [{ dealId: null }, { deal: { deletedAt: null } }] }],
      OR: [{ hostId: { in: userIds } }, { people: { some: { userId: { in: userIds }, removedAt: null } } }],
    },
    select: { hostId: true, startsAt: true, endsAt: true, people: { where: { userId: { in: userIds }, removedAt: null }, select: { userId: true } } },
  });
  return new Map(userIds.map((id) => [id, rows.filter((row) => row.hostId === id || row.people.some((one) => one.userId === id)).map((row) => ({ from: row.startsAt, to: row.endsAt }))]));
}

/** Writes a line into the history of the lead or the deal the meeting is about. */
export async function writeHistory(tx: Tx, setup: CrmSetup, meeting: CrmMeeting, what: MeetingNews, actorId: string | null): Promise<void> {
  const data = { what, title: meeting.title, at: meeting.startsAt.toISOString(), ...(meeting.outcome && what !== 'CANCELLED' ? { outcome: meeting.outcome } : {}) };
  if (meeting.leadId) await addEvent(tx, { id: meeting.leadId, companyId: meeting.companyId }, 'MEETING', actorId, { data });
  if (!meeting.dealId) return;
  const deal = await tx.crmDeal.findFirst({ where: { id: meeting.dealId, deletedAt: null } });
  if (deal) await addDealEvent(tx, setup, deal, 'MEETING', actorId, { data });
}

/** A booked time gets its lead and its person, once the intake has made them. The mail goes with the next round of the invitations. */
export async function joinBooking(tx: Tx, setup: CrmSetup, meeting: CrmMeeting, { leadId, contactId, email }: { leadId: string; contactId: string; /** Typed, with the tick for a mail. */ email: string | null }): Promise<void> {
  // A number that is known can come with an address that is not theirs: the mail goes only to the one that was typed and is.
  const contact = email ? await tx.crmContact.findUnique({ where: { id: contactId }, select: { email: true } }) : null;
  const invite = email !== null && contact?.email?.trim().toLowerCase() === email;
  const now = await tx.crmMeeting.update({ where: { id: meeting.id }, data: { leadId } });
  await tx.crmMeetingPerson.createMany({ data: [{ companyId: meeting.companyId, meetingId: meeting.id, contactId, invite: invite && meeting.state === 'PLANNED' ? 'WAITING' : 'NONE' }], skipDuplicates: true });
  await writeHistory(tx, setup, now, 'BOOKED', null);
}

/** A moment as a person in this time zone reads it: "Tuesday, 5 January 2027, 10:30 am". */
export const momentText = (at: Date, timeZone: string): string =>
  `${new Intl.DateTimeFormat('en-IN', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(at)}, ${clockText(at, timeZone)}`;
export const clockText = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('en-IN', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(at);
/** What a customer calls the time zone. */
export const zoneText = (timeZone: string, at: Date): string =>
  timeZone === 'Asia/Kolkata' ? 'India time' : (new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'long' }).formatToParts(at).find((one) => one.type === 'timeZoneName')?.value ?? timeZone);
