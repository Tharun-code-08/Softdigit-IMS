import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { type HrDuePayment, Prisma } from '@prisma/client';
import { LINE_NAMES, PAYROLL_PORT, type PayrollPort } from '../../../common/ledger-port/payroll-port';
import type { RequestUser } from '../../../common/types/request-user';
import { inWords, refused } from '../../hr-setup/refusals';
import { PayrollBooks } from '../books/payroll-books.service';
import { salaryAmounts } from '../books/salary-amounts';
import { loadSlips } from '../books/slips.loader';
import { groupBy } from '../run-staff';
import { totalOf } from './due-amounts';
import { dueId } from './due-kinds';
import { type AtShop, creditedOn, entryOf, entryText, isNotThere, type Kept, piecesOf, standsAt } from './due-entry';
import { type DueFacts, holdsOwnersPay, linesOf, type LoadedDues } from './due-rules';
import { APPROVED } from './dues.loader';

type Tx = Prisma.TransactionClient;
const ZERO = new Prisma.Decimal(0);
type Paid = Pick<HrDuePayment, 'id' | 'companyId' | 'amount' | 'interest' | 'fee' | 'challan' | 'paidOn' | 'ownerOnly'>;
/** `unpaidInBooks`: somebody has said that what is owed stands there already. `knowsBooks`: whoever pays knows whom the books show it. */
type Said = { booksAccountId: string | null; unpaidInBooks: boolean; knowsBooks: boolean };
/** `notThere`: a run behind the due made no entry. `mustKnow`: what the one who enters a payment has to know first. */
export type DueInBooks = { notThere: boolean; mustKnow: string | null };

/** For a payment that others do not see on the page of the dues. */
export const DUE_SHOWS = 'Everybody who can open the books sees this payment and what it is for, but no name.';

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

  /** `facts`: as this person sees the due. */
  about = (isOwner: boolean, facts: DueFacts): DueInBooks => ({ notThere: isNotThere(isOwner, facts), mustKnow: isOwner && holdsOwnersPay(facts) ? DUE_SHOWS : null });

  /** Right after the row is written. Answers the name of the account, or null without an entry. `facts`: with everybody. */
  async paid(tx: Tx, user: RequestUser, { loaded, facts }: { loaded: LoadedDues; facts: DueFacts }, payment: Paid, { booksAccountId, unpaidInBooks, knowsBooks }: Said): Promise<string | null> {
    const { id, companyId, amount, paidOn, ownerOnly } = payment;
    const { due } = facts;
    const books = await this.port.books(tx, companyId);
    if (!books) return null;
    if (paidOn < books.startsOn) {
      if (piecesOf(due.kind, facts.parts).some(({ isBooked }) => isBooked)) throw refused('paidOn', `What is owed stands in the books, and they start on ${inWords(books.startsOn)}. Choose that day or a later one.`);
      return null;
    }
    if (!booksAccountId) throw refused('booksAccountId', 'Choose the account that the money left.');
    if (isNotThere(true, facts) && !unpaidInBooks) {
      const message = `The books do not have all of this, because a run behind it made no entry. Confirm that the unpaid amount stands there already, under ${LINE_NAMES[due.kind]}. If not, ask your accountant to enter it first.`;
      throw new ConflictException({ message, code: 'NO_APPROVAL_ENTRY' });
    }
    if (ownerOnly && !knowsBooks) throw new ConflictException({ message: `${DUE_SHOWS} Load the page again and confirm it.`, code: 'BOOKS_SHOW_PAY' });

    const payroll = await tx.hrPayroll.findUnique({ where: { companyId }, select: { defaultShopId: true } });
    const mainShop = payroll?.defaultShopId;
    if (!mainShop) throw new ConflictException({ message: 'Choose the default shop on Pay setup first.', code: 'NO_DEFAULT_SHOP' });
    const before = await tx.hrDuePayment.findMany({ where: { companyId, kind: due.kind, period: due.period, takenBackAt: null, id: { not: id } }, orderBy: [{ enteredAt: 'asc' }, { id: 'asc' }], select: { amount: true, booksAmounts: true } });
    const { stands, admin } = await this.owedAt(tx, companyId, loaded, facts, mainShop);
    const amounts = entryOf({
      kind: due.kind, stands, admin, amount, mainShop, charges: payment.interest.plus(payment.fee), earlier: before.map((one) => ({ amount: one.amount, kept: one.booksAmounts as Kept | null })),
    });
    const accountId = await this.books.owedMoved(tx, user, companyId, { source: 'PAYROLL_DUES', id, out: true, day: paidOn, shopId: mainShop, amounts, reference: payment.challan, text: entryText(due), how: null, booksAccountId });
    if (!accountId) return null;
    const kept: Kept = amounts.map((one) => ({ line: one.line, shopId: one.shopId, amount: one.amount.toFixed(2) }));
    const { booksAccount } = await tx.hrDuePayment.update({ where: { id }, data: { booksAccountId: accountId, booksAmounts: kept }, select: { booksAccount: { select: { code: true, name: true } } } });
    return accountName(booksAccount);
  }

  /** The payment never was, so its entry is turned round on its own day. */
  async takenBack(tx: Tx, user: RequestUser, { id, companyId, paidOn, booksAccountId }: Pick<HrDuePayment, 'id' | 'companyId' | 'paidOn' | 'booksAccountId'>): Promise<void> {
    if (booksAccountId) await this.books.owedUndone(tx, user, { companyId, id, day: paidOn, source: 'PAYROLL_DUES' });
  }

  /** What the approved runs owe for the due at each shop, whether they made an entry or not: without one it was entered by hand. */
  private async owedAt(tx: Tx, companyId: string, loaded: LoadedDues, facts: DueFacts, mainShop: string) {
    const { due, parts } = facts;
    const id = dueId(due);
    const pieces = piecesOf(due.kind, parts);
    // A payslip can bring something to several dues of a kind.
    const everywhere = [...loaded.dues.values()].filter((one) => one.due.kind === due.kind).sort((a, b) => a.due.period.getTime() - b.due.period.getTime())
      .flatMap((one) => [...groupBy(piecesOf(due.kind, one.parts), ({ payslipId }) => payslipId ?? '')].map(([payslipId, own]) => ({ payslipId, id: dueId(one.due), amount: totalOf(own) })));
    const ofSlip = groupBy(everywhere, ({ payslipId }) => payslipId);
    const ids = [...new Set(pieces.flatMap(({ payslipId }) => payslipId ?? []))];
    const slips = await tx.payslip.findMany({ where: { companyId, id: { in: ids } }, orderBy: { id: 'asc' }, select: { id: true, runId: true, employeeId: true } });
    const stands: AtShop[] = [];
    for (const [runId, own] of groupBy(slips, (slip) => slip.runId)) {
      const wanted = new Set(own.map((slip) => slip.id));
      for (const slip of await loadSlips(tx, { id: runId, companyId }, own.map(({ employeeId }) => employeeId))) {
        if (wanted.has(slip.id)) stands.push(...standsAt(creditedOn(due.kind, salaryAmounts(slip)), slip.shopDays, ofSlip.get(slip.id) ?? [], id));
      }
    }
    if (due.kind !== 'PF') return { stands, admin: { due: ZERO, stands: ZERO, shopId: mainShop } };
    const runs = await tx.payrollRun.findMany({
      where: { companyId, ...APPROVED, periodYear: due.period.getUTCFullYear(), periodMonth: due.period.getUTCMonth() + 1 }, orderBy: { id: 'asc' }, select: { pfAdmin: true, bookedOn: true, bookedPfAdmin: true, adminShopId: true },
    });
    const charged = runs.map((run) => ({ shopId: run.adminShopId ?? mainShop, amount: run.bookedOn ? run.bookedPfAdmin! : run.pfAdmin }));
    return {
      stands: [...stands, ...charged],
      admin: { due: totalOf(linesOf(facts, loaded)).minus(totalOf(pieces)), stands: totalOf(charged), shopId: charged.find((one) => !one.amount.isZero())?.shopId ?? mainShop },
    };
  }
}

export const accountName = (account: { code: string; name: string } | null): string | null => account && `${account.code} ${account.name}`;
