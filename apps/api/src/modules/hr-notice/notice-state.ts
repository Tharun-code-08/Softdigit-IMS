import { HrNoticeReply, type HrNotice, type HrNoticeAnswer, type Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, 'hrNotice' | 'hrNoticeAnswer'>;
type Who = { companyId: string; employeeId: string };

/** A version. Without these four it is the draft; the database keeps them together. */
export type PublishedNotice = HrNotice & { version: number; bankVersion: number; validFrom: Date; publishedAt: Date };
export const isPublished = (notice: HrNotice): notice is PublishedNotice => notice.version !== null;

export const ABOUT_NOTICE = [HrNoticeReply.READ, HrNoticeReply.NOT_AGREED];
export const ABOUT_BANK = [HrNoticeReply.BANK_YES, HrNoticeReply.BANK_NO];
/** A paper has the day of its signature. On the same day the answer that was entered later counts. */
const NEWEST = [{ day: 'desc' }, { answeredAt: 'desc' }, { id: 'desc' }] satisfies Prisma.HrNoticeAnswerOrderByWithRelationInput[];

/** The version in force: the latest first day that is not after `today`, and of two with the same day the higher number. */
export async function noticeInForce(db: Db, companyId: string, today: Date): Promise<PublishedNotice | null> {
  const notice = await db.hrNotice.findFirst({
    where: { companyId, version: { not: null }, validFrom: { lte: today } },
    orderBy: [{ validFrom: 'desc' }, { version: 'desc' }],
  });
  return notice && isPublished(notice) ? notice : null;
}

/** What the person said about one version. */
export const answerTo = (db: Db, { companyId, employeeId }: Who, noticeId: string): Promise<HrNoticeAnswer | null> =>
  db.hrNoticeAnswer.findFirst({ where: { companyId, employeeId, noticeId, reply: { in: ABOUT_NOTICE } }, orderBy: NEWEST });

/** What the person said about the bank account. It holds for every version with the same bank text. */
export const bankAnswer = (db: Db, { companyId, employeeId }: Who, bankVersion: number): Promise<HrNoticeAnswer | null> =>
  db.hrNoticeAnswer.findFirst({ where: { companyId, employeeId, notice: { companyId, bankVersion }, reply: { in: ABOUT_BANK } }, orderBy: NEWEST });
