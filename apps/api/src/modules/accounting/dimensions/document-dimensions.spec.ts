import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { billVoucherLines } from '../../supplier-bills/supplier-bill-lines';
import { netLines } from '../posting/document-voucher.service';
import { creditNoteLines, invoiceLines } from '../posting/sales-lines';
import { documentDimensions, storedDimensions, tagged } from './dimension-rules';

const D = (n: number) => new Prisma.Decimal(n);
const ZERO = D(0);
const PROJECT = '11111111-1111-4111-8111-111111111111';
const DEPT = '22222222-2222-4222-8222-222222222222';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const P2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OLD = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SALES = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SHOP = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const RENT = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

/** A transaction whose company has Project (P-1, P-2 and an inactive P-0) and Department (Sales). */
const tx = {
  accountingDimension: {
    findMany: jest.fn(async () => [
      {
        id: PROJECT,
        name: 'Project',
        requiredOnPnl: true,
        isActive: true,
        values: [
          { id: P1, code: 'P-1', name: 'Fit-out', isActive: true },
          { id: P2, code: 'P-2', name: 'Launch', isActive: true },
          { id: OLD, code: 'P-0', name: 'Old', isActive: false },
        ],
      },
      { id: DEPT, name: 'Department', requiredOnPnl: false, isActive: true, values: [{ id: SALES, code: 'S', name: 'Sales', isActive: true }] },
    ]),
  },
} as unknown as Prisma.TransactionClient;

describe('dimensions given on a document (slice 10.1b)', () => {
  it('cleans each map, checks its values and asks for none, even of a required dimension', async () => {
    const [header, line1, line2] = await documentDimensions(tx, 'company', [
      { at: 'Dimensions', raw: { [PROJECT.toUpperCase()]: P1 } },
      { at: 'Line 1', raw: { [DEPT]: SALES, [PROJECT]: '' } },
      { at: 'Line 2', raw: undefined },
    ]);
    expect(header).toEqual({ [PROJECT]: P1 });
    expect(line1).toEqual({ [DEPT]: SALES });
    expect(line2).toEqual({});
  });

  it('names where a value is wrong: of another dimension, or no longer in use', async () => {
    await expect(documentDimensions(tx, 'company', [{ at: 'Dimensions', raw: { [DEPT]: P1 } }])).rejects.toThrow('Dimensions: the value given for Department is not one of its values');
    await expect(documentDimensions(tx, 'company', [{ at: 'Dimensions', raw: {} }, { at: 'Line 2', raw: { [PROJECT]: OLD } }])).rejects.toThrow('Line 2: Project "Old" is no longer in use; choose another');
    await expect(documentDimensions(tx, 'company', [{ at: 'Dimensions', raw: 'P-1' }])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reads stored maps leniently and puts later ones over earlier ones', () => {
    expect(storedDimensions(null)).toEqual({});
    expect(storedDimensions({ [PROJECT]: P1, [DEPT]: 5 })).toEqual({ [PROJECT]: P1 });
    expect(tagged({}, null)).toEqual({});
    expect(tagged({ [PROJECT]: P1, [DEPT]: SALES }, { [PROJECT]: P2 })).toEqual({ dimensions: { [PROJECT]: P2, [DEPT]: SALES } });
  });
});

describe('document vouchers with dimensions (slice 10.1b)', () => {
  const gst = { cgst: D(9), sgst: D(9), igst: ZERO, cess: ZERO };

  it("puts an invoice's dimensions on Sales and Deferred Revenue, nowhere else", () => {
    const lines = invoiceLines({ shopId: SHOP, customerId: 'c', totalValue: D(218), dimensions: { [PROJECT]: P1 } }, gst, undefined, [D(50)]);
    const tagged = lines.filter((l) => l.dimensions);
    expect(tagged.map((l) => [l.key, l.amount.toFixed(2)])).toEqual([
      ['sales', '-150.00'],
      ['deferred_revenue', '-50.00'],
    ]);
    expect(tagged.every((l) => l.dimensions![PROJECT] === P1)).toBe(true);
    // An invoice without dimensions posts exactly as before.
    expect(invoiceLines({ shopId: SHOP, customerId: 'c', totalValue: D(218), dimensions: {} }, gst).some((l) => 'dimensions' in l)).toBe(false);
  });

  it("puts a credit note's dimensions on Sales Returns", () => {
    const lines = creditNoteLines({ shopId: SHOP, customerId: 'c', amount: D(118), taxableValue: D(100), cgstAmount: D(9), sgstAmount: D(9), igstAmount: ZERO, dimensions: { [PROJECT]: P2 } });
    expect(lines.filter((l) => l.dimensions).map((l) => l.key)).toEqual(['sales_returns']);
  });

  const item = (accountId: string, value: number, dimensions: Record<string, string> = {}) => ({
    accountId,
    taxableValue: D(value),
    cgstAmount: ZERO,
    sgstAmount: ZERO,
    igstAmount: ZERO,
    cessAmount: ZERO,
    itcEligible: true,
    dimensions,
  });
  const bill = { shopId: SHOP, supplierId: 's', goodsReceiptId: null, varianceAmount: ZERO, totalCgst: ZERO, totalSgst: ZERO, totalIgst: ZERO };

  it("tags each expense line of a bill with its own dimensions over the bill's, and keeps lines apart that differ", () => {
    const lines = billVoucherLines({ ...bill, totalValue: D(300), dimensions: { [PROJECT]: P1, [DEPT]: SALES }, items: [item(RENT, 100), item(RENT, 200, { [PROJECT]: P2 })] });
    const rent = netLines(lines).filter((l) => l.accountId === RENT);
    expect(rent.map((l) => [l.amount.toFixed(2), l.dimensions])).toEqual([
      ['100.00', { [PROJECT]: P1, [DEPT]: SALES }],
      ['200.00', { [PROJECT]: P2, [DEPT]: SALES }],
    ]);
    expect(netLines(lines).find((l) => l.key === 'creditors')!.dimensions).toBeUndefined();
  });

  it("nets lines of the same account with the same dimensions, and tags a receipt bill's variance only", () => {
    const same = billVoucherLines({ ...bill, totalValue: D(300), items: [item(RENT, 100, { [PROJECT]: P1 }), item(RENT, 200, { [PROJECT]: P1 })] });
    expect(netLines(same).filter((l) => l.accountId === RENT).map((l) => l.amount.toFixed(2))).toEqual(['300.00']);
    const fromReceipt = billVoucherLines({ ...bill, goodsReceiptId: 'gr', totalValue: D(110), varianceAmount: D(10), dimensions: { [PROJECT]: P1 }, items: [] });
    expect(fromReceipt.filter((l) => l.dimensions).map((l) => l.key)).toEqual(['purchase_variance']);
  });
});
