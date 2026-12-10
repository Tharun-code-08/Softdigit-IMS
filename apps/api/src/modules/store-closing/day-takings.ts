import { ModeOfPaymentType, PaymentEntryStatus, PaymentEntryType, Prisma } from '@prisma/client';
import { methodKey, tally, type Takings } from '../../common/finance/takings';

/** What the takings need of the database: a transaction client, or the service, has all of it. */
type Db = Pick<Prisma.TransactionClient, 'modeOfPayment' | 'paymentReceipt' | 'paymentEntry'>;

// A payment's method key and the totalling are plain helpers, kept in common/ so the till (Inventory) uses them
// too; they are re-exported here for the accounting code that already imports them from this file.
export { methodKey, tally, type Takings };

/** The methods that are cash: CASH, and the company's cash-type modes of payment (the method names once the books are active). */
export async function cashMethods(db: Pick<Db, 'modeOfPayment'>, companyId: string): Promise<Set<string>> {
  const modes = await db.modeOfPayment.findMany({ where: { companyId, type: ModeOfPaymentType.CASH }, select: { name: true } });
  return new Set(['CASH', ...modes.map((mode) => methodKey(mode.name))]);
}

/**
 * Money taken at a shop on the days from `from` up to (not including) `to`: payment receipts, and payment
 * entries received at the shop (whose allocation receipts are not counted again).
 */
export async function shopTakings(db: Db, companyId: string, shopId: string, from: Date, to: Date): Promise<Takings> {
  const receipts = await db.paymentReceipt.findMany({ where: { shopId, receiptDate: { gte: from, lt: to }, paymentEntryId: null }, select: { method: true, amount: true } });
  const entries = await db.paymentEntry.findMany({
    where: { shopId, paymentType: PaymentEntryType.RECEIVE, status: PaymentEntryStatus.SUBMITTED, postingDate: { gte: from, lt: to } },
    select: { method: true, amount: true },
  });
  return tally([...receipts, ...entries], await cashMethods(db, companyId));
}
