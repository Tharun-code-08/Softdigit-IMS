import { ModeOfPaymentType, PaymentEntryStatus, PaymentEntryType, Prisma } from '@prisma/client';
import { methodKey, tally, type Takings } from '../../common/finance/takings';
import { baseCurrencyFor } from '../../common/utils/base-currency';
import { toBase } from '../accounting/fx/exchange-rates';
import { cashExpensesByDay, drawerAccountId } from '../accounting/journals/cash-drawer';
import { documentRate, isForeignDocument } from '../accounting/posting/document-fx';
import { paidInCash } from '../accounting/posting/document-voucher.service';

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
 * Money taken at a shop on the days from `from` up to (not including) `to`: payment receipts that still stand, and
 * payment entries received at the shop (whose allocation receipts are not counted again).
 */
export async function shopTakings(db: Db, companyId: string, shopId: string, from: Date, to: Date): Promise<Takings> {
  const receipts = await db.paymentReceipt.findMany({ where: { shopId, receiptDate: { gte: from, lt: to }, reversedAt: null, paymentEntryId: null }, select: { method: true, amount: true } });
  const entries = await db.paymentEntry.findMany({
    where: { shopId, paymentType: PaymentEntryType.RECEIVE, status: PaymentEntryStatus.SUBMITTED, postingDate: { gte: from, lt: to } },
    select: { method: true, amount: true },
  });
  return tally([...receipts, ...entries], await cashMethods(db, companyId));
}

/** shopTakings for several single days (UTC midnights) of one shop, in three queries however many days there are; keyed by the day's time. */
export async function shopTakingsByDay(db: Db, companyId: string, shopId: string, days: Date[]): Promise<Map<number, Takings>> {
  if (!days.length) return new Map();
  const dayAfter = (day: Date) => { const end = new Date(day); end.setUTCDate(end.getUTCDate() + 1); return end; };
  const ranges = days.map((day) => ({ gte: day, lt: dayAfter(day) }));
  const [receipts, entries, cash] = await Promise.all([
    db.paymentReceipt.findMany({ where: { shopId, reversedAt: null, paymentEntryId: null, OR: ranges.map((receiptDate) => ({ receiptDate })) }, select: { method: true, amount: true, receiptDate: true } }),
    db.paymentEntry.findMany({
      where: { shopId, paymentType: PaymentEntryType.RECEIVE, status: PaymentEntryStatus.SUBMITTED, OR: ranges.map((postingDate) => ({ postingDate })) },
      select: { method: true, amount: true, postingDate: true },
    }),
    cashMethods(db, companyId),
  ]);
  return new Map(ranges.map(({ gte, lt }) => {
    const on = (date: Date) => date >= gte && date < lt;
    return [gte.getTime(), tally([...receipts.filter((r) => on(r.receiptDate)), ...entries.filter((e) => on(e.postingDate))], cash)];
  }));
}

/**
 * Cash handed back for customer returns on each of the days given (UTC midnights), by the day's time: money that left
 * the drawer. Money handed back another way is not in it.
 */
export async function cashRefundsByDay(
  db: Pick<Prisma.TransactionClient, 'modeOfPayment' | 'customerRefund'>,
  companyId: string,
  shopId: string,
  days: Date[],
): Promise<Map<number, Prisma.Decimal>> {
  const out = new Map<number, Prisma.Decimal>();
  if (!days.length) return out;
  const refunds = await db.customerRefund.findMany({ where: { shopId, refundDate: { in: days } }, select: { amount: true, method: true, refundDate: true } });
  if (!refunds.length) return out;
  const cash = await cashMethods(db, companyId);
  for (const refund of refunds) {
    if (!cash.has(methodKey(refund.method))) continue;
    const day = refund.refundDate.getTime();
    out.set(day, (out.get(day) ?? new Prisma.Decimal(0)).add(refund.amount));
  }
  return out;
}

/**
 * Suppliers paid from the drawer on each of the days given (UTC midnights), by the day's time. A payment went through the
 * account of its mode of payment, or through the drawer when it says "Cash" and the company has no such mode: as payments
 * are posted. A payment entry names its account; the TDS kept back on it stayed in the drawer. What was reversed or still
 * waits for approval does not count.
 */
async function suppliersPaidByDay(db: Prisma.TransactionClient, companyId: string, shopId: string, days: Date[], drawer: string | null): Promise<Map<number, Prisma.Decimal>> {
  const out = new Map<number, Prisma.Decimal>();
  const add = (day: Date, amount: Prisma.Decimal) => out.set(day.getTime(), (out.get(day.getTime()) ?? new Prisma.Decimal(0)).add(amount));
  const payments = await db.supplierPayment.findMany({
    where: { shopId, paymentDate: { in: days }, reversedAt: null, paymentEntryId: null },
    select: { amount: true, currency: true, fxRateUsed: true, method: true, paymentDate: true },
  });
  if (payments.length) {
    const base = await baseCurrencyFor(db, companyId);
    const modes = await db.modeOfPayment.findMany({
      where: { companyId, isActive: true, account: { isActive: true, isFrozen: false, isGroup: false } },
      select: { name: true, accountId: true },
    });
    const accountOf = new Map(modes.map((mode) => [methodKey(mode.name), mode.accountId]));
    for (const payment of payments) {
      const account = payment.method?.trim() ? accountOf.get(methodKey(payment.method)) : undefined;
      if (account ? account !== drawer : !paidInCash(payment.method)) continue;
      add(payment.paymentDate, isForeignDocument(payment, base) ? toBase(payment.amount, documentRate(payment)) : payment.amount);
    }
  }
  if (drawer) {
    const entries = await db.paymentEntry.findMany({
      where: { companyId, shopId, accountId: drawer, paymentType: PaymentEntryType.PAY, status: PaymentEntryStatus.SUBMITTED, postingDate: { in: days } },
      select: { amount: true, tdsAmount: true, postingDate: true },
    });
    for (const entry of entries) add(entry.postingDate, entry.amount.sub(entry.tdsAmount));
  }
  return out;
}

/** Everything paid from the drawer on each of the days given (UTC midnights), by the day's time: cash expenses and suppliers. */
export async function cashPaidOutByDay(db: Prisma.TransactionClient, companyId: string, shopId: string, days: Date[]): Promise<Map<number, Prisma.Decimal>> {
  if (!days.length) return new Map();
  const drawer = await drawerAccountId(db, companyId);
  const out = await suppliersPaidByDay(db, companyId, shopId, days, drawer);
  if (!drawer) return out;
  for (const [day, amount] of await cashExpensesByDay(db, companyId, shopId, days, drawer)) out.set(day, (out.get(day) ?? new Prisma.Decimal(0)).add(amount));
  return out;
}
