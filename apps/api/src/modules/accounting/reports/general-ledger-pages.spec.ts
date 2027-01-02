import { Prisma } from '@prisma/client';
import { AccountingReportsService } from './accounting-reports.service';

const D = (value: number) => new Prisma.Decimal(value);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

type Row = { id: string; postingDate: Date; seq: bigint; debit: Prisma.Decimal; credit: Prisma.Decimal };
type Where = { postingDate?: Date | { lt?: Date; gte?: Date; lte?: Date }; seq?: { lt: bigint }; OR?: Where[] };

/** Enough of the ledger's filters for what the report asks. */
function matches(row: Row, where: Where): boolean {
  const on = where.postingDate;
  if (on instanceof Date && row.postingDate.getTime() !== on.getTime()) return false;
  if (on && !(on instanceof Date) && ((on.lt && row.postingDate >= on.lt) || (on.gte && row.postingDate < on.gte) || (on.lte && row.postingDate > on.lte))) return false;
  if (where.seq && row.seq >= where.seq.lt) return false;
  return !where.OR || where.OR.some((one) => matches(row, one));
}

function setup(rows: Row[]) {
  const sorted = (where: Where, newest: boolean) =>
    rows.filter((row) => matches(row, where)).sort((a, b) => (newest ? -1 : 1) * (a.postingDate.getTime() - b.postingDate.getTime() || Number(a.seq - b.seq)));
  const parts = { voucherId: 'v', accountId: 'acc-cash', shopId: 's1', partyType: null, partyId: null, remarks: null, dimensions: [], voucher: { id: 'v', reference: 'R', sourceType: 'JOURNAL_ENTRY', sourceId: 'x', voucherType: 'JOURNAL', description: null } };
  const prisma = {
    $transaction: jest.fn(async (work: (tx: unknown) => unknown): Promise<unknown> => work(prisma)),
    accountingSettings: { findUnique: jest.fn().mockResolvedValue({ fiscalYearStartMonth: 4 }) },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    glAccount: { findFirst: jest.fn().mockResolvedValue({ id: 'acc-cash', code: '1131', name: 'Cash', rootType: 'ASSET', isGroup: false }) },
    glEntry: {
      aggregate: jest.fn(async ({ where }: { where: Where }) => {
        const found = sorted(where, false);
        const sum = (side: 'debit' | 'credit') => (found.length ? found.reduce((total, row) => total.add(row[side]), D(0)) : null);
        return { _sum: { debit: sum('debit'), credit: sum('credit') } };
      }),
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) => rows.find((row) => row.id === where.id) ?? null),
      findMany: jest.fn(async ({ where, orderBy, take }: { where: Where; orderBy: { postingDate?: 'asc' | 'desc' }[]; take: number }) =>
        sorted(where, orderBy[0].postingDate === 'desc').slice(0, take).map((row) => ({ ...parts, ...row }))),
    },
  };
  return { prisma, service: new AccountingReportsService(prisma as never, {} as never) };
}

// Posted in the order of `seq`; the fifth is dated two days back.
const LEDGER: Row[] = [
  { id: 'before', postingDate: day('2026-12-31'), seq: 1n, debit: D(1000), credit: D(0) },
  { id: 'a', postingDate: day('2027-01-01'), seq: 2n, debit: D(200), credit: D(0) },
  { id: 'b', postingDate: day('2027-01-03'), seq: 3n, debit: D(0), credit: D(50) },
  { id: 'c', postingDate: day('2027-01-03'), seq: 4n, debit: D(70), credit: D(0) },
  { id: 'd', postingDate: day('2027-01-01'), seq: 5n, debit: D(0), credit: D(30) },
  { id: 'e', postingDate: day('2027-01-04'), seq: 6n, debit: D(5), credit: D(0) },
  { id: 'after', postingDate: day('2027-02-01'), seq: 7n, debit: D(9999), credit: D(0) },
];
const JANUARY = { accountId: 'acc-cash', from: '2027-01-01', to: '2027-01-31' };

describe('the general ledger in pages', () => {
  it.each([1, 2, 3, 5, 100])('of %d gives every line once, newest first, with the balances of the whole list', async (take) => {
    const { service } = setup(LEDGER);
    const whole = await service.generalLedger('co1', JANUARY);
    const lines: unknown[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await service.generalLedgerPage('co1', { ...JANUARY, take, cursor });
      // Of the whole range on each page, not of the page.
      expect([page.openingBalance, page.closingBalance, page.totals]).toEqual([whole.openingBalance, whole.closingBalance, whole.totals]);
      expect(page.lines.length).toBeLessThanOrEqual(take);
      lines.push(...page.lines);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    expect(lines).toEqual([...whole.lines].reverse());
    expect([whole.openingBalance, whole.closingBalance]).toEqual(['1000.00', '1195.00']);
  });

  it('keeps the balance at the end right where one answer cannot hold every line', async () => {
    const many: Row[] = Array.from({ length: 5_200 }, (_, n) => ({ id: `n${n}`, postingDate: day('2027-01-05'), seq: BigInt(n + 10), debit: D(1), credit: D(0) }));
    const { service } = setup(many);
    expect(await service.generalLedger('co1', JANUARY)).toMatchObject({ truncated: true, closingBalance: '5000.00' });
    const page = await service.generalLedgerPage('co1', { ...JANUARY, take: 20 });
    expect(page).toMatchObject({ openingBalance: '0.00', closingBalance: '5200.00', totals: { debit: '5200.00', credit: '0.00' }, nextCursor: 'n5180' });
    expect(page.lines[0]).toMatchObject({ entryId: 'n5199', balance: '5200.00' });
  });

  it('is empty, and says the balance, for days without a line', async () => {
    const page = await setup(LEDGER).service.generalLedgerPage('co1', { ...JANUARY, from: '2027-01-10', to: '2027-01-11', take: 20 });
    expect(page).toMatchObject({ lines: [], nextCursor: null, openingBalance: '1195.00', closingBalance: '1195.00' });
  });

  it('refuses a page that is not of this account', async () => {
    const { prisma, service } = setup(LEDGER);
    await expect(service.generalLedgerPage('co1', { ...JANUARY, cursor: 'elsewhere' })).rejects.toMatchObject({ status: 400 });
    expect(prisma.glEntry.findFirst.mock.calls[0][0].where).toEqual({ id: 'elsewhere', companyId: 'co1', accountId: 'acc-cash' });
  });
});
