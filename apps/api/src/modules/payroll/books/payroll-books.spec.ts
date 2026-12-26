import { Prisma } from '@prisma/client';
import { payrollPortStub } from '../../../common/ledger-port/payroll-port.testing';
import { parseDay } from '../pay-lines';
import { type BooksRun, PayrollBooks } from './payroll-books.service';

/** A company with books in use, and a run beside the monthly ones. Nothing may read the database or write into the books. */
const runOf = (type: 'LEAVER' | 'EXTRA'): BooksRun => ({
  id: 'run', companyId: 'co', type, status: 'APPROVED', ownerOnly: false, periodYear: 2027, periodMonth: 1, lastDay: type === 'LEAVER' ? parseDay('2027-01-15') : null,
  entryNo: 0, pfAdmin: new Prisma.Decimal(0), bookedOn: null, bookedPfAdmin: null, adminShopId: 'shop',
});
const [db, user] = [{} as never, { id: 'user' } as never];

it.each(['LEAVER', 'EXTRA'] as const)('a %s run and its payments go on as if there were no books, and the page says so', async (type) => {
  const port = payrollPortStub();
  port.books.mockResolvedValue({ startsOn: parseDay('2026-04-01') });
  const [books, run] = [new PayrollBooks(port), runOf(type)];
  expect(await books.points(db, run)).toEqual([]);
  expect(await books.ofRun(db, run, true)).toMatchObject({ state: 'NOT_BOOKED', mustKnow: null, mayApproveAgain: false });
  const payment = { id: 'payment', employeeId: 'asha', amount: new Prisma.Decimal(100) };
  expect(await books.paid(db, user, run, [payment], { how: 'BANK', paidOn: parseDay('2027-01-20'), reference: 'N1', booksAccountId: null, unpaidInBooks: false })).toBeNull();
  await books.paymentUndone(db, user, run, { ...payment, how: 'BANK', paidOn: parseDay('2027-01-20'), booksAccountId: null }, { as: 'CAME_BACK', undoneOn: parseDay('2027-01-22'), booksAccountId: null });
  for (const write of [port.onRunApproved, port.onMoneyMoved, port.onMoneyUndone]) expect(write).not.toHaveBeenCalled();
});
