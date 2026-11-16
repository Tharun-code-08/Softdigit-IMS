import { Prisma } from '@prisma/client';
import { goodsIssueAccount, netLines, DocumentVoucherService } from './document-voucher.service';

const D = (v: number | string) => new Prisma.Decimal(v);

function setup(books: { status: string } | null, accounts = [
  { id: 'acc-stock', templateKey: 'stock_in_hand' },
  { id: 'acc-grnb', templateKey: 'stock_received_not_billed' },
]) {
  const tx = {
    shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1' }) },
    accountingSettings: { findUnique: jest.fn().mockResolvedValue(books) },
    glAccount: { findMany: jest.fn().mockResolvedValue(accounts) },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
  };
  const ledger = { post: jest.fn().mockResolvedValue({ voucher: { id: 'v1' }, replayed: false }) };
  return { tx, ledger, service: new DocumentVoucherService(ledger as never) };
}

const receipt = (amount: number) => ({
  shopId: 's1',
  sourceType: 'GOODS_RECEIPT',
  sourceId: '00000000-0000-0000-0000-000000000001',
  sourceEvent: 'POST',
  postingDate: new Date('2026-11-14'),
  reference: 'GR-1',
  lines: [
    { key: 'stock_in_hand' as const, shopId: 's1', amount: D(amount) },
    { key: 'stock_received_not_billed' as const, shopId: 's1', amount: D(-amount) },
  ],
});

describe('DocumentVoucherService', () => {
  describe('reverseOrMirror', () => {
    const undo = { shopId: 's1', sourceType: 'SUPPLIER_PAYMENT', sourceId: 'p1', originalEvent: 'POST', event: 'REVERSE', reference: 'PAY-1', lines: receipt(200).lines };
    const withVouchers = (original: { id: string } | null, reposted: { id: string } | null) => {
      const ctx = setup({ status: 'ACTIVE' });
      const tx = { ...ctx.tx, glVoucher: { findUnique: jest.fn().mockResolvedValue(original), findFirst: jest.fn().mockResolvedValue(reposted) } };
      const ledger = { ...ctx.ledger, reverse: jest.fn().mockResolvedValue({ voucher: { id: 'rev' }, replayed: false }) };
      return { tx, ledger, service: new DocumentVoucherService(ledger as never) };
    };

    it('reverses the original voucher when it was never reposted', async () => {
      const { tx, ledger, service } = withVouchers({ id: 'orig' }, null);
      expect(await service.reverseOrMirror(tx as never, undo)).toEqual({ voucherId: 'rev', replayed: false });
      expect(ledger.reverse).toHaveBeenCalledWith(tx, expect.objectContaining({ voucherId: 'orig' }));
    });

    it('reverses the latest repost that stands, not the original it replaced (8.2b)', async () => {
      const { tx, ledger, service } = withVouchers({ id: 'orig' }, { id: 'repost-2' });
      await service.reverseOrMirror(tx as never, undo);
      expect(tx.glVoucher.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ sourceEvent: { startsWith: 'REPOST:' }, reversesVoucherId: null, reversal: { is: null } }), orderBy: { createdAt: 'desc' } }),
      );
      expect(ledger.reverse).toHaveBeenCalledWith(tx, expect.objectContaining({ voucherId: 'repost-2' }));
    });

    it('posts the mirror of the lines for a document from before the books', async () => {
      const { tx, ledger, service } = withVouchers(null, null);
      await service.reverseOrMirror(tx as never, undo);
      expect(ledger.reverse).not.toHaveBeenCalled();
      expect(ledger.post).toHaveBeenCalledWith(tx, expect.objectContaining({ sourceEvent: 'REVERSE', lines: [expect.objectContaining({ credit: D(200) }), expect.objectContaining({ debit: D(200) })] }));
    });
  });

  it('posts nothing while the books are not active', async () => {
    for (const books of [null, { status: 'SETTING_UP' }]) {
      const { tx, ledger, service } = setup(books);
      expect(await service.post(tx as never, receipt(300))).toBeNull();
      expect(ledger.post).not.toHaveBeenCalled();
    }
  });

  it('posts debits and credits to the resolved accounts with each line’s shop', async () => {
    const { tx, ledger, service } = setup({ status: 'ACTIVE' });
    expect(await service.post(tx as never, receipt(300))).toEqual({ voucherId: 'v1', replayed: false });
    expect(ledger.post).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        companyId: 'co-1',
        voucherType: 'SYSTEM',
        sourceType: 'GOODS_RECEIPT',
        lines: [
          expect.objectContaining({ accountId: 'acc-stock', shopId: 's1', debit: D(300) }),
          expect.objectContaining({ accountId: 'acc-grnb', shopId: 's1', credit: D(300) }),
        ],
      }),
    );
  });

  it('posts nothing for a zero-value document, and refuses one that does not balance', async () => {
    const { tx, ledger, service } = setup({ status: 'ACTIVE' });
    expect(await service.post(tx as never, receipt(0))).toBeNull();
    expect(ledger.post).not.toHaveBeenCalled();
    const lopsided = { ...receipt(300), lines: [receipt(300).lines[0]] };
    await expect(service.post(tx as never, lopsided)).rejects.toThrow('does not balance');
  });

  it('refuses when a default account is missing from the chart', async () => {
    const { tx, service } = setup({ status: 'ACTIVE' }, [{ id: 'acc-stock', templateKey: 'stock_in_hand' }]);
    await expect(service.post(tx as never, receipt(300))).rejects.toThrow('stock_received_not_billed');
  });

  it('turns a ledger refusal (locked period) into an HTTP conflict', async () => {
    const { tx, ledger, service } = setup({ status: 'ACTIVE' });
    ledger.post.mockRejectedValue(new Error('ACCOUNTING_PERIOD_NOT_OPEN: Nov 2026 is locked'));
    await expect(service.post(tx as never, receipt(300))).rejects.toMatchObject({ status: 409 });
  });

  it('nets lines per account and shop', () => {
    expect(
      netLines([
        { key: 'stock_in_hand', shopId: 's1', amount: D(30) },
        { key: 'stock_in_hand', shopId: 's1', amount: D(-10) },
        { key: 'stock_adjustment', shopId: 's1', amount: D(-30) },
        { key: 'stock_adjustment', shopId: 's1', amount: D(10) },
        { key: 'stock_in_hand', shopId: 's2', amount: D(0) },
      ]).map((l) => [l.key, l.shopId, l.amount.toFixed(2)]),
    ).toEqual([
      ['stock_in_hand', 's1', '20.00'],
      ['stock_adjustment', 's1', '-20.00'],
    ]);
  });

  it('charges a goods issue by its type', () => {
    expect(goodsIssueAccount('Sales Order')).toBe('cost_of_goods_sold');
    expect(goodsIssueAccount(' damage ')).toBe('stock_damage');
    expect(goodsIssueAccount('Production')).toBe('stock_adjustment');
    expect(goodsIssueAccount(null)).toBe('stock_adjustment');
  });
});
