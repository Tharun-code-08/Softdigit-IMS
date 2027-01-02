import { Prisma } from '@prisma/client';
import { assertDrawerOpen, cashExpensesByDay, CASH_EXPENSE } from './cash-drawer';

const D = (value: number | string) => new Prisma.Decimal(value);
const DAY = new Date('2027-01-03T00:00:00.000Z');
const NEXT = new Date('2027-01-04T00:00:00.000Z');

describe('cash expenses of a day', () => {
  it('are the money lines on the drawer of this shop, posted or waiting for approval, added up day by day', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { credit: D('200.10'), entry: { postingDate: DAY } },
      { credit: D('49.90'), entry: { postingDate: DAY } },
      { credit: D(30), entry: { postingDate: NEXT } },
    ]);
    const days = await cashExpensesByDay({ journalEntryItem: { findMany } } as never, 'co1', 's1', [DAY, NEXT], 'acc-cash');
    expect([days.get(DAY.getTime())?.toFixed(2), days.get(NEXT.getTime())?.toFixed(2)]).toEqual(['250.00', '30.00']);
    expect(findMany.mock.calls[0][0].where).toEqual({
      companyId: 'co1',
      shopId: 's1',
      accountId: 'acc-cash',
      credit: { gt: 0 },
      entry: { companyId: 'co1', generatedBy: CASH_EXPENSE, status: { in: ['POSTED', 'PENDING_APPROVAL'] }, postingDate: { in: [DAY, NEXT] } },
    });
  });
});

describe('the drawer of a counted day', () => {
  const expense = (paidFrom: string, generatedBy: string | null = CASH_EXPENSE, shopId: string | null = 's1') => ({
    generatedBy,
    postingDate: DAY,
    items: [
      { accountId: 'acc-tea', shopId: 's1', credit: D(0) },
      { accountId: paidFrom, shopId, credit: D(200) },
    ],
  });
  const ask = (entry: ReturnType<typeof expense>) => {
    const tx = {
      $executeRaw: jest.fn(),
      glAccount: { findFirst: jest.fn().mockResolvedValue({ id: 'acc-cash' }) },
      storeClosingSession: { findUnique: jest.fn().mockResolvedValue({ status: 'APPROVED' }) },
    };
    return { tx, answer: assertDrawerOpen(tx as never, 'co1', entry, 'Choose another day.') };
  };

  it('is closed to an expense paid from it', async () => {
    await expect(ask(expense('acc-cash')).answer).rejects.toMatchObject({ response: { code: 'DAY_COUNTED' } });
  });

  it('has nothing to do with petty cash or the bank', async () => {
    for (const shopId of ['s1', null]) {
      const { tx, answer } = ask(expense('acc-petty', CASH_EXPENSE, shopId));
      await expect(answer).resolves.toBeUndefined();
      expect(tx.$executeRaw).not.toHaveBeenCalled();
    }
  });

  it('has to be named: an expense whose cash line lost its shop would be in no closing', async () => {
    await expect(ask(expense('acc-cash', CASH_EXPENSE, null)).answer).rejects.toMatchObject({ status: 400, message: expect.stringContaining('Choose the shop') });
  });

  it('is not asked about any other journal entry, also one on the cash account', async () => {
    for (const generatedBy of [null, 'OPENING:STOCK:1']) {
      const { tx, answer } = ask(expense('acc-cash', generatedBy));
      await expect(answer).resolves.toBeUndefined();
      expect(tx.glAccount.findFirst).not.toHaveBeenCalled();
    }
  });
});
