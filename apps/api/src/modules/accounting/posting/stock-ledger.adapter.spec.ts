import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma, TransactionType } from '@prisma/client';
import type { LedgerPort } from '../../../common/ledger-port/ledger-port';
import { DocumentVoucherService } from './document-voucher.service';
import { StockLedgerAdapter } from './stock-ledger.adapter';

const D = (v: string | number) => new Prisma.Decimal(v);
const SHOP = 'shop-1';
const DAY = new Date('2026-12-09T00:00:00.000Z');

/** A transaction client with just what the voucher service and the adapter read. */
function setup(booksActive: boolean, extra: { valuationAccount?: { id: string } | null } = {}) {
  const tx = {
    shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'co-1' }) },
    accountingSettings: { findUnique: jest.fn().mockResolvedValue({ status: booksActive ? 'ACTIVE' : 'DRAFT' }) },
    glAccount: {
      findMany: jest.fn(async ({ where }: { where: { templateKey: { in: string[] } } }) => where.templateKey.in.map((key) => ({ id: `acc-${key}`, templateKey: key }))),
      findFirst: jest.fn().mockResolvedValue(extra.valuationAccount === undefined ? { id: 'acc-valuation' } : extra.valuationAccount),
    },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    taxTemplate: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const ledger = { post: jest.fn().mockResolvedValue({ voucher: { id: 'v1' }, replayed: false }) };
  const adapter = new StockLedgerAdapter(new DocumentVoucherService(ledger as never));
  return { tx, ledger, adapter };
}

/** One of every fact, the way the stock services announce them. */
function everyFact(adapter: LedgerPort, tx: never) {
  const base = { shopId: SHOP, userId: 'user-1' };
  const pricing = { reverseCharge: false, taxableValue: D(100), totalValue: D(118), totalCgst: D(9), totalSgst: D(9), totalIgst: D(0), totalCess: D(0), items: [] };
  return [
    () => adapter.onStockReceived(tx, { ...base, goodsReceiptId: 'g', grNumber: 'GR-1', grDate: DAY, supplierName: 'Acme', stockValue: D(10) }),
    () => adapter.onStockIssued(tx, { ...base, issueId: 'i', giNumber: 'GI-1', giDate: DAY, issueType: 'Sales Order', issuedValue: D(10) }),
    () => adapter.onStockTransferred(tx, { fromShopId: SHOP, toShopId: 'shop-2', userId: 'user-1', transferId: 't', transferNumber: 'ST-1', transferDate: DAY, valueOut: D(10), valueIn: D(10) }),
    () => adapter.onStockCounted(tx, { ...base, sessionId: 's', sessionNumber: 'SC-1', netValue: D(5) }),
    () => adapter.onStockWrittenOff(tx, { ...base, kind: 'DAMAGED_STOCK', damageId: 'd', damageNumber: 'DMG-1', damageDate: DAY, reason: null, value: D(10) }),
    () => adapter.onStockWrittenOff(tx, { ...base, kind: 'LOT_SCRAP', lotId: 'l', lotNumber: 'L-1', reason: undefined, value: D(10) }),
    () => adapter.onStockAdjusted(tx, { ...base, kind: 'OPENING_STOCK', movementId: 'm', reference: 'OPEN-1', remarks: 'Opening', value: D(10) }),
    () => adapter.onCostOfSale(tx, { ...base, kind: 'POS_SALE', orderId: 'o', soNumber: 'SO-1', cost: D(10) }),
    () => adapter.onLandedCostPosted(tx, { ...base, companyId: 'co-1', voucherId: 'lc', voucherNumber: 'LC-1', voucherDate: DAY, stockValue: D(9), costOfSalesValue: D(1), charges: [{ accountId: null, amount: D(10), description: 'Freight' }] }),
    () => adapter.onStockRevalued(tx, { ...base, requestId: 'r', reference: 'REPOST-1', postingDate: DAY, fromDate: DAY, queuedAt: DAY, difference: D(3), shares: [{ transactionType: TransactionType.DAMAGE, share: D(1), movedAt: DAY }] }),
    () => adapter.onCustomerReturnReceived(tx, { ...base, returnId: 'cr', returnNumber: 'CRN-1', returnDate: DAY, returnedValue: D(10), writtenOffValue: D(0) }),
    () => adapter.onSupplierReturnShipped(tx, { ...base, returnId: 'sr', returnNumber: 'SRT-1', returnDate: DAY, supplierId: 'sup', supplierName: 'Acme', stockValue: D(100), pricing, taxTemplateId: 'tpl-1' }),
  ];
}

describe('StockLedgerAdapter', () => {
  it('keeps profit out of a revaluation asked for before the books went live', async () => {
    const { tx, ledger, adapter } = setup(true);
    const liveSince = new Date('2026-12-09T10:00:00.000Z');
    const before = new Date('2026-12-09T09:00:00.000Z');
    const after = new Date('2026-12-09T11:00:00.000Z');
    tx.accountingSettings.findUnique.mockResolvedValue({ status: 'ACTIVE', activatedAt: liveSince });
    const fact = { shopId: SHOP, userId: null, requestId: 'r', reference: 'REPOST-1', postingDate: DAY, fromDate: DAY, difference: D(-25), shares: [
      { transactionType: TransactionType.GOODS_ISSUE, share: D(-20), movedAt: before },
      { transactionType: TransactionType.DAMAGE, share: D(-5), movedAt: after },
    ] };
    const posted = async (queuedAt: Date) => {
      ledger.post.mockClear();
      await adapter.onStockRevalued(tx as never, { ...fact, queuedAt });
      const lines = ledger.post.mock.calls[0][1].lines as { accountId: string; debit?: Prisma.Decimal; credit?: Prisma.Decimal }[];
      return Object.fromEntries(lines.map((l) => [l.accountId, (l.debit ?? l.credit!.neg()).toString()]));
    };

    // Stock still moves in full; only what moved after go-live is charged to its own account.
    expect(await posted(before)).toEqual({ 'acc-stock_in_hand': '-25', 'acc-stock_damage': '5', 'acc-temporary_opening': '20' });
    // Asked for while the books were live: as always.
    expect(await posted(after)).toEqual({ 'acc-stock_in_hand': '-25', 'acc-cost_of_goods_sold': '20', 'acc-stock_damage': '5' });
  });

  it('does nothing for a company whose books are not active, and reads nothing for lines it will not post', async () => {
    const { tx, ledger, adapter } = setup(false);
    const facts = everyFact(adapter, tx as never);
    expect(facts).toHaveLength(12); // the eleven port methods; written-off has two kinds
    for (const announce of facts) await announce();

    expect(ledger.post).not.toHaveBeenCalled();
    // The lines are built lazily: no account lookup, no valuation fallback, no tax template read.
    expect(tx.glAccount.findMany).not.toHaveBeenCalled();
    expect(tx.glAccount.findFirst).not.toHaveBeenCalled();
    expect(tx.taxTemplate.findUnique).not.toHaveBeenCalled();
  });

  it('posts one voucher per announcement, in the same transaction client, when the books are active', async () => {
    const { tx, ledger, adapter } = setup(true);
    for (const announce of everyFact(adapter, tx as never)) await announce();

    expect(ledger.post).toHaveBeenCalledTimes(12);
    for (const [client] of ledger.post.mock.calls) expect(client).toBe(tx);
    expect(ledger.post.mock.calls.map(([, input]) => `${input.sourceType}:${input.sourceEvent}`)).toEqual([
      'GOODS_RECEIPT:POST',
      'GOODS_ISSUE:POST',
      'STOCK_TRANSFER:POST',
      'STOCKTAKE:POST',
      'DAMAGED_STOCK:POST',
      'INVENTORY_LOT:SCRAP',
      'STOCK_MOVEMENT:OPENING_STOCK',
      'POS_SALE:COST_OF_SALES',
      'LANDED_COST:POST',
      'STOCK_REPOST:POST',
      'CUSTOMER_RETURN:POST',
      'SUPPLIER_RETURN:POST',
    ]);
  });

  it('does not catch a refusal: a closed period reaches the caller, so its stock document rolls back', async () => {
    const { tx, ledger, adapter } = setup(true);
    ledger.post.mockRejectedValueOnce(new Error('ACCOUNTING_PERIOD_NOT_OPEN: the period is closed'));
    await expect(adapter.onStockReceived(tx as never, { shopId: SHOP, userId: 'u', goodsReceiptId: 'g', grNumber: 'GR-1', grDate: DAY, supplierName: 'Acme', stockValue: D(10) })).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses a landed cost charge with no account when the company has no valuation account', async () => {
    const { tx, ledger, adapter } = setup(true, { valuationAccount: null });
    await expect(
      adapter.onLandedCostPosted(tx as never, { shopId: SHOP, companyId: 'co-1', userId: 'u', voucherId: 'lc', voucherNumber: 'LC-1', voucherDate: DAY, stockValue: D(9), costOfSalesValue: D(1), charges: [{ accountId: null, amount: D(10), description: 'Freight' }] }),
    ).rejects.toThrow(new BadRequestException('Choose the account each charge is credited to (there is no Expenses Included In Valuation account)'));
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it('credits a landed cost charge with no account to the valuation account', async () => {
    const { tx, ledger, adapter } = setup(true);
    await adapter.onLandedCostPosted(tx as never, { shopId: SHOP, companyId: 'co-1', userId: 'u', voucherId: 'lc', voucherNumber: 'LC-1', voucherDate: DAY, stockValue: D(9), costOfSalesValue: D(1), charges: [{ accountId: null, amount: D(10), description: 'Freight' }] });
    expect(tx.glAccount.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ companyId: 'co-1', accountType: 'EXPENSES_INCLUDED_IN_VALUATION' }) }));
    const lines = ledger.post.mock.calls[0][1].lines as { accountId: string; credit?: Prisma.Decimal }[];
    expect(lines.find((l) => l.accountId === 'acc-valuation')?.credit?.toString()).toBe('10');
  });
});
