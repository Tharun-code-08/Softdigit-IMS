import { type PayrollRun, Prisma } from '@prisma/client';
import type { PayrollPort } from '../../../common/ledger-port/payroll-port';
import { companyToday } from '../../../common/utils/tenant-today';
import { loadChosen } from '../books/slips.loader';
import { payMonth } from '../month-pay';
import { adminDue, chargeOf, entryText, type Kept } from './due-entry';
import { dueId, dueOf } from './due-kinds';
import { factsFor } from './due-rules';
import { earlierOf, loadPaid } from './due-stands';
import { loadDues } from './dues.loader';

const SOURCE = 'PAYROLL_DUES_CHARGE';

/**
 * A payment of PF puts right what the entries of the runs had of the admin charge. When a run of the month was sent back and has a new
 * entry, that can count twice, and nothing may be left to pay. So the difference of now goes into an entry of its own, without the bank:
 * it belongs to the last payment, and is turned round with it. `day`: that of the entry of the run.
 */
export async function correctCharge(tx: Prisma.TransactionClient, port: PayrollPort, userId: string, run: Pick<PayrollRun, 'companyId' | 'periodYear' | 'periodMonth' | 'adminShopId'>, day: Date): Promise<void> {
  const { companyId, adminShopId } = run;
  const due = dueOf('PF', payMonth(run.periodYear, run.periodMonth).start);
  const paid = await loadPaid(tx, companyId, due);
  const last = paid.filter(({ booksAccountId }) => booksAccountId).at(-1);
  if (!last || !adminShopId) return;
  const loaded = await loadDues(tx, companyId, await companyToday(tx, companyId));
  const facts = factsFor(true, loaded, dueId(due));
  if (!facts || facts.waits) return;
  const { difference, shopId } = chargeOf(facts.charges ?? [], adminDue(facts, loaded), paid.map(earlierOf), adminShopId);
  if (difference.isZero()) return;

  const kept = last.booksAmounts as Kept;
  const before = kept.filter(({ later, line }) => later && line === 'EMPLOYER_PF').reduce((sum, { amount }) => sum.plus(amount), new Prisma.Decimal(0));
  const amount = before.plus(difference);
  const ask = { companyId, source: SOURCE, id: last.id } as const;
  if (!before.isZero()) await port.onMoneyUndone(tx, { ...ask, userId, day });
  const amounts = amount.isZero() ? [] : [{ line: 'EMPLOYER_PF' as const, partId: null, shopId, amount }, { line: 'PF' as const, partId: null, shopId, amount: amount.negated() }];
  if (amounts.length) await port.onMoneyMoved(tx, [{ ...ask, userId, out: true, day, accountId: last.booksAccountId!, shopId, reference: last.challan, text: `Admin charge of ${entryText(due)}`, amounts }], await loadChosen(tx, companyId));
  const now: Kept = [...kept.filter(({ later }) => !later), ...amounts.map((one) => ({ line: one.line, shopId, amount: one.amount.toFixed(2), later: true as const }))];
  await tx.hrDuePayment.update({ where: { id: last.id }, data: { booksAmounts: now }, select: { id: true } });
}
