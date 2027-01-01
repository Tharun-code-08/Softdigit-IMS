import { Injectable } from '@nestjs/common';
import { CrmChannel, CrmContactPointKind, CrmPermissionBasis, CrmPurpose, type CrmContactPermission, type Prisma } from '@prisma/client';
import { phoneKey } from '../../../common/matching/name-matching';
import { erasedAmong } from '../erasure/erased-points';
import { PrismaService } from '../../../prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;
export type Agreed = { channel: CrmChannel; purpose: CrmPurpose };
export type Recorded = { given: boolean; basis: CrmPermissionBasis; text: string; source: string; proof?: string | null; validUntil?: Date | null };
export type Answer = Agreed & {
  state: 'YES' | 'NO' | 'UNKNOWN' | 'ENDED';
  reason: string;
  at: Date | null;
};

const DAY = 86_400_000;
const CHANNELS = Object.values(CrmChannel);
const latest = (dates: (Date | null)[]): Date | null => dates.reduce((last, one) => (one && (!last || one > last) ? one : last), null);
/** How long an enquiry alone allows an answer (TRAI press release 119/2026). Given permission has its own end, or none. */
export const ENQUIRY_DAYS = 7;
const KIND_OF: Readonly<Record<CrmChannel, CrmContactPointKind>> = { WHATSAPP: 'PHONE', PHONE: 'PHONE', AI_PHONE: 'PHONE', SMS: 'PHONE', EMAIL: 'EMAIL' };
/** What the lead page shows. */
const SHOWN: Agreed[] = [
  { channel: 'PHONE', purpose: 'ENQUIRY' },
  { channel: 'WHATSAPP', purpose: 'ENQUIRY' },
  { channel: 'EMAIL', purpose: 'ENQUIRY' },
  { channel: 'WHATSAPP', purpose: 'PROMOTION' },
];
/** What a form's ticks can record besides: shown only once there is an answer, so no channel is read for another. */
const WHEN_SAID: Agreed[] = [
  ...(['PHONE', 'EMAIL', 'SMS'] as const).map((channel) => ({ channel, purpose: 'PROMOTION' as const })),
  ...(['WHATSAPP', 'PHONE', 'EMAIL', 'SMS'] as const).map((channel) => ({ channel, purpose: 'SERVICE' as const })),
];

/**
 * The one answer to "may we contact this person, here, for this?". A stop counts for the whole company, because the
 * messages come from the same sender. Stops from before the CRM (a customer's or a walk-in's STOP) are read as well.
 */
@Injectable()
export class ContactPermissionService {
  constructor(private readonly prisma: PrismaService) {}

  /** Adds what the person said, for each of their phone or email points the channel uses, or for one point only. */
  async record(db: Db, at: { companyId: string; shopId: string | null; personId: string; actorId: string | null }, agreed: Agreed[], what: Recorded, onlyPointId?: string): Promise<void> {
    if (agreed.length === 0) return;
    const points = await db.crmContactPoint.findMany({ where: { companyId: at.companyId, personId: at.personId, ...(onlyPointId ? { id: onlyPointId } : {}) }, select: { id: true, kind: true } });
    const rows = agreed.flatMap(({ channel, purpose }) =>
      points.filter((point) => point.kind === KIND_OF[channel]).map((point) => ({ companyId: at.companyId, shopId: at.shopId, contactPointId: point.id, channel, purpose, createdById: at.actorId, ...what })),
    );
    if (rows.length > 0) await db.crmContactPermission.createMany({ data: rows });
  }

  async mayContact(companyId: string, shopId: string | null, personId: string, wanted: Agreed[], enquiryAt: Date | null, now = new Date(), db: Db = this.prisma): Promise<Answer[]> {
    const points = await db.crmContactPoint.findMany({ where: { companyId, personId }, include: { permissions: { orderBy: { createdAt: 'desc' } } } });
    const values = points.map((point) => point.value);
    const [stopped, erased] = await Promise.all([this.stoppedBefore(db, companyId, values), erasedAmong(db, companyId, values)]);
    const erasedAt = latest([...erased.values()]);
    return wanted.map((one) => {
      const rows = points.filter((point) => point.kind === KIND_OF[one.channel]).flatMap((point) => point.permissions.filter((row) => row.channel === one.channel && row.purpose === one.purpose));
      const before = one.channel === 'WHATSAPP' || one.channel === 'EMAIL' ? stopped[one.channel] : null;
      // Somebody whose data was deleted is answered when they ask again, and never written to first.
      const askedAgain = one.purpose === 'ENQUIRY' && erasedAt !== null && enquiryAt !== null && enquiryAt > erasedAt;
      return { ...one, ...answer(countingFor(shopId, rows), one, latest([before, askedAgain ? null : erasedAt]), enquiryAt, now) };
    });
  }

  /**
   * Who of these numbers (E.164), or emails, agreed to offers of this shop on this channel. For counting a long list;
   * whoever is written to is asked about again, one by one, at that moment. Any stop on it counts, whatever it was for.
   */
  async offersTo(companyId: string, shopId: string, numbers: string[], channel: 'WHATSAPP' | 'EMAIL' = 'WHATSAPP', now = new Date()): Promise<Map<string, 'YES' | 'STOPPED' | 'NOT_ASKED'>> {
    const said = new Map<string, 'YES' | 'STOPPED' | 'NOT_ASKED'>();
    const kind = KIND_OF[channel];
    for (let from = 0; from < numbers.length; from += 1_000) {
      const some = await this.prisma.crmContactPoint.findMany({ where: { companyId, kind, value: { in: numbers.slice(from, from + 1_000) } }, select: { value: true, personId: true } });
      // A stop from another number or address of the same person counts too.
      const points = await this.prisma.crmContactPoint.findMany({
        where: { companyId, kind, personId: { in: [...new Set(some.map((one) => one.personId))] } },
        select: { id: true, value: true, personId: true, permissions: { where: { channel, purpose: 'PROMOTION' } } },
      });
      const stops = await this.stopped(this.prisma, companyId, points);
      for (const { value, personId } of some) {
        const theirs = points.filter((point) => point.personId === personId);
        if (theirs.some((point) => stops.has(`${point.id}:${channel}`))) said.set(value, 'STOPPED');
        else said.set(value, answer(countingFor(shopId, theirs.flatMap((point) => point.permissions)), { channel, purpose: 'PROMOTION' }, null, null, now).state === 'YES' ? 'YES' : 'NOT_ASKED');
      }
    }
    return said;
  }

  /** Whether the person said stop on this channel, for whatever it was: then no campaign and no series writes there (#1175). */
  async saidStop(companyId: string, personId: string, channel: 'WHATSAPP' | 'EMAIL', db: Db = this.prisma): Promise<boolean> {
    const points = await db.crmContactPoint.findMany({ where: { companyId, personId, kind: KIND_OF[channel] }, select: { id: true, value: true } });
    const stops = await this.stopped(db, companyId, points);
    return points.some((point) => stops.has(`${point.id}:${channel}`));
  }

  async forLead(lead: { companyId: string; shopId: string | null; personId: string; enquiryAt: Date }): Promise<Answer[]> {
    const all = await this.mayContact(lead.companyId, lead.shopId, lead.personId, [...SHOWN, ...WHEN_SAID], lead.enquiryAt);
    return all.filter((one, i) => i < SHOWN.length || one.state !== 'UNKNOWN');
  }

  /** Of these points, the channels on which the person said stop last: `<point id>:<channel>`. A list must not undo that. */
  async stopped(db: Db, companyId: string, points: { id: string; value: string }[]): Promise<Set<string>> {
    const said = await db.crmContactPermission.findMany({ where: { companyId, contactPointId: { in: points.map((one) => one.id) } }, orderBy: { createdAt: 'desc' }, distinct: ['contactPointId', 'channel', 'purpose'], select: { contactPointId: true, channel: true, given: true, createdAt: true } });
    const stops = new Set(said.filter((one) => !one.given).map((one) => `${one.contactPointId}:${one.channel}`));
    const byKey = new Map(points.map((one) => [one.value.includes('@') ? one.value : phoneKey(one.value), one.id]));
    const [rows, settings] = await Promise.all([
      db.customerContactChannel.findMany({ where: { companyId, consentState: 'OPTED_OUT' }, select: { channel: true, address: true } }),
      db.whatsAppDocumentSettings.findUnique({ where: { companyId }, select: { optedOutNumbers: true } }),
    ]);
    for (const { channel, address } of [...rows, ...(settings?.optedOutNumbers ?? []).map((address) => ({ channel: 'WHATSAPP', address }))]) {
      const id = byKey.get(address.includes('@') ? address.toLowerCase() : phoneKey(address));
      if (id) stops.add(`${id}:${channel}`);
    }
    // Whoever had their data deleted said stop to everything, unless they agreed to something after that.
    const erased = await erasedAmong(db, companyId, points.map((one) => one.value));
    for (const { id, value } of points) {
      const at = erased.get(value);
      if (!at) continue;
      for (const channel of CHANNELS) if (!said.some((one) => one.contactPointId === id && one.channel === channel && one.given && one.createdAt > at)) stops.add(`${id}:${channel}`);
    }
    return stops;
  }

  /** Stops said to documents or reminders, before or beside the CRM. */
  private async stoppedBefore(db: Db, companyId: string, values: string[]): Promise<Record<'WHATSAPP' | 'EMAIL', Date | null>> {
    const keys = values.map((value) => (value.includes('@') ? value : phoneKey(value)));
    if (keys.length === 0) return { WHATSAPP: null, EMAIL: null };
    const [rows, settings] = await Promise.all([
      db.customerContactChannel.findMany({ where: { companyId, consentState: 'OPTED_OUT', OR: keys.map((key) => ({ address: { endsWith: key, mode: 'insensitive' as const } })) }, select: { channel: true, consentAt: true, updatedAt: true } }),
      db.whatsAppDocumentSettings.findUnique({ where: { companyId }, select: { optedOutNumbers: true } }),
    ]);
    const last = (channel: string) => rows.filter((row) => row.channel === channel).map((row) => row.consentAt ?? row.updatedAt).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    // A walk-in's stop has no time: it counts as said just now.
    const walkIn = settings?.optedOutNumbers.some((number) => keys.includes(phoneKey(number)));
    return { WHATSAPP: walkIn ? new Date() : last('WHATSAPP'), EMAIL: last('EMAIL') };
  }
}

/** A stop counts for every shop. A yes counts for the shop it was given to: another shop is not told that there is one. */
export function countingFor<T extends { given: boolean; shopId: string | null; createdAt: Date }>(shopId: string | null, rows: T[]): T[] {
  const last = [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  return last && !last.given ? [last] : rows.filter((row) => row.given && row.shopId === shopId);
}

export function answer(rows: Pick<CrmContactPermission, 'given' | 'basis' | 'validUntil' | 'createdAt'>[], { purpose }: Agreed, stoppedAt: Date | null, enquiryAt: Date | null, now: Date): Pick<Answer, 'state' | 'reason' | 'at'> {
  const last = [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (stoppedAt && !(last?.given && last.createdAt > stoppedAt)) return { state: 'NO', reason: 'Asked for no more messages', at: stoppedAt };
  if (last && !last.given) return { state: 'NO', reason: 'Asked for no more contact', at: last.createdAt };
  if (last && last.basis !== 'ENQUIRY' && (!last.validUntil || last.validUntil > now)) return { state: 'YES', reason: last.basis === 'RUNNING_ORDER' ? 'Running order' : 'Agreed', at: last.createdAt };
  if (last && last.basis !== 'ENQUIRY') return { state: 'ENDED', reason: 'The permission has ended', at: last.validUntil };
  if (purpose !== 'ENQUIRY') return { state: 'UNKNOWN', reason: 'Not asked', at: null };
  const from = last?.createdAt && enquiryAt ? new Date(Math.max(last.createdAt.getTime(), enquiryAt.getTime())) : (last?.createdAt ?? enquiryAt);
  if (!from) return { state: 'UNKNOWN', reason: 'Not asked', at: null };
  const ends = new Date(from.getTime() + ENQUIRY_DAYS * DAY);
  return ends > now ? { state: 'YES', reason: 'Answers their enquiry', at: from } : { state: 'ENDED', reason: `The enquiry is older than ${ENQUIRY_DAYS} days and nothing else was agreed`, at: ends };
}
