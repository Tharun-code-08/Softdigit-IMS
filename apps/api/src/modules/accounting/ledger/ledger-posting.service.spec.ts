import { BadRequestException, ConflictException } from '@nestjs/common';
import { GlAccountType, GlRootType, GlVoucherType, Prisma } from '@prisma/client';
import { LedgerPostingService, toLedgerHttpError } from './ledger-posting.service';

const D = (v: string | number) => new Prisma.Decimal(v);

describe('LedgerPostingService.normalise', () => {
  const service = new LedgerPostingService();

  it('rounds to paisa and keeps one side per line', () => {
    const lines = service.normalise([
      { accountId: 'a', debit: '100.004' },
      { accountId: 'b', credit: 100 },
    ]);
    expect(lines.map((l) => [l.debit.toFixed(2), l.credit.toFixed(2)])).toEqual([
      ['100.00', '0.00'],
      ['0.00', '100.00'],
    ]);
  });

  it('refuses fewer than two lines, both or neither side, negatives, half a party, and unequal totals', () => {
    expect(() => service.normalise([{ accountId: 'a', debit: 1 }])).toThrow(/at least two lines/);
    expect(() => service.normalise([{ accountId: 'a', debit: 1, credit: 1 }, { accountId: 'b', credit: 0 }])).toThrow(/either a debit or a credit/);
    expect(() => service.normalise([{ accountId: 'a' }, { accountId: 'b', credit: 1 }])).toThrow(/either a debit or a credit/);
    expect(() => service.normalise([{ accountId: 'a', debit: -1 }, { accountId: 'b', credit: -1 }])).toThrow(/negative/);
    expect(() => service.normalise([{ accountId: 'a', debit: 1, partyId: 'p' }, { accountId: 'b', credit: 1 }])).toThrow(/party/);
    expect(() => service.normalise([{ accountId: 'a', debit: '10.00' }, { accountId: 'b', credit: '9.99' }])).toThrow(/must be equal/);
  });
});

describe('LedgerPostingService.post', () => {
  const accounts = [
    { id: 'cash', code: '1131', name: 'Cash', rootType: GlRootType.ASSET, accountType: GlAccountType.CASH, isGroup: false, isActive: true, isFrozen: false },
    { id: 'sales', code: '4101', name: 'Sales', rootType: GlRootType.INCOME, accountType: GlAccountType.INCOME_ACCOUNT, isGroup: false, isActive: true, isFrozen: false },
    { id: 'debtors', code: '1111', name: 'Debtors', rootType: GlRootType.ASSET, accountType: GlAccountType.RECEIVABLE, isGroup: false, isActive: true, isFrozen: false },
    { id: 'group', code: '1100', name: 'Current Assets', rootType: GlRootType.ASSET, accountType: null, isGroup: true, isActive: true, isFrozen: false },
  ];
  function setup(existing: unknown = null, books: { status: string; booksStartDate: Date | null } | null = null) {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      accountingSettings: { findUnique: jest.fn().mockResolvedValue(books) },
      glVoucher: {
        findUnique: jest.fn().mockResolvedValue(existing),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => ({ id: where.id, entries: [] })),
      },
      glEntry: { createMany: jest.fn().mockResolvedValue({ count: 2 }) },
      glAccount: { findMany: jest.fn().mockResolvedValue(accounts) },
    };
    return { service: new LedgerPostingService(), tx };
  }
  const base = {
    companyId: 'co-1',
    voucherType: GlVoucherType.JOURNAL,
    sourceType: 'JOURNAL_ENTRY',
    sourceId: '00000000-0000-0000-0000-000000000001',
    sourceEvent: 'POST',
    postingDate: new Date('2026-11-14'),
  };

  it('takes the books lock in shared mode, inserts the voucher, then its lines', async () => {
    const { service, tx } = setup();
    const result = await service.post(tx as never, { ...base, lines: [{ accountId: 'cash', debit: 50 }, { accountId: 'sales', credit: 50, shopId: 's1' }] });
    expect(result.replayed).toBe(false);
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(tx.glVoucher.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
    const entries = tx.glEntry.createMany.mock.calls[0][0].data;
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({ accountId: 'sales', credit: D(50), shopId: 's1' });
  });

  it('refuses a date before the books start once they are active, and allows it while they are being set up', async () => {
    const lines = [{ accountId: 'cash', debit: 50 }, { accountId: 'sales', credit: 50, shopId: 's1' }];
    const active = setup(null, { status: 'ACTIVE', booksStartDate: new Date('2026-11-15') });
    await expect(active.service.post(active.tx as never, { ...base, lines })).rejects.toThrow('The books start on 2026-11-15');
    expect(active.tx.glVoucher.createMany).not.toHaveBeenCalled();
    const onStart = setup(null, { status: 'ACTIVE', booksStartDate: new Date('2026-11-14') });
    await expect(onStart.service.post(onStart.tx as never, { ...base, lines })).resolves.toMatchObject({ replayed: false });
    const settingUp = setup(null, { status: 'SETTING_UP', booksStartDate: null });
    await expect(settingUp.service.post(settingUp.tx as never, { ...base, lines })).resolves.toMatchObject({ replayed: false });
  });

  it('returns the voucher already posted for the same event, posting nothing', async () => {
    const posted = { id: 'v-old', entries: [] };
    const { service, tx } = setup(posted);
    const result = await service.post(tx as never, { ...base, lines: [{ accountId: 'cash', debit: 50 }, { accountId: 'sales', credit: 50, shopId: 's1' }] });
    expect(result).toEqual({ voucher: posted, replayed: true });
    expect(tx.glVoucher.createMany).not.toHaveBeenCalled();
  });

  it('refuses a group account, an income line without a shop, and a receivable line without a customer', async () => {
    const { service, tx } = setup();
    await expect(service.post(tx as never, { ...base, lines: [{ accountId: 'group', debit: 1 }, { accountId: 'cash', credit: 1 }] })).rejects.toThrow(/is a group/);
    await expect(service.post(tx as never, { ...base, lines: [{ accountId: 'cash', debit: 1 }, { accountId: 'sales', credit: 1 }] })).rejects.toThrow(/needs a shop/);
    await expect(
      service.post(tx as never, { ...base, lines: [{ accountId: 'debtors', debit: 1, shopId: 's1' }, { accountId: 'cash', credit: 1 }] }),
    ).rejects.toThrow(/needs a customer/);
    expect(tx.glVoucher.createMany).not.toHaveBeenCalled();
  });
});

describe('toLedgerHttpError', () => {
  it('turns ledger trigger errors into readable HTTP errors and leaves others alone', () => {
    const locked = toLedgerHttpError(new Error('ERROR: ACCOUNTING_PERIOD_NOT_OPEN: Apr 2026 is locked; nothing can be posted in it'));
    expect(locked).toBeInstanceOf(ConflictException);
    expect((locked as ConflictException).getResponse()).toMatchObject({ code: 'ACCOUNTING_PERIOD_NOT_OPEN', message: 'Apr 2026 is locked; nothing can be posted in it' });
    expect(toLedgerHttpError(new Error('ACCOUNTING_VOUCHER_UNBALANCED: voucher x'))).toBeInstanceOf(BadRequestException);
    const other = new Error('boom');
    expect(toLedgerHttpError(other)).toBe(other);
  });
});
