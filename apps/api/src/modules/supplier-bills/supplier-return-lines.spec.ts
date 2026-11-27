import { Prisma } from '@prisma/client';
import type { VoucherLine } from '../accounting/posting/document-voucher.service';
import { supplierReturnAmounts, supplierReturnVoucherLines, type ReturnBill } from './supplier-return-lines';

const D = (n: number) => new Prisma.Decimal(n);
const db = { hsnCode: { findMany: jest.fn().mockResolvedValue([]) } } as never;
const shop = { taxId: '29AAACW1234K1Z9' };
const registered = { taxId: '29AABCT1332L1ZA', state: null };

const posted = (lines: VoucherLine[]) => lines.filter((l) => !l.amount.eq(0)).map((l) => [l.key ?? l.accountId, l.amount.toFixed(2)]);
const balance = (lines: VoucherLine[]) => lines.reduce((s, l) => s.add(l.amount), D(0)).toFixed(2);

const billLine = (over: Partial<ReturnBill['items'][number]>): ReturnBill['items'][number] => ({
  grItemId: 'gi-1',
  productId: 'rice',
  unitCost: D(31.5),
  gstRate: D(5),
  cessRate: D(0),
  cessPerUnit: D(0),
  itcEligible: true,
  ...over,
});

describe('supplier return amounts', () => {
  it("prices each line as the receipt's bill did: its price, GST and input credit", async () => {
    const bill: ReturnBill = {
      reverseCharge: false,
      totalIgst: D(0),
      items: [billLine({}), billLine({ grItemId: 'gi-2', productId: 'van', unitCost: D(400000), gstRate: D(28), cessRate: D(12), cessPerUnit: D(100), itcEligible: false })],
    };
    const { rows, totals } = await supplierReturnAmounts(db, {
      companyId: 'co',
      shop,
      supplier: registered,
      bill,
      items: [
        { goodsReceiptItemId: 'gi-1', productId: 'rice', quantity: D(4), unitCost: D(30) },
        { goodsReceiptItemId: 'gi-2', productId: 'van', quantity: D(1), unitCost: D(400000) },
      ],
    });
    expect(rows.map((r) => [r.unitCost.toFixed(2), r.lineValue.toFixed(2), r.cgstAmount.toFixed(2), r.sgstAmount.toFixed(2), r.cessAmount.toFixed(2), r.itcEligible])).toEqual([
      ['31.50', '126.00', '3.15', '3.15', '0.00', true],
      ['400000.00', '400000.00', '56000.00', '56000.00', '48100.00', false],
    ]);
    expect(totals).toMatchObject({ taxableValue: D(400126), totalCgst: D(56003.15), totalCess: D(48100), totalValue: D(560232.3), reverseCharge: false });
  });

  it('matches a bill from before receipt lines were kept by product, and takes its IGST and reverse charge', async () => {
    const bill: ReturnBill = { reverseCharge: true, totalIgst: D(54), items: [billLine({ grItemId: null, unitCost: D(30), gstRate: D(18) })] };
    const { rows, totals } = await supplierReturnAmounts(db, {
      companyId: 'co',
      shop,
      supplier: { taxId: null, state: 'Maharashtra' },
      bill,
      items: [{ goodsReceiptItemId: 'gi-9', productId: 'rice', quantity: D(2), unitCost: D(30) }],
    });
    expect([rows[0].igstAmount.toFixed(2), rows[0].cgstAmount.toFixed(2)]).toEqual(['10.80', '0.00']);
    // Under reverse charge the supplier owes back the value before GST.
    expect(totals).toMatchObject({ taxableValue: D(60), totalIgst: D(10.8), totalValue: D(60), reverseCharge: true });
  });

  it('takes the GST back out of a bill entered at MRP instead of charging it again', async () => {
    // Bought at ₹105 a bag including 5% GST: the return is worth ₹100 + ₹5 GST a bag, ₹420 for four.
    const bill: ReturnBill = { reverseCharge: false, pricesIncludeTax: true, totalIgst: D(0), items: [billLine({ unitCost: D(105) })] };
    const { rows, totals } = await supplierReturnAmounts(db, {
      companyId: 'co', shop, supplier: registered, bill,
      items: [{ goodsReceiptItemId: 'gi-1', productId: 'rice', quantity: D(4), unitCost: D(100) }],
    });
    expect(rows[0].unitCost.toFixed(2)).toBe('100.00');
    expect(totals.taxableValue.toFixed(2)).toBe('400.00');
    expect(totals.totalCgst.add(totals.totalSgst).toFixed(2)).toBe('20.00');
    expect(totals.totalValue.toFixed(2)).toBe('420.00');
  });

  it("without a bill, takes the receipt's price and the item's rate from a registered supplier, none from an unregistered one", async () => {
    const items = [{ goodsReceiptItemId: 'gi-1', productId: 'rice', quantity: D(10), unitCost: D(30), product: { hsnCode: null, gstRate: D(5) } }];
    const fromRegistered = await supplierReturnAmounts(db, { companyId: 'co', shop, supplier: registered, bill: null, items });
    expect(fromRegistered.totals).toMatchObject({ taxableValue: D(300), totalCgst: D(7.5), totalSgst: D(7.5), totalValue: D(315) });
    const fromUnregistered = await supplierReturnAmounts(db, { companyId: 'co', shop, supplier: { taxId: null, state: 'Karnataka' }, bill: null, items });
    expect(fromUnregistered.totals).toMatchObject({ taxableValue: D(300), totalCgst: D(0), totalValue: D(300) });
  });
});

describe('supplier return vouchers', () => {
  const totals = { taxableValue: D(126), totalCgst: D(3.15), totalSgst: D(3.15), totalIgst: D(0), totalCess: D(0), totalValue: D(132.3) };

  it('reverses the bill: Dr Creditors with GST, Cr Stock at cost, Cr Input GST, the difference to the variance', () => {
    const lines = supplierReturnVoucherLines(
      { shopId: 's', supplierId: 'v', ...totals, items: [{ itcEligible: true, cgstAmount: D(3.15), sgstAmount: D(3.15) }] },
      D(120),
      { CGST: 'input-cgst-services' },
    );
    expect(posted(lines)).toEqual([
      ['creditors', '132.30'],
      ['stock_in_hand', '-120.00'],
      ['purchase_variance', '-6.00'],
      ['input-cgst-services', '-3.15'],
      ['input_sgst', '-3.15'],
    ]);
    expect(balance(lines)).toBe('0.00');
  });

  it("gives back blocked credit through the variance, where the bill put it", () => {
    const lines = supplierReturnVoucherLines({ shopId: 's', supplierId: 'v', ...totals, items: [{ itcEligible: false, cgstAmount: D(3.15), sgstAmount: D(3.15) }] }, D(120));
    expect(posted(lines)).toEqual([
      ['creditors', '132.30'],
      ['stock_in_hand', '-120.00'],
      ['purchase_variance', '-12.30'],
    ]);
    expect(balance(lines)).toBe('0.00');
  });

  it('under reverse charge takes the tax off Input RCM and the liability off Output RCM; the supplier owes the value only', () => {
    const lines = supplierReturnVoucherLines(
      { shopId: 's', supplierId: 'v', reverseCharge: true, taxableValue: D(60), totalCgst: D(0), totalSgst: D(0), totalIgst: D(10.8), totalCess: D(0), totalValue: D(60), items: [{ itcEligible: true, igstAmount: D(10.8) }] },
      D(60),
    );
    expect(posted(lines)).toEqual([
      ['creditors', '60.00'],
      ['stock_in_hand', '-60.00'],
      ['input_igst_rcm', '-10.80'],
      ['output_igst_rcm', '10.80'],
    ]);
    expect(balance(lines)).toBe('0.00');
  });

  it('with no supplier recorded, reduces Stock Received But Not Billed without GST', () => {
    const lines = supplierReturnVoucherLines({ shopId: 's', supplierId: null, ...totals, totalCgst: D(0), totalSgst: D(0), totalValue: D(126), items: [] }, D(120));
    expect(posted(lines)).toEqual([
      ['stock_received_not_billed', '126.00'],
      ['stock_in_hand', '-120.00'],
      ['purchase_variance', '-6.00'],
    ]);
  });
});
