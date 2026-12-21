import { GlPartyType, Prisma, TransactionType } from '@prisma/client';
import { supplierReturnVoucherLines } from '../../supplier-bills/supplier-return-lines';
import { goodsIssueAccount, type VoucherInput, type VoucherLine } from './document-voucher.service';
import {
  costOfSaleVoucher,
  customerReturnReceivedVoucher,
  landedCostPostedVoucher,
  repostAccount,
  stockAdjustedVoucher,
  stockCountedVoucher,
  stockIssuedVoucher,
  stockIssueReturnedVoucher,
  stockReceivedVoucher,
  stockRevaluedVoucher,
  stockTransferredVoucher,
  stockWrittenOffVoucher,
  supplierReturnShippedVoucher,
} from './stock-voucher-lines';

/**
 * Parity: every stock fact posts exactly what the stock services posted inline before the ledger port existed.
 * The `old*` functions below are those inline `DocumentVoucherService.post` inputs, frozen from the services as they
 * were (goods-receipts, goods-issues, ... pos). They are the oracle; do not "tidy" them to match a change. The whole
 * input is compared, not just the lines: `(sourceType, sourceId, sourceEvent)` is the voucher's identity (replays,
 * reversals, reposts and the ledger-health check find it by that), and an omitted `postingDate` means "today".
 */

const D = (v: string | number) => new Prisma.Decimal(v);
const SHOP = 'shop-1';
const OTHER_SHOP = 'shop-2';
const USER = 'user-1';
const DAY = new Date('2026-12-09T00:00:00.000Z');

/** A voucher input with its lines resolved and its amounts as text, so two inputs compare by what they would post. */
async function plain(input: VoucherInput) {
  const lines = typeof input.lines === 'function' ? await input.lines() : input.lines;
  return { ...input, lines: lines.map((l) => ({ ...l, amount: l.amount.toString() })) };
}

describe('stock voucher parity with the inline postings it replaces', () => {
  describe('goods receipt', () => {
    const old = (stockValue: Prisma.Decimal): VoucherInput => ({
      shopId: SHOP,
      sourceType: 'GOODS_RECEIPT',
      sourceId: 'gr-1',
      sourceEvent: 'POST',
      postingDate: DAY,
      reference: 'GR-0001',
      description: 'Goods receipt GR-0001 from Acme Traders',
      createdById: USER,
      lines: [
        { key: 'stock_in_hand', shopId: SHOP, amount: stockValue },
        { key: 'stock_received_not_billed', shopId: SHOP, amount: stockValue.neg() },
      ],
    });
    it.each([['1234.56'], ['0']])('is the same for a receipt worth %s', async (value) => {
      const fact = { shopId: SHOP, userId: USER, goodsReceiptId: 'gr-1', grNumber: 'GR-0001', grDate: DAY, supplierName: 'Acme Traders', stockValue: D(value) };
      expect(await plain(stockReceivedVoucher(fact))).toStrictEqual(await plain(old(D(value))));
    });
  });

  describe('goods issue', () => {
    const old = (issueType: string | null, issuedValue: Prisma.Decimal): VoucherInput => ({
      shopId: SHOP,
      sourceType: 'GOODS_ISSUE',
      sourceId: 'gi-1',
      sourceEvent: 'POST',
      postingDate: DAY,
      reference: 'GI-0001',
      description: `Goods issue GI-0001 (${issueType})`,
      createdById: USER,
      lines: [
        { key: goodsIssueAccount(issueType), shopId: SHOP, amount: issuedValue },
        { key: 'stock_in_hand', shopId: SHOP, amount: issuedValue.neg() },
      ],
    });
    it.each([['Sales Order', 'cost_of_goods_sold'], ['damage', 'stock_damage'], ['Production', 'stock_adjustment'], [null, 'stock_adjustment']])(
      'charges an issue of type %s to the same account',
      async (issueType, account) => {
        const fact = { shopId: SHOP, userId: USER, issueId: 'gi-1', giNumber: 'GI-0001', giDate: DAY, issueType, issuedValue: D('48.2') };
        const posted = await plain(stockIssuedVoucher(fact));
        expect(posted).toStrictEqual(await plain(old(issueType, D('48.2'))));
        expect(posted.lines[0].key).toBe(account);
      },
    );
  });

  describe('stock transfer', () => {
    const old = (valueIn: Prisma.Decimal, valueOut: Prisma.Decimal): VoucherInput => ({
      shopId: SHOP,
      sourceType: 'STOCK_TRANSFER',
      sourceId: 'st-1',
      sourceEvent: 'POST',
      postingDate: DAY,
      reference: 'ST-0001',
      description: 'Stock transfer ST-0001',
      createdById: USER,
      lines: [
        { key: 'stock_in_hand', shopId: OTHER_SHOP, amount: valueIn },
        { key: 'stock_in_hand', shopId: SHOP, amount: valueOut.neg() },
        { key: 'stock_adjustment', shopId: OTHER_SHOP, amount: valueOut.sub(valueIn) },
      ],
    });
    it.each([
      ['equal sides', '100.00', '100.00'],
      ['a rounding paisa lost on arrival', '100.00', '99.99'],
      ['a rounding paisa gained on arrival', '99.99', '100.00'],
    ])('is the same with %s', async (_label, out, inn) => {
      const fact = { fromShopId: SHOP, toShopId: OTHER_SHOP, userId: USER, transferId: 'st-1', transferNumber: 'ST-0001', transferDate: DAY, valueOut: D(out), valueIn: D(inn) };
      expect(await plain(stockTransferredVoucher(fact))).toStrictEqual(await plain(old(D(inn), D(out))));
    });
  });

  describe('stocktake', () => {
    const old = (netValue: Prisma.Decimal): VoucherInput => ({
      shopId: SHOP,
      sourceType: 'STOCKTAKE',
      sourceId: 'sc-1',
      sourceEvent: 'POST',
      reference: 'ST-2026-001',
      description: 'Stocktake ST-2026-001 variances',
      createdById: USER,
      lines: [
        { key: 'stock_in_hand', shopId: SHOP, amount: netValue },
        { key: 'stock_adjustment', shopId: SHOP, amount: netValue.neg() },
      ],
    });
    it.each([['a net surplus', '75.5'], ['a net shortfall', '-75.5'], ['no net change', '0']])('is the same for %s', async (_label, net) => {
      const fact = { shopId: SHOP, userId: USER, sessionId: 'sc-1', sessionNumber: 'ST-2026-001', netValue: D(net) };
      const posted = stockCountedVoucher(fact);
      expect(await plain(posted)).toStrictEqual(await plain(old(D(net))));
      // Counted today in the company's calendar: no posting date.
      expect('postingDate' in posted).toBe(false);
    });
  });

  describe('damaged stock and lot scrap', () => {
    const lines = (value: Prisma.Decimal): VoucherLine[] => [
      { key: 'stock_damage', shopId: SHOP, amount: value },
      { key: 'stock_in_hand', shopId: SHOP, amount: value.neg() },
    ];
    const oldDamaged = (reason: string | null, value: Prisma.Decimal): VoucherInput => ({
      shopId: SHOP,
      sourceType: 'DAMAGED_STOCK',
      sourceId: 'dm-1',
      sourceEvent: 'POST',
      postingDate: DAY,
      reference: 'DMG-00001',
      description: `Damaged stock DMG-00001${reason ? `: ${reason}` : ''}`.slice(0, 500),
      createdById: USER,
      lines: lines(value),
    });
    const oldScrap = (reason: string | undefined, value: Prisma.Decimal): VoucherInput => ({
      shopId: SHOP,
      sourceType: 'INVENTORY_LOT',
      sourceId: 'lot-1',
      sourceEvent: 'SCRAP',
      reference: 'LOT-SCRAP:L-77',
      description: `Lot L-77 scrapped${reason ? `: ${reason}` : ''}`.slice(0, 500),
      createdById: USER,
      lines: lines(value),
    });
    it.each([['dropped in transit'], [null], ['x'.repeat(900)]])('damaged stock is the same with reason %j', async (reason) => {
      const fact = { kind: 'DAMAGED_STOCK' as const, shopId: SHOP, userId: USER, damageId: 'dm-1', damageNumber: 'DMG-00001', damageDate: DAY, reason, value: D('31.25') };
      const posted = await plain(stockWrittenOffVoucher(fact));
      expect(posted).toStrictEqual(await plain(oldDamaged(reason, D('31.25'))));
      expect((posted.description ?? '').length).toBeLessThanOrEqual(500);
    });
    it.each([['expired'], [undefined], ['y'.repeat(900)]])('a scrapped lot is the same with reason %j', async (reason) => {
      const fact = { kind: 'LOT_SCRAP' as const, shopId: SHOP, userId: USER, lotId: 'lot-1', lotNumber: 'L-77', reason, value: D('31.25') };
      const input = stockWrittenOffVoucher(fact);
      const posted = await plain(input);
      expect(posted).toStrictEqual(await plain(oldScrap(reason, D('31.25'))));
      expect((posted.description ?? '').length).toBeLessThanOrEqual(500);
      // Scrapped today in the company's calendar: no posting date.
      expect('postingDate' in input).toBe(false);
    });
  });

  describe('stock adjusted outside a receipt or issue', () => {
    const lines = (signed: Prisma.Decimal): VoucherLine[] => [
      { key: 'stock_in_hand', shopId: SHOP, amount: signed },
      { key: 'stock_adjustment', shopId: SHOP, amount: signed.neg() },
    ];
    it.each([['stock up', '40'], ['stock down', '-40']])('a bulk sync is the same with %s', async (_label, value) => {
      const old: VoucherInput = {
        shopId: SHOP,
        sourceType: 'STOCK_MOVEMENT',
        sourceId: 'mv-1',
        sourceEvent: 'BULK_SYNC',
        reference: 'BULK-SYNC-P1-12345678-1',
        description: 'Bulk import stock sync for P1',
        createdById: USER,
        lines: lines(D(value)),
      };
      const fact = { kind: 'BULK_SYNC' as const, shopId: SHOP, userId: USER, movementId: 'mv-1', reference: 'BULK-SYNC-P1-12345678-1', productCode: 'P1', value: D(value) };
      const input = stockAdjustedVoucher(fact);
      expect(await plain(input)).toStrictEqual(await plain(old));
      expect('postingDate' in input).toBe(false);
    });
    it('opening stock is the same', async () => {
      const old: VoucherInput = {
        shopId: SHOP,
        sourceType: 'STOCK_MOVEMENT',
        sourceId: 'mv-2',
        sourceEvent: 'OPENING_STOCK',
        reference: 'OPENING-P1',
        description: 'Opening stock on product creation',
        createdById: USER,
        lines: lines(D('250.5')),
      };
      const fact = { kind: 'OPENING_STOCK' as const, shopId: SHOP, userId: USER, movementId: 'mv-2', reference: 'OPENING-P1', remarks: 'Opening stock on product creation', value: D('250.5') };
      expect(await plain(stockAdjustedVoucher(fact))).toStrictEqual(await plain(old));
    });
  });

  describe('cost of sales', () => {
    const lines = (cost: Prisma.Decimal): VoucherLine[] => [
      { key: 'cost_of_goods_sold', shopId: SHOP, amount: cost },
      { key: 'stock_in_hand', shopId: SHOP, amount: cost.neg() },
    ];
    it('a sales-order shipment is the same, keyed by its stock ledger row', async () => {
      const old: VoucherInput = {
        shopId: SHOP,
        sourceType: 'SALES_ORDER_SHIPMENT',
        sourceId: 'mv-9',
        sourceEvent: 'POST',
        reference: 'SO-0042',
        description: 'Cost of goods shipped on SO-0042',
        createdById: USER,
        lines: lines(D('310.4')),
      };
      const fact = { kind: 'SALES_ORDER_SHIPMENT' as const, shopId: SHOP, userId: USER, movementId: 'mv-9', soNumber: 'SO-0042', cost: D('310.4') };
      expect(await plain(costOfSaleVoucher(fact))).toStrictEqual(await plain(old));
    });
    it('a counter sale is the same, with its own event', async () => {
      const old: VoucherInput = {
        shopId: SHOP,
        sourceType: 'POS_SALE',
        sourceId: 'order-5',
        sourceEvent: 'COST_OF_SALES',
        reference: 'SO-0099',
        description: 'Cost of POS sale SO-0099',
        createdById: USER,
        lines: lines(D('0')),
      };
      const fact = { kind: 'POS_SALE' as const, shopId: SHOP, userId: USER, orderId: 'order-5', soNumber: 'SO-0099', cost: D('0') };
      expect(await plain(costOfSaleVoucher(fact))).toStrictEqual(await plain(old));
    });
  });

  describe('landed cost', () => {
    type Charge = { accountId: string | null; amount: Prisma.Decimal; description: string };
    /** The callback the landed cost service passed, with the valuation-account lookup it ran when a charge had no account. */
    const old = (stock: Prisma.Decimal, cogs: Prisma.Decimal, charges: Charge[], valuationAccount: () => Promise<string>): VoucherInput => ({
      shopId: SHOP,
      sourceType: 'LANDED_COST',
      sourceId: 'lc-1',
      sourceEvent: 'POST',
      postingDate: DAY,
      reference: 'LC-0001',
      description: 'Landed cost LC-0001',
      createdById: USER,
      lines: async () => {
        const fallback = charges.some((c) => !c.accountId) ? await valuationAccount() : null;
        const out: VoucherLine[] = [
          { key: 'stock_in_hand', shopId: SHOP, amount: stock },
          { key: 'cost_of_goods_sold', shopId: SHOP, amount: cogs },
        ];
        for (const c of charges) out.push({ accountId: c.accountId ?? fallback!, shopId: SHOP, amount: new Prisma.Decimal(c.amount).neg(), remarks: c.description });
        return out;
      },
    });
    const fact = (charges: Charge[]) => ({
      shopId: SHOP,
      companyId: 'co-1',
      userId: USER,
      voucherId: 'lc-1',
      voucherNumber: 'LC-0001',
      voucherDate: DAY,
      stockValue: D('90'),
      costOfSalesValue: D('10'),
      charges,
    });

    it('credits each charge to its own account', async () => {
      const charges = [
        { accountId: 'acc-freight', amount: D('60'), description: 'Freight' },
        { accountId: 'acc-duty', amount: D('40'), description: 'Duty' },
      ];
      const lookup = jest.fn().mockResolvedValue('acc-valuation');
      expect(await plain(landedCostPostedVoucher(fact(charges), lookup))).toStrictEqual(await plain(old(D('90'), D('10'), charges, lookup)));
      // No charge lacks an account, so the fallback is never looked up.
      expect(lookup).not.toHaveBeenCalled();
    });

    it('credits a charge with no account to the valuation account, looked up once', async () => {
      const charges = [
        { accountId: null, amount: D('60'), description: 'Freight' },
        { accountId: 'acc-duty', amount: D('40'), description: 'Duty' },
        { accountId: null, amount: D('0.5'), description: 'Handling' },
      ];
      const lookup = jest.fn().mockResolvedValue('acc-valuation');
      const posted = await plain(landedCostPostedVoucher(fact(charges), lookup));
      expect(posted).toStrictEqual(await plain(old(D('90'), D('10'), charges, lookup)));
      expect(posted.lines.map((l) => l.accountId)).toEqual([undefined, undefined, 'acc-valuation', 'acc-duty', 'acc-valuation']);
      // One lookup per build (the old one above and the new one), however many charges lack an account.
      expect(lookup).toHaveBeenCalledTimes(2);
    });

    it('does not look the fallback up until the lines are asked for (books not active)', () => {
      const lookup = jest.fn();
      landedCostPostedVoucher(fact([{ accountId: null, amount: D('1'), description: 'Freight' }]), lookup);
      expect(lookup).not.toHaveBeenCalled();
    });

    it('refuses as before when the company has no valuation account', async () => {
      const charges = [{ accountId: null, amount: D('100'), description: 'Freight' }];
      const refuse = () => Promise.reject(new Error('no valuation account'));
      await expect(plain(old(D('90'), D('10'), charges, refuse))).rejects.toThrow('no valuation account');
      await expect(plain(landedCostPostedVoucher(fact(charges), refuse))).rejects.toThrow('no valuation account');
    });
  });

  describe('stock revaluation after an earlier-dated movement', () => {
    type Share = { transactionType: TransactionType; share: Prisma.Decimal };
    /** What the repost service built: each outflow's share by account in first-seen order, the rest to cost of goods sold. */
    const old = (difference: Prisma.Decimal, shares: Share[]): VoucherInput => {
      const ZERO = D(0);
      const byAccount = new Map<string, Prisma.Decimal>();
      for (const row of shares) {
        const key = row.transactionType === TransactionType.DAMAGE ? 'stock_damage' : row.transactionType === TransactionType.ADJUSTMENT ? 'stock_adjustment' : 'cost_of_goods_sold';
        byAccount.set(key, (byAccount.get(key) ?? ZERO).add(row.share));
      }
      const shared = [...byAccount.values()].reduce((a, v) => a.add(v), ZERO);
      byAccount.set('cost_of_goods_sold', (byAccount.get('cost_of_goods_sold') ?? ZERO).add(difference.sub(shared)));
      const lines: VoucherLine[] = [{ key: 'stock_in_hand', shopId: SHOP, amount: difference }];
      for (const [key, amount] of byAccount) lines.push({ key: key as VoucherLine['key'], shopId: SHOP, amount: amount.neg() });
      return {
        shopId: SHOP,
        sourceType: 'STOCK_REPOST',
        sourceId: 'rp-1',
        sourceEvent: 'POST',
        postingDate: DAY,
        reference: 'REPOST-ABCDEF12',
        description: 'Stock revalued after a movement dated 2026-12-01',
        createdById: USER,
        lines,
      };
    };
    const fact = (difference: Prisma.Decimal, shares: Share[], userId: string | null = USER) => ({
      shopId: SHOP,
      userId,
      requestId: 'rp-1',
      reference: 'REPOST-ABCDEF12',
      postingDate: DAY,
      fromDate: new Date('2026-12-01T00:00:00.000Z'),
      queuedAt: DAY,
      difference,
      shares: shares.map((s) => ({ ...s, movedAt: DAY })),
    });

    it.each([
      [
        'mixed movement types in a mixed order',
        '12.5',
        [
          { transactionType: TransactionType.DAMAGE, share: D('3') },
          { transactionType: TransactionType.GOODS_ISSUE, share: D('4') },
          { transactionType: TransactionType.ADJUSTMENT, share: D('1.5') },
          { transactionType: TransactionType.GOODS_ISSUE, share: D('2') },
        ],
      ],
      ['one type only, the rest left to cost of goods sold', '-8', [{ transactionType: TransactionType.ADJUSTMENT, share: D('-6') }]],
      ['no shares: all of it to cost of goods sold', '5.25', []],
      ['shares that add up to the difference', '7', [{ transactionType: TransactionType.DAMAGE, share: D('7') }]],
    ])('is the same with %s', async (_label, difference, shares) => {
      expect(await plain(stockRevaluedVoucher(fact(D(difference), shares)))).toStrictEqual(await plain(old(D(difference), shares)));
    });

    it('records no creator for a background repost', async () => {
      const posted = await plain(stockRevaluedVoucher(fact(D('1'), [], null)));
      expect(posted.createdById).toBeNull();
    });

    it('charges each outflow type back to its account', () => {
      expect(repostAccount(TransactionType.DAMAGE)).toBe('stock_damage');
      expect(repostAccount(TransactionType.ADJUSTMENT)).toBe('stock_adjustment');
      expect(repostAccount(TransactionType.GOODS_ISSUE)).toBe('cost_of_goods_sold');
    });
  });

  describe('customer return', () => {
    const old = (returned: Prisma.Decimal, writtenOff: Prisma.Decimal): VoucherInput => ({
      shopId: SHOP,
      sourceType: 'CUSTOMER_RETURN',
      sourceId: 'cr-1',
      sourceEvent: 'POST',
      postingDate: DAY,
      reference: 'CRN-0001',
      description: 'Customer return CRN-0001: stock back at cost',
      createdById: USER,
      lines: [
        { key: 'stock_in_hand', shopId: SHOP, amount: returned },
        { key: 'cost_of_goods_sold', shopId: SHOP, amount: returned.neg() },
        { key: 'stock_damage', shopId: SHOP, amount: writtenOff },
        { key: 'stock_in_hand', shopId: SHOP, amount: writtenOff.neg() },
      ],
    });
    it.each([['with a write-off', '120', '45'], ['with nothing damaged', '120', '0']])('is the same %s', async (_label, returned, writtenOff) => {
      const fact = { shopId: SHOP, userId: USER, returnId: 'cr-1', returnNumber: 'CRN-0001', returnDate: DAY, returnedValue: D(returned), writtenOffValue: D(writtenOff) };
      expect(await plain(customerReturnReceivedVoucher(fact))).toStrictEqual(await plain(old(D(returned), D(writtenOff))));
    });
  });

  describe('supplier return', () => {
    const totals = (overrides: Partial<{ reverseCharge: boolean }> = {}) => ({
      reverseCharge: false,
      taxableValue: D('1000'),
      totalValue: D('1180'),
      totalCgst: D('90'),
      totalSgst: D('90'),
      totalIgst: D('0'),
      totalCess: D('0'),
      ...overrides,
    });
    const rows = [
      { itcEligible: true, cgstAmount: D('50'), sgstAmount: D('50'), igstAmount: D('0'), cessAmount: D('0') },
      { itcEligible: false, cgstAmount: D('40'), sgstAmount: D('40'), igstAmount: D('0'), cessAmount: D('0') },
    ];
    /** What the returns service posted: the supplier's voucher lines, with the bill's tax accounts when it had a template. */
    const old = (supplierId: string | null, priced: ReturnType<typeof totals>, stockValue: Prisma.Decimal, accounts?: Record<string, string>): VoucherInput => ({
      shopId: SHOP,
      sourceType: 'SUPPLIER_RETURN',
      sourceId: 'sr-1',
      sourceEvent: 'POST',
      postingDate: DAY,
      reference: 'SRT-0001',
      description: 'Supplier return SRT-0001 to Acme Traders',
      createdById: USER,
      lines: supplierReturnVoucherLines({ shopId: SHOP, supplierId, ...priced, items: rows }, stockValue, accounts),
    });
    const fact = (supplierId: string | null, pricing: ReturnType<typeof totals>, stockValue: Prisma.Decimal, taxTemplateId: string | null) => ({
      shopId: SHOP,
      userId: USER,
      returnId: 'sr-1',
      returnNumber: 'SRT-0001',
      returnDate: DAY,
      supplierId,
      supplierName: 'Acme Traders',
      stockValue,
      pricing: { ...pricing, items: rows },
      taxTemplateId,
    });

    it('is the same for a registered supplier on the default tax accounts', async () => {
      const posted = await plain(supplierReturnShippedVoucher(fact('sup-1', totals(), D('950'), null), async () => undefined));
      expect(posted).toStrictEqual(await plain(old('sup-1', totals(), D('950'))));
      expect(posted.lines.some((l) => l.partyType === GlPartyType.SUPPLIER && l.partyId === 'sup-1')).toBe(true);
    });

    it("is the same on the bill's tax-template accounts", async () => {
      const accounts = { CGST: 'acc-in-cgst', SGST: 'acc-in-sgst' };
      const taxAccounts = jest.fn().mockResolvedValue(accounts);
      const posted = await plain(supplierReturnShippedVoucher(fact('sup-1', totals(), D('950'), 'tpl-1'), taxAccounts));
      expect(posted).toStrictEqual(await plain(old('sup-1', totals(), D('950'), accounts)));
      expect(posted.lines.some((l) => (l as { accountId?: string }).accountId === 'acc-in-cgst')).toBe(true);
    });

    it('is the same under reverse charge', async () => {
      const rcm = totals({ reverseCharge: true });
      const posted = await plain(supplierReturnShippedVoucher(fact('sup-1', rcm, D('950'), null), async () => undefined));
      expect(posted).toStrictEqual(await plain(old('sup-1', rcm, D('950'))));
      expect(posted.lines.map((l) => l.key)).toEqual(expect.arrayContaining(['input_cgst_rcm', 'output_cgst_rcm']));
    });

    it('is the same with no supplier recorded: it reduces Stock Received But Not Billed', async () => {
      const posted = await plain(supplierReturnShippedVoucher(fact(null, totals(), D('950'), null), async () => undefined));
      expect(posted).toStrictEqual(await plain(old(null, totals(), D('950'))));
      expect(posted.lines.map((l) => l.key)).toEqual(['stock_received_not_billed', 'stock_in_hand', 'purchase_variance']);
    });

    it('does not read the tax template until the lines are asked for (books not active)', () => {
      const taxAccounts = jest.fn();
      supplierReturnShippedVoucher(fact('sup-1', totals(), D('950'), 'tpl-1'), taxAccounts);
      expect(taxAccounts).not.toHaveBeenCalled();
    });
  });

  it('keeps every voucher balanced for a sample of facts', async () => {
    const inputs: VoucherInput[] = [
      stockReceivedVoucher({ shopId: SHOP, userId: USER, goodsReceiptId: 'g', grNumber: 'G', grDate: DAY, supplierName: 's', stockValue: D('10.10') }),
      stockTransferredVoucher({ fromShopId: SHOP, toShopId: OTHER_SHOP, userId: USER, transferId: 't', transferNumber: 'T', transferDate: DAY, valueOut: D('100'), valueIn: D('99.99') }),
      stockCountedVoucher({ shopId: SHOP, userId: USER, sessionId: 's', sessionNumber: 'S', netValue: D('-3.3') }),
      customerReturnReceivedVoucher({ shopId: SHOP, userId: USER, returnId: 'r', returnNumber: 'R', returnDate: DAY, returnedValue: D('9'), writtenOffValue: D('4') }),
      stockIssueReturnedVoucher({ shopId: SHOP, userId: USER, returnId: 'g', returnNumber: 'GIR', returnDate: DAY, returned: [{ issueType: 'Production', value: D('20') }, { issueType: 'Sales Order', value: D('5.5') }], writtenOffValue: D('7.5') }),
    ];
    for (const input of inputs) {
      const lines = typeof input.lines === 'function' ? await input.lines() : input.lines;
      const total = lines.reduce((sum, l) => sum.add(l.amount), D(0));
      expect(total.toString()).toBe('0');
    }
  });

  describe('unused stock returned against goods issues', () => {
    const fact = (over: Partial<Parameters<typeof stockIssueReturnedVoucher>[0]> = {}) => ({ shopId: SHOP, userId: USER, returnId: 'gir-1', returnNumber: 'GIR-00001', returnDate: DAY, returned: [{ issueType: 'Production', value: D('20') }], writtenOffValue: D(0), ...over });

    it('puts the stock back and credits the account each issue was charged to, by issue type', async () => {
      const v = await plain(stockIssueReturnedVoucher(fact({ returned: [{ issueType: 'Production', value: D('20') }, { issueType: 'Sales Order', value: D('5') }, { issueType: 'Damage', value: D('1') }] })));
      expect(v).toMatchObject({ sourceType: 'GOODS_ISSUE_RETURN', sourceId: 'gir-1', sourceEvent: 'POST', reference: 'GIR-00001', postingDate: DAY });
      expect(v.lines).toEqual([
        { key: 'stock_in_hand', shopId: SHOP, amount: '26' },
        { key: goodsIssueAccount('Production'), shopId: SHOP, amount: '-20' },
        { key: goodsIssueAccount('Sales Order'), shopId: SHOP, amount: '-5' },
        { key: goodsIssueAccount('Damage'), shopId: SHOP, amount: '-1' },
        { key: 'stock_damage', shopId: SHOP, amount: '0' },
        { key: 'stock_in_hand', shopId: SHOP, amount: '0' },
      ]);
      expect(v.lines.map((l) => l.key)).toEqual(['stock_in_hand', 'stock_adjustment', 'cost_of_goods_sold', 'stock_damage', 'stock_damage', 'stock_in_hand']);
    });

    it('what came back damaged or expired then leaves to Stock Damage, and the voucher still balances', async () => {
      const v = await stockIssueReturnedVoucher(fact({ writtenOffValue: D('7.5') }));
      const lines = typeof v.lines === 'function' ? await v.lines() : v.lines;
      expect(lines.reduce((sum, l) => sum.add(l.amount), D(0)).toString()).toBe('0');
      expect(lines.filter((l) => l.key === 'stock_damage').map((l) => l.amount.toString())).toEqual(['7.5']);
    });
  });

  describe('the stock leg split by product category', () => {
    /** Two categories mapped, the rest not, like a chart with Finished Goods and Spares under Stock Assets. */
    const resolver = (category: string | null) =>
      Promise.resolve(category === 'Finished Goods' ? 'acc-finished' : category === 'Spares' ? 'acc-spares' : null);
    const cat = (category: string | null, value: Prisma.Decimal) => ({ category, value });
    const catValue = (category: string | null, value: string) => cat(category, D(value));

    it('a receipt posts each mapped category on its own account and the rest on Stock In Hand', async () => {
      const fact = {
        shopId: SHOP, userId: USER, goodsReceiptId: 'gr-1', grNumber: 'GR-0001', grDate: DAY, supplierName: 'Acme', stockValue: D('100.5'),
        byCategory: [catValue('Finished Goods', '60'), catValue('Spares', '39.5'), catValue(null, '1')],
      };
      const posted = await plain(stockReceivedVoucher(fact, resolver));
      expect(posted.lines).toEqual([
        { accountId: 'acc-finished', shopId: SHOP, amount: '60' },
        { accountId: 'acc-spares', shopId: SHOP, amount: '39.5' },
        { key: 'stock_in_hand', shopId: SHOP, amount: '1' },
        { key: 'stock_received_not_billed', shopId: SHOP, amount: '-100.5' },
      ]);
      const total = posted.lines.reduce((sum, l) => sum.add(l.amount), D(0));
      expect(total.toString()).toBe('0');
    });

    it('a rounding paisa between the split and the fact total is folded into the Stock In Hand line', async () => {
      const fact = {
        shopId: SHOP, userId: USER, goodsReceiptId: 'gr-1', grNumber: 'GR-0001', grDate: DAY, supplierName: 'Acme', stockValue: D('100'),
        byCategory: [catValue('Finished Goods', '60.0001'), catValue('Spares', '39.9998')],
      };
      const posted = await plain(stockReceivedVoucher(fact, resolver));
      expect(posted.lines).toEqual([
        { accountId: 'acc-finished', shopId: SHOP, amount: '60.0001' },
        { accountId: 'acc-spares', shopId: SHOP, amount: '39.9998' },
        { key: 'stock_in_hand', shopId: SHOP, amount: '0.0001' },
        { key: 'stock_received_not_billed', shopId: SHOP, amount: '-100' },
      ]);
    });

    it('with nothing mapped it posts the same single Stock In Hand line as before', async () => {
      const fact = {
        shopId: SHOP, userId: USER, goodsReceiptId: 'gr-1', grNumber: 'GR-0001', grDate: DAY, supplierName: 'Acme', stockValue: D('100.5'),
        byCategory: [catValue('Finished Goods', '60'), catValue('Spares', '40.5')],
      };
      const posted = await plain(stockReceivedVoucher(fact));
      expect(posted.lines).toEqual([
        { key: 'stock_in_hand', shopId: SHOP, amount: '100.5' },
        { key: 'stock_received_not_billed', shopId: SHOP, amount: '-100.5' },
      ]);
    });

    it('an issue keeps its charge account whole and credits the stock out by category', async () => {
      const fact = {
        shopId: SHOP, userId: USER, issueId: 'gi-1', giNumber: 'GI-0001', giDate: DAY, issueType: 'Sales Order', issuedValue: D('50'),
        byCategory: [catValue('Finished Goods', '30'), catValue('Spares', '20')],
      };
      const posted = await plain(stockIssuedVoucher(fact, resolver));
      expect(posted.lines).toEqual([
        { key: 'cost_of_goods_sold', shopId: SHOP, amount: '50' },
        { accountId: 'acc-finished', shopId: SHOP, amount: '-30' },
        { accountId: 'acc-spares', shopId: SHOP, amount: '-20' },
      ]);
    });

    it('a revaluation posts the difference to the product category’s account', async () => {
      const fact = {
        shopId: SHOP, userId: USER, requestId: 'rp-1', reference: 'REPOST-1', postingDate: DAY, fromDate: DAY, queuedAt: DAY,
        category: 'Finished Goods', difference: D('3'), shares: [{ transactionType: TransactionType.DAMAGE, share: D('1'), movedAt: DAY }],
      };
      const posted = await plain(stockRevaluedVoucher(fact, 'cost_of_goods_sold', resolver));
      expect(posted.lines).toEqual([
        { accountId: 'acc-finished', shopId: SHOP, amount: '3' },
        { key: 'stock_damage', shopId: SHOP, amount: '-1' },
        { key: 'cost_of_goods_sold', shopId: SHOP, amount: '-2' },
      ]);
    });

    it('does not look the category accounts up until the lines are asked for (books not active)', () => {
      const lookup = jest.fn().mockResolvedValue(null);
      stockReceivedVoucher({ shopId: SHOP, userId: USER, goodsReceiptId: 'g', grNumber: 'G', grDate: DAY, supplierName: 's', stockValue: D('10'), byCategory: [catValue('Finished Goods', '10')] }, lookup);
      expect(lookup).not.toHaveBeenCalled();
    });
  });
});

