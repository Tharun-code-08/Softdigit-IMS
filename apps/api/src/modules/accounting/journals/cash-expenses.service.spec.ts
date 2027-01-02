import { Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { CashExpensesService } from './cash-expenses.service';
import type { CreateCashExpenseDto } from './dto/cash-expense.dto';

const D = (value: number) => new Prisma.Decimal(value);
const user = (over: object = {}) => ({ id: 'u1', companyId: 'co1', role: RoleName.OWNER, shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: ['shop:write'], ...over }) as unknown as RequestUser;
const tea: CreateCashExpenseDto = { shopId: 's1', accountId: 'acc-tea', amount: 250, method: ' Cash ', note: 'Tea and snacks', date: '2027-01-03' };

const saved = {
  id: 'je1', entryNumber: 'JV-1', status: 'POSTED', postingDate: new Date('2027-01-03T00:00:00.000Z'), totalDebit: D(250), remarks: 'Tea and snacks', reference: null, rejectionReason: null,
  createdById: 'u1', createdAt: new Date('2027-01-03T05:00:00.000Z'),
  items: [
    { debit: D(250), credit: D(0), shopId: 's1', remarks: null, account: { id: 'acc-tea', code: '5301', name: 'Staff welfare' } },
    { debit: D(0), credit: D(250), shopId: 's1', remarks: 'Cash', account: { id: 'acc-cash', code: '1131', name: 'Cash' } },
  ],
};

/** `kept`: what the key of an earlier send holds. */
function setup(found: { books?: string; kept?: { id: string; fingerprint?: string }; paidFrom?: object | null; entry?: object | null; people?: object[]; dimension?: string } = {}) {
  const keys = { findUnique: jest.fn().mockResolvedValue(found.kept ? { result: found.kept, expiresAt: null } : null), upsert: jest.fn() };
  const prisma = {
    $transaction: jest.fn(async (work: (tx: unknown) => unknown): Promise<unknown> => work(prisma)),
    $executeRaw: jest.fn(),
    idempotencyKey: keys,
    accountingSettings: { findUnique: jest.fn().mockResolvedValue({ status: found.books ?? 'ACTIVE' }) },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    glAccount: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'acc-tea', code: '5301', name: 'Staff welfare', rootType: 'EXPENSE', accountType: null },
        { id: 'acc-fan', code: '1501', name: 'Furniture', rootType: 'ASSET', accountType: null },
        { id: 'acc-cash', code: '1131', name: 'Cash', rootType: 'ASSET', accountType: 'CASH' },
      ]),
      findFirst: jest.fn().mockResolvedValue({ id: 'acc-cash', accountType: 'CASH' }),
    },
    journalEntry: { findFirst: jest.fn().mockResolvedValue(found.entry === undefined ? saved : found.entry), findMany: jest.fn().mockResolvedValue([saved]) },
    accountingDimension: { findFirst: jest.fn().mockResolvedValue(found.dimension ? { name: found.dimension } : null) },
    user: { findMany: jest.fn().mockResolvedValue(found.people ?? [{ id: 'u1', name: 'Meena' }]) },
  };
  const journals = { createDraftInTx: jest.fn().mockResolvedValue({ id: 'je1' }), submitInTx: jest.fn().mockResolvedValue(saved) };
  const vouchers = { cashOrBankAccount: jest.fn().mockResolvedValue(found.paidFrom === undefined ? { key: 'cash' } : found.paidFrom) };
  return { prisma, journals, vouchers, keys, service: new CashExpensesService(prisma as never, journals as never, vouchers as never) };
}

describe('a cash expense', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2027-01-03T06:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] }));
  afterEach(() => jest.useRealTimers());

  it('is a journal entry of two lines with the shop on both, made and submitted in one transaction', async () => {
    const { prisma, journals, vouchers, service } = setup();
    const made = await service.create(user(), 'co1', { ...tea, approverId: 'boss' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(vouchers.cashOrBankAccount).toHaveBeenCalledWith(prisma, 's1', ' Cash ');
    const [, , , entry, mark] = journals.createDraftInTx.mock.calls[0];
    expect(mark).toBe('CASH_EXPENSE');
    expect(entry).toMatchObject({
      entryType: 'CASH',
      postingDate: '2027-01-03',
      remarks: 'Tea and snacks',
      lines: [{ accountId: 'acc-tea', debit: 250, shopId: 's1' }, { accountId: 'acc-cash', credit: 250, shopId: 's1', remarks: 'Cash' }],
    });
    expect(journals.submitInTx).toHaveBeenCalledWith(prisma, expect.objectContaining({ id: 'u1' }), 'co1', 'je1', { approverId: 'boss' });
    expect(made).toEqual({
      id: 'je1', entryNumber: 'JV-1', status: 'POSTED', date: '2027-01-03', shopId: 's1', amount: '250.00', method: 'Cash', note: 'Tea and snacks', reference: null, rejectionReason: null,
      account: { id: 'acc-tea', code: '5301', name: 'Staff welfare' }, paidFrom: { id: 'acc-cash', code: '1131', name: 'Cash' },
      createdBy: { id: 'u1', name: 'Meena' }, createdAt: '2027-01-03T05:00:00.000Z',
    });
  });

  it('is a bank entry when it was paid from a bank account, and dated today when no day is given', async () => {
    const { prisma, journals, service } = setup({ paidFrom: { accountId: 'acc-bank' } });
    prisma.glAccount.findFirst.mockResolvedValue({ id: 'acc-bank', accountType: 'BANK' });
    // 01:30 in India on the 4th, while the server's date is still the 3rd.
    jest.setSystemTime(new Date('2027-01-03T20:00:00Z'));
    await service.create(user(), 'co1', { ...tea, method: 'HDFC', date: undefined });
    expect(journals.createDraftInTx.mock.calls[0][3]).toMatchObject({ entryType: 'BANK', postingDate: '2027-01-04' });
    expect(prisma.glAccount.findFirst.mock.calls[0][0].where).toEqual({ companyId: 'co1', id: 'acc-bank' });
  });

  it.each([
    ['a day that has not come', { ...tea, date: '2027-01-04' }, 400],
    ['an account of things the shop owns', { ...tea, accountId: 'acc-fan' }, 400],
    ['an account of another company', { ...tea, accountId: 'acc-other' }, 400],
    ['the shop of somebody else', { ...tea, shopId: 's9' }, 403],
  ])('is refused for %s', async (_what, dto, status) => {
    const { journals, service } = setup();
    await expect(service.create(user(), 'co1', dto)).rejects.toMatchObject({ status });
    expect(journals.createDraftInTx).not.toHaveBeenCalled();
  });

  it('is refused while the books are not active, whatever was sent', async () => {
    const { journals, service } = setup({ books: 'SETUP' });
    await expect(service.create(user(), 'co1', tea)).rejects.toMatchObject({ status: 409 });
    expect(journals.createDraftInTx).not.toHaveBeenCalled();
  });

  it('is refused, by the name of what is missing, where the books ask for a dimension on every expense', async () => {
    const { journals, service } = setup({ dimension: 'Department' });
    await expect(service.create(user(), 'co1', tea)).rejects.toMatchObject({ status: 400, response: { code: 'DIMENSION_REQUIRED', message: expect.stringContaining('need a Department') } });
    expect(journals.createDraftInTx).not.toHaveBeenCalled();
  });

  it('is refused in a shop that a shop-bound person does not work in', async () => {
    const clerk = user({ role: RoleName.SHOP_USER, accessibleShopIds: ['s1'] });
    await expect(setup().service.create(clerk, 'co1', { ...tea, shopId: 's2' })).rejects.toMatchObject({ status: 403 });
  });

  describe('sent again with its key', () => {
    it('keeps what was sent with the key, and answers a repeat with the same expense', async () => {
      const first = setup();
      await first.service.create(user(), 'co1', tea, 'k1');
      const { key, result } = first.keys.upsert.mock.calls[0][0].create;
      expect(key).toBe('cash-expense:create:company:co1:user:u1:k1');

      const again = setup({ kept: result });
      await expect(again.service.create(user(), 'co1', { ...tea }, 'k1')).resolves.toMatchObject({ id: 'je1' });
      expect(again.journals.createDraftInTx).not.toHaveBeenCalled();

      // Another amount under the same key was never saved, so it is not answered as if it were.
      const other = setup({ kept: result });
      await expect(other.service.create(user(), 'co1', { ...tea, amount: 300 }, 'k1')).rejects.toMatchObject({ status: 409 });
      expect(other.journals.createDraftInTx).not.toHaveBeenCalled();
    });

    it('does not make a second one when the first was deleted since', async () => {
      const { journals, service } = setup({ kept: { id: 'je1' }, entry: null });
      await expect(service.create(user(), 'co1', tea, 'k1')).rejects.toMatchObject({ status: 404 });
      expect(journals.createDraftInTx).not.toHaveBeenCalled();
    });
  });

  it('passes on what the books refuse when they are written, in words', async () => {
    const { prisma, service } = setup();
    prisma.$transaction.mockRejectedValueOnce(new Error('ACCOUNTING_PERIOD_NOT_OPEN: December is locked'));
    await expect(service.create(user(), 'co1', tea)).rejects.toMatchObject({ status: 409, response: { code: 'ACCOUNTING_PERIOD_NOT_OPEN' } });
  });
});

describe('the list of cash expenses', () => {
  it('holds those of the shops the person may use, and names nobody who has left', async () => {
    const { prisma, service } = setup({ people: [] });
    const clerk = user({ role: RoleName.SHOP_USER, accessibleShopIds: ['s1'] });
    const { data, meta } = await service.list(clerk, 'co1', { from: '2027-01-01', to: '2027-01-31', take: 10 });
    expect(data[0]).toMatchObject({ id: 'je1', createdBy: null });
    expect(meta.nextCursor).toBeNull();
    expect(prisma.journalEntry.findMany.mock.calls[0][0]).toMatchObject({
      where: {
        companyId: 'co1',
        generatedBy: 'CASH_EXPENSE',
        items: { some: { shopId: { in: ['s1'] } } },
        postingDate: { gte: new Date('2027-01-01T00:00:00.000Z'), lte: new Date('2027-01-31T00:00:00.000Z') },
      },
      take: 11,
    });
    await expect(service.list(clerk, 'co1', { shop_id: 's2' })).rejects.toMatchObject({ status: 403 });
  });
});
