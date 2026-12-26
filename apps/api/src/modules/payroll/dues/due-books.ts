import { ConflictException, Inject, Injectable } from '@nestjs/common';
import type { HrDuePayment, Prisma } from '@prisma/client';
import { LINE_NAMES, PAYROLL_PORT, type PayrollPort } from '../../../common/ledger-port/payroll-port';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { inWords, refused } from '../../hr-setup/refusals';
import { PayrollBooks } from '../books/payroll-books.service';
import type { ShopDays } from '../books/shop-days';
import { rupees } from '../statutory/covers';
import { money } from '../statutory/pay-view';
import { adminDue, aloneText, courseOf, entryOf, entryText, type Kept, piecesOf, totalsOf } from './due-entry';
import { settleCharge } from './due-charge';
import { type Due, dueId } from './due-kinds';
import { newerFirst } from './due-refusals';
import { type DueFacts, holdsOwnersPay, type LoadedDues } from './due-rules';
import { earlierOf, loadPaid, loadStands } from './due-stands';

type Tx = Prisma.TransactionClient;
type Paid = Pick<HrDuePayment, 'id' | 'companyId' | 'amount' | 'interest' | 'fee' | 'challan' | 'paidOn' | 'ownerOnly'>;
/** `unpaidInBooks`: somebody has said that what is owed stands there already. `knowsBooks`: whoever pays knows whom the books show it. */
type Said = { booksAccountId: string | null; unpaidInBooks: boolean; knowsBooks: boolean };
/**
 * What the one who enters a payment has to know first. `notThere`: runs without an entry owe `notBooked` of what is open. `noPay`: so much
 * of what is open is tax that no pay took, which no run owes in the books.
 */
export type DueInBooks = { notThere: boolean; notBooked: string; noPay: string; mustKnow: string | null };

/** For a payment that others do not see on the page of the dues. */
export const DUE_SHOWS = 'Everybody who can open the books sees this payment, what it is for and how much of it each shop has, but no name.';

/** What was paid for a due makes an entry in the books, in the transaction of the payment. What the books refuse is not entered here either. */
@Injectable()
export class DueBooks {
  constructor(
    private readonly books: PayrollBooks,
    @Inject(PAYROLL_PORT) private readonly port: PayrollPort,
  ) {}

  async isInUse(db: Tx, companyId: string): Promise<boolean> {
    return (await this.port.books(db, companyId)) !== null;
  }

  /** `facts`: as this person sees the due. `paid`: its payments that count, the oldest first. `stays`: for each of them, how much of its entry stays open because no run owes it. */
  about(isOwner: boolean, facts: DueFacts, loaded: LoadedDues, paid: readonly Counted[], alone: string | null): { books: DueInBooks; stays: Prisma.Decimal[] } {
    const earlier = paid.map(earlierOf);
    const { notBooked, noPay, stays } = courseOf(totalsOf(facts, loaded, earlier), earlier, facts.due.kind);
    return { books: { notThere: notBooked.gt(0), notBooked: money(notBooked), noPay: money(noPay), mustKnow: isOwner && holdsOwnersPay(facts) ? [DUE_SHOWS, alone].filter(Boolean).join(' ') : null }, stays };
  }

  /** Whose pay can be worked out from a payment of these dues, by the id of the due: the only person of it, or whoever is the only one in a shop. For the Owner alone. */
  async standAlone(db: Tx, companyId: string, dues: readonly DueFacts[]): Promise<Map<string, string>> {
    const piecesFor = new Map(dues.map(({ due, parts }) => [dueId(due), new Set(piecesOf(due.kind, parts).flatMap(({ payslipId }) => payslipId ?? []))]));
    const ids = [...new Set([...piecesFor.values()].flatMap((own) => [...own]))];
    if (!ids.length) return new Map();
    const slips = await db.payslip.findMany({ where: { companyId, id: { in: ids } }, orderBy: { id: 'asc' }, select: { id: true, employeeId: true, shopDays: true, employee: { select: { name: true, shopId: true } } } });
    return new Map([...piecesFor].flatMap(([id, own]) => {
      const text = aloneText(slips.filter((slip) => own.has(slip.id)).map(({ employeeId, shopDays, employee }) => ({ employeeId, name: employee.name, shops: (shopDays as ShopDays | null)?.map(({ shopId }) => shopId) ?? [employee.shopId ?? ''] })));
      return text ? [[id, text] as const] : [];
    }));
  }

  /** Right after the row is written. Answers the name of the account, or null without an entry. `facts`: with everybody. */
  async paid(tx: Tx, user: RequestUser, { loaded, facts }: { loaded: LoadedDues; facts: DueFacts }, payment: Paid, { booksAccountId, unpaidInBooks, knowsBooks }: Said): Promise<string | null> {
    const { id, companyId, amount, paidOn, ownerOnly } = payment;
    const { due } = facts;
    const books = await this.port.books(tx, companyId);
    if (!books) return null;
    const earlier = (await loadPaid(tx, companyId, due, id)).map(earlierOf);
    const totals = totalsOf(facts, loaded, earlier);
    const { notBooked, noPay } = courseOf(totals, earlier, due.kind);
    if (paidOn < books.startsOn) {
      const fits = notBooked.plus(noPay);
      // Of a payment that is also for somebody in no run nobody here knows how much is for them.
      if (totals.booked.lte(0) || amount.lte(fits) || (ownerOnly && !holdsOwnersPay(facts))) return null;
      const start = inWords(books.startsOn);
      if (fits.gt(0)) throw refused('amount', `Only ${rupees(fits)} of this was open from before the books started on ${start}. Check the day and the amount. If both are right, ask your accountant.`);
      throw refused('paidOn', `The books started on ${start}, and all that is owed here came after that. Check the day. If it is right, ask your accountant.`);
    }
    if (!booksAccountId) throw refused('booksAccountId', 'Choose the account that the money left.');
    if (notBooked.gt(0) && !unpaidInBooks) {
      const message = `A run behind this made no entry in the books. Confirm that the unpaid ${rupees(notBooked)} stand there already, under ${LINE_NAMES[due.kind]}. If not, ask your accountant to enter it first.`;
      throw new ConflictException({ message, code: 'NO_APPROVAL_ENTRY' });
    }
    if (ownerOnly && !knowsBooks) throw new ConflictException({ message: `${DUE_SHOWS} Load the page again and confirm it.`, code: 'BOOKS_SHOW_PAY' });

    const payroll = await tx.hrPayroll.findUnique({ where: { companyId }, select: { defaultShopId: true } });
    const mainShop = payroll?.defaultShopId;
    if (!mainShop) throw new ConflictException({ message: 'Choose the default shop on Pay setup first.', code: 'NO_DEFAULT_SHOP' });
    const amounts = entryOf({
      kind: due.kind, stands: await loadStands(tx, companyId, loaded, facts), noPay: totals.noPay, charges: facts.charges ?? [], admin: adminDue(facts, loaded), paid: earlier, amount, interest: payment.interest.plus(payment.fee), mainShop,
    });
    const account = await this.books.owedMoved(tx, user, companyId, { source: 'PAYROLL_DUES', id, out: true, day: paidOn, shopId: mainShop, amounts, reference: payment.challan, text: entryText(due), how: null, booksAccountId });
    if (!account) return null;
    const kept: Kept = amounts.map((one) => ({ line: one.line, shopId: one.shopId, amount: one.amount.toFixed(2) }));
    const { booksAccount } = await tx.hrDuePayment.update({ where: { id }, data: { booksAccountId: account.id, booksAmounts: kept }, select: { booksAccount: { select: { code: true, name: true } } } });
    return accountName(booksAccount);
  }

  /**
   * The payment never was, so its entry is turned round on its own day. The entry of a newer one was worked out with this one, so that has
   * to go first.
   */
  async takenBack(tx: Tx, user: RequestUser, payment: Pick<HrDuePayment, 'id' | 'companyId' | 'kind' | 'period' | 'enteredAt' | 'paidOn' | 'booksAccountId'>): Promise<void> {
    const { id, companyId, paidOn, booksAccountId } = payment;
    const newer = (await loadPaid(tx, companyId, payment, id)).find((one) => isNewerInBooks(one, payment));
    if (newer) throw newerFirst();
    if (booksAccountId) await this.books.owedUndone(tx, user, { companyId, id, day: paidOn, source: 'PAYROLL_DUES' });
  }

  /** Once a payment was entered or taken back: what the entries of the runs have of the admin charge can be too little or too much. */
  async settle(tx: Tx, user: RequestUser, loaded: LoadedDues, due: Due, today: Date): Promise<void> {
    const companyId = requireCompanyId(user);
    if (await this.isInUse(tx, companyId)) await settleCharge(tx, this.port, { companyId, userId: user.id, today }, loaded, due);
  }
}

type Counted = Pick<HrDuePayment, 'amount' | 'booksAmounts'>;
type Placed = Pick<HrDuePayment, 'id' | 'enteredAt'>;
/** `one`: a payment that counts. */
export const isNewerInBooks = (one: Placed & Pick<HrDuePayment, 'booksAccountId'>, than: Placed): boolean =>
  one.booksAccountId !== null && (one.enteredAt > than.enteredAt || (one.enteredAt.getTime() === than.enteredAt.getTime() && one.id > than.id));

export const accountName = (account: { code: string; name: string } | null): string | null => account && `${account.code} ${account.name}`;
