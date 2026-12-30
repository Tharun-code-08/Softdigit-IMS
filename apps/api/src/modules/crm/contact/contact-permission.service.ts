import { Injectable } from '@nestjs/common';
import { CrmChannel, CrmContactPointKind, CrmPermissionBasis, CrmPurpose, type CrmContactPermission, type Prisma } from '@prisma/client';
import { phoneKey } from '../../../common/matching/name-matching';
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

/**
 * The one answer to "may we contact this person, here, for this?". A stop counts for the whole company, because the
 * messages come from the same sender. Stops from before the CRM (a customer's or a walk-in's STOP) are read as well.
 */
@Injectable()
export class ContactPermissionService {
  constructor(private readonly prisma: PrismaService) {}

  /** Adds what the person said, for each of their phone or email points the channel uses. */
  async record(db: Db, at: { companyId: string; shopId: string | null; personId: string; actorId: string | null }, agreed: Agreed[], what: Recorded): Promise<void> {
    if (agreed.length === 0) return;
    const points = await db.crmContactPoint.findMany({ where: { companyId: at.companyId, personId: at.personId }, select: { id: true, kind: true } });
    const rows = agreed.flatMap(({ channel, purpose }) =>
      points.filter((point) => point.kind === KIND_OF[channel]).map((point) => ({ companyId: at.companyId, shopId: at.shopId, contactPointId: point.id, channel, purpose, createdById: at.actorId, ...what })),
    );
    if (rows.length > 0) await db.crmContactPermission.createMany({ data: rows });
  }

  async mayContact(companyId: string, personId: string, wanted: Agreed[], enquiryAt: Date | null, now = new Date()): Promise<Answer[]> {
    const points = await this.prisma.crmContactPoint.findMany({ where: { companyId, personId }, include: { permissions: { orderBy: { createdAt: 'desc' } } } });
    const stopped = await this.stoppedBefore(companyId, points.map((point) => point.value));
    return wanted.map((one) => {
      const rows = points.filter((point) => point.kind === KIND_OF[one.channel]).flatMap((point) => point.permissions.filter((row) => row.channel === one.channel && row.purpose === one.purpose));
      return { ...one, ...answer(rows, one, one.channel === 'WHATSAPP' || one.channel === 'EMAIL' ? stopped[one.channel] : null, enquiryAt, now) };
    });
  }

  forLead(lead: { companyId: string; personId: string; enquiryAt: Date }): Promise<Answer[]> {
    return this.mayContact(lead.companyId, lead.personId, SHOWN, lead.enquiryAt);
  }

  /** Stops said to documents or reminders, before or beside the CRM. */
  private async stoppedBefore(companyId: string, values: string[]): Promise<Record<'WHATSAPP' | 'EMAIL', Date | null>> {
    const keys = values.map((value) => (value.includes('@') ? value : phoneKey(value)));
    if (keys.length === 0) return { WHATSAPP: null, EMAIL: null };
    const [rows, settings] = await Promise.all([
      this.prisma.customerContactChannel.findMany({ where: { companyId, consentState: 'OPTED_OUT', OR: keys.map((key) => ({ address: { endsWith: key, mode: 'insensitive' as const } })) }, select: { channel: true, consentAt: true, updatedAt: true } }),
      this.prisma.whatsAppDocumentSettings.findUnique({ where: { companyId }, select: { optedOutNumbers: true } }),
    ]);
    const latest = (channel: string) => rows.filter((row) => row.channel === channel).map((row) => row.consentAt ?? row.updatedAt).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    // A walk-in's stop has no time: it counts as said just now.
    const walkIn = settings?.optedOutNumbers.some((number) => keys.includes(phoneKey(number)));
    return { WHATSAPP: walkIn ? new Date() : latest('WHATSAPP'), EMAIL: latest('EMAIL') };
  }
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
