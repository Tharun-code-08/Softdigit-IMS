import { Prisma } from '@prisma/client';
import { AccountingReportsService } from './accounting-reports.service';

const D = (value: number) => new Prisma.Decimal(value);
const totals = (debit: number, credit: number) => ({ debit: D(debit), credit: D(credit) });
const account = (id: string, accountType: string | null, rootType = 'ASSET', isActive = true) => ({ id, code: id, name: id, rootType, accountType, parentId: null, isActive });

const ACCOUNTS = [account('drawer', 'CASH'), account('tin', 'CASH'), account('bank', 'BANK'), account('rent', null, 'EXPENSE'), account('never', 'BANK'), account('closed', 'BANK', 'ASSET', false)];
/** The drawer, the rent and the closed account were moved before the day and stand at zero. The tin was moved on the day, and the bank holds something. Nothing was ever posted to `never`. */
const BEFORE = new Map([['drawer', totals(500, 500)], ['bank', totals(900, 100)], ['rent', totals(70, 70)], ['closed', totals(20, 20)]]);
const THROUGH = new Map([...BEFORE, ['tin', totals(40, 40)]]);

function setup() {
  const prisma = {
    accountingSettings: { findUnique: jest.fn().mockResolvedValue({ fiscalYearStartMonth: 4 }) },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    glAccount: { findMany: jest.fn().mockResolvedValue(ACCOUNTS) },
  };
  const balances = { totalsThrough: jest.fn(async (_companyId: string, through: Date) => (through < new Date('2027-01-03T00:00:00.000Z') ? BEFORE : THROUGH)) };
  return new AccountingReportsService(prisma as never, balances as never);
}
const DAY = { from: '2027-01-03', to: '2027-01-03' };

describe('the trial balance', () => {
  it('leaves out an account that stands at zero and did not move', async () => {
    const { rows } = await setup().trialBalance('co1', DAY);
    expect(rows.map(({ accountId }) => accountId)).toEqual(['tin', 'bank']);
    expect((await setup().trialBalance('co1', { ...DAY, cashAtZero: false })).rows).toEqual(rows);
  });

  it('has the empty cash and bank accounts too, when they are asked for, and no other one', async () => {
    const plain = await setup().trialBalance('co1', DAY);
    const all = await setup().trialBalance('co1', { ...DAY, cashAtZero: true });
    expect(all.rows.map(({ accountId }) => accountId)).toEqual(['drawer', 'tin', 'bank']);
    const none = { debit: '0.00', credit: '0.00' };
    expect(all.rows[0]).toMatchObject({ accountType: 'CASH', opening: none, period: none, closing: none });
    expect(all.totals).toEqual(plain.totals);
  });
});
