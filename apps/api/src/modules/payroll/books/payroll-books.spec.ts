import { Prisma } from '@prisma/client';
import { payrollPortStub } from '../../../common/ledger-port/payroll-port.testing';
import { parseDay } from '../pay-lines';
import { type BooksRun, PayrollBooks } from './payroll-books.service';

/** A run beside the monthly ones, in books that start on 16 January 2027. Nothing here may read the database. */
const runOf = (type: 'LEAVER' | 'EXTRA', more: Partial<BooksRun> = {}): BooksRun => ({
  id: 'run', companyId: 'co', type, status: 'REVIEW', ownerOnly: false, periodYear: 2027, periodMonth: 1, lastDay: type === 'LEAVER' ? parseDay('2027-01-15') : null,
  entryNo: 0, pfAdmin: new Prisma.Decimal(0), bookedOn: null, bookedPfAdmin: null, adminShopId: 'shop', ...more,
});
const booksFrom = (startsOn: string) => {
  const port = payrollPortStub();
  port.books.mockResolvedValue({ startsOn: parseDay(startsOn) });
  return new PayrollBooks(port);
};
const db = {} as never;

it('the entry of a last pay is for the last working day', async () => {
  const books = booksFrom('2027-01-16');
  expect(await books.ofRun(db, runOf('LEAVER'), false)).toMatchObject({ state: 'BEFORE_START', day: '2027-01-15' });
  expect(await books.points(db, runOf('LEAVER'))).toEqual([]);
  await expect(books.ofRun(db, runOf('LEAVER', { lastDay: null }), false)).rejects.toThrow('no last day');
});

it('and that of an extra run for the last day of its month', async () => {
  expect(await booksFrom('2027-02-01').ofRun(db, runOf('EXTRA'), false)).toMatchObject({ state: 'BEFORE_START', day: '2027-01-31' });
  expect(await booksFrom('2027-01-16').ofRun(db, runOf('EXTRA', { status: 'APPROVED', bookedOn: parseDay('2027-01-31') }), false)).toMatchObject({ state: 'BOOKED', day: '2027-01-31' });
});
