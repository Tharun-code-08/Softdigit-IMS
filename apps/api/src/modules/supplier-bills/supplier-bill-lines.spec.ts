import { Prisma } from '@prisma/client';
import type { VoucherLine } from '../accounting/posting/document-voucher.service';
import {
  assertNoGstOnImportedGoods,
  billIsImport,
  billTotalsInBase,
  billVoucherLines,
  blockedInputTax,
  buildBillLines,
  buildReceiptBillLines,
  foreignBillVoucherLines,
  supplierAbroad,
  supplierInvoiceKey,
  supplierIsRegistered,
} from './supplier-bill-lines';

const D = (n: number) => new Prisma.Decimal(n);

/** A transaction stub: the shop and supplier GSTINs decide CGST+SGST or IGST. */
function fakeTx(shopGstin: string, supplierGstin: string | null, hsn: { code: string; itemTaxTemplate: Record<string, unknown> }[] = []) {
  const accounts = [
    { id: 'rent', name: 'Office Rent', rootType: 'EXPENSE', accountType: 'EXPENSE_ACCOUNT', isGroup: false, isActive: true, isFrozen: false },
    { id: 'furniture', name: 'Furniture', rootType: 'ASSET', accountType: 'FIXED_ASSET', isGroup: false, isActive: true, isFrozen: false },
    { id: 'stock', name: 'Stock In Hand', rootType: 'ASSET', accountType: 'STOCK', isGroup: false, isActive: true, isFrozen: false },
  ];
  return {
    shop: { findUnique: jest.fn().mockResolvedValue({ taxId: shopGstin, companyId: 'co' }) },
    supplier: { findUnique: jest.fn().mockResolvedValue({ taxId: supplierGstin }) },
    glAccount: { findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) => Promise.resolve(accounts.filter((a) => where.id.in.includes(a.id)))) },
    hsnCode: { findMany: jest.fn().mockResolvedValue(hsn) },
  } as never;
}

/** Non-zero voucher lines as [key or account, amount]; the voucher service drops the zero ones. */
const posted = (lines: VoucherLine[]) => lines.filter((l) => !l.amount.eq(0)).map((l) => [l.key ?? l.accountId, l.amount.toFixed(2)]);
const balance = (lines: VoucherLine[]) => lines.reduce((s, l) => s.add(l.amount), D(0)).toFixed(2);

describe('supplier bill lines', () => {
  it('splits GST into CGST + SGST within the state and IGST across states', async () => {
    const within = await buildBillLines(fakeTx('29AAAAA0000A1Z5', '29BBBBB0000B1Z5'), {
      shopId: 's',
      supplierId: 'v',
      requireAccounts: true,
      items: [{ description: 'Rent', accountId: 'rent', quantity: 1, unitCost: 10000, gstRate: 18 }],
    });
    expect(within.rows[0]).toMatchObject({ lineNo: 1, accountId: 'rent', itcEligible: true });
    expect([within.rows[0].cgstAmount, within.rows[0].sgstAmount, within.rows[0].igstAmount].map((v) => v.toFixed(2))).toEqual(['900.00', '900.00', '0.00']);
    expect(within.totals.totalValue.toFixed(2)).toBe('11800.00');

    const across = await buildBillLines(fakeTx('29AAAAA0000A1Z5', '27BBBBB0000B1Z5'), {
      shopId: 's',
      supplierId: 'v',
      requireAccounts: true,
      items: [{ description: 'Chairs', accountId: 'furniture', quantity: 4, unitCost: 2500, gstRate: 12 }],
    });
    expect(across.totals).toMatchObject({ taxableValue: D(10000), totalIgst: D(1200), totalCgst: D(0), totalValue: D(11200) });
  });

  it("takes a line's rate from its HSN code when none is given, cess included", async () => {
    const hsn = [{ code: '8703', itemTaxTemplate: { name: 'GST 28% + cess', gstRate: D(28), cessRate: D(12), cessPerUnit: D(100) } }];
    const { rows, totals } = await buildBillLines(fakeTx('29AAAAA0000A1Z5', '29BBBBB0000B1Z5', hsn), {
      shopId: 's',
      supplierId: 'v',
      requireAccounts: true,
      items: [
        { description: 'Company car', accountId: 'furniture', quantity: 1, unitCost: 500000, hsnCode: '87032291' },
        { description: 'Rent', accountId: 'rent', quantity: 1, unitCost: 10000, gstRate: 18, hsnCode: '997212' },
      ],
    });
    expect(rows.map((r) => [r.gstRate.toString(), r.cgstAmount.toFixed(2), r.cessAmount.toFixed(2), r.lineValue.toFixed(2)])).toEqual([
      ['28', '70000.00', '60100.00', '700100.00'],
      ['18', '900.00', '0.00', '11800.00'],
    ]);
    expect(totals.totalCess.toFixed(2)).toBe('60100.00');
    await expect(
      buildBillLines(fakeTx('29AAAAA0000A1Z5', null), { shopId: 's', supplierId: 'v', requireAccounts: false, items: [{ description: 'X', quantity: 1, unitCost: 10, gstRate: 7 }] }),
    ).rejects.toThrow(/^Line 1: Combined GST must be one of/);
  });

  it('charges no GST by default for a supplier without a GSTIN, unless the bill is reverse charge', async () => {
    const hsn = [{ code: '9982', itemTaxTemplate: { name: 'GST 18%', gstRate: D(18), cessRate: D(0), cessPerUnit: D(0) } }];
    const line = { description: 'Legal fees', accountId: 'rent', quantity: 1, unitCost: 10000, hsnCode: '998211' };
    const unregistered = await buildBillLines(fakeTx('29AAAAA0000A1Z5', null, hsn), { shopId: 's', supplierId: 'v', requireAccounts: true, items: [line] });
    expect(unregistered.supplierRegistered).toBe(false);
    expect(unregistered.totals).toMatchObject({ taxableValue: D(10000), totalCgst: D(0), totalValue: D(10000) });

    // A rate given on the line applies whatever the supplier's registration.
    const given = await buildBillLines(fakeTx('29AAAAA0000A1Z5', null, hsn), { shopId: 's', supplierId: 'v', requireAccounts: true, items: [{ ...line, gstRate: 5 }] });
    expect(given.totals.totalCgst.toFixed(2)).toBe('250.00');

    // Reverse charge: the buyer works out the GST at the item's rate, and owes the supplier the value before GST.
    const rcm = await buildBillLines(fakeTx('29AAAAA0000A1Z5', null, hsn), { shopId: 's', supplierId: 'v', requireAccounts: true, reverseCharge: true, items: [line] });
    expect(rcm.rows[0]).toMatchObject({ cgstAmount: D(900), sgstAmount: D(900), lineValue: D(10000) });
    expect(rcm.totals).toMatchObject({ taxableValue: D(10000), totalCgst: D(900), totalSgst: D(900), totalValue: D(10000) });
  });

  it('keeps whether each line can claim its input tax', async () => {
    const { rows } = await buildBillLines(fakeTx('29AAAAA0000A1Z5', '29BBBBB0000B1Z5'), {
      shopId: 's',
      supplierId: 'v',
      requireAccounts: true,
      items: [
        { description: 'Staff lunch', accountId: 'rent', quantity: 1, unitCost: 1000, gstRate: 5, itcEligible: false },
        { description: 'Rent', accountId: 'rent', quantity: 1, unitCost: 10000, gstRate: 18 },
      ],
    });
    expect(rows.map((r) => r.itcEligible)).toEqual([false, true]);
    expect(blockedInputTax(rows)).toEqual({ CGST: D(25), SGST: D(25), IGST: D(0), CESS: D(0) });
  });

  it('refuses stock, party or money accounts, and a missing account once the books are active', async () => {
    const tx = fakeTx('29AAAAA0000A1Z5', null);
    await expect(buildBillLines(tx, { shopId: 's', supplierId: 'v', requireAccounts: true, items: [{ description: 'Goods', accountId: 'stock', quantity: 1, unitCost: 10 }] })).rejects.toThrow(
      /expense or asset account, not Stock In Hand/,
    );
    await expect(buildBillLines(tx, { shopId: 's', supplierId: 'v', requireAccounts: true, items: [{ description: 'Misc', quantity: 1, unitCost: 10 }] })).rejects.toThrow(/choose the account/);
    await expect(buildBillLines(tx, { shopId: 's', supplierId: 'v', requireAccounts: false, items: [{ description: 'Misc', quantity: 1, unitCost: 10 }] })).resolves.toBeTruthy();
  });

  it('records a supplier invoice number once, ignoring case, spaces and punctuation', () => {
    expect(supplierInvoiceKey('v1', ' inv/2026-0417 ')).toBe('v1:INV20260417');
    expect(supplierInvoiceKey('v1', 'INV 2026 0417')).toBe('v1:INV20260417');
    expect(supplierInvoiceKey('v1', '  ')).toBeNull();
  });

  it('treats a supplier as registered when its tax id is a GSTIN', () => {
    expect(supplierIsRegistered('29BBBBB0000B1Z5')).toBe(true);
    expect(supplierIsRegistered('AAACW1234K')).toBe(false);
    expect(supplierIsRegistered(null)).toBe(false);
  });
});

describe('bills from goods receipts', () => {
  const hsnDb = (hsn: { code: string; itemTaxTemplate: Record<string, unknown> }[] = []) => ({ hsnCode: { findMany: jest.fn().mockResolvedValue(hsn) } }) as never;
  const item = (id: string, qty: number, rate: number, product: { hsnCode: string | null; gstRate: number } | null) => ({
    id,
    productId: `p-${id}`,
    quantity: D(qty),
    uom: 'NOS',
    purchaseRate: D(rate),
    lineValue: D(Math.round(qty * rate * 100) / 100),
    product: product ? { hsnCode: product.hsnCode, gstRate: D(product.gstRate) } : null,
  });

  it("works out GST on the receipt's own values, at the HSN code's rate, else the product's", async () => {
    const hsn = [{ code: '8703', itemTaxTemplate: { name: 'GST 28% + cess', gstRate: D(28), cessRate: D(12), cessPerUnit: D(100) } }];
    const built = await buildReceiptBillLines(hsnDb(hsn), {
      companyId: 'co',
      shopTaxId: '29AAAAA0000A1Z5',
      supplierTaxId: '29BBBBB0000B1Z5',
      items: [item('a', 3, 33.33, { hsnCode: null, gstRate: 18 }), item('b', 2, 400000, { hsnCode: '87032291', gstRate: 18 })],
    });
    expect(built.rows.map((r) => [r.rateSource, r.gstRate.toString(), r.taxableValue.toFixed(2), r.cgstAmount.toFixed(2), r.sgstAmount.toFixed(2), r.cessAmount.toFixed(2), r.lineValue.toFixed(2)])).toEqual([
      ['PRODUCT', '18', '99.99', '9.00', '9.00', '0.00', '117.99'],
      // Cess: 12% of 8,00,000 plus 100 a unit on 2 units.
      ['HSN', '28', '800000.00', '112000.00', '112000.00', '96200.00', '1120200.00'],
    ]);
    expect(built.totals).toMatchObject({ taxableValue: D(800099.99), totalCgst: D(112009), totalCess: D(96200), totalValue: D(1120317.99) });
    expect(built.receiptValue.toFixed(2)).toBe('800099.99');
    expect(built.varianceAmount.toFixed(2)).toBe('0.00');
  });

  it("takes the supplier's price and GST where given, and works out the variance before GST", async () => {
    const built = await buildReceiptBillLines(hsnDb(), {
      companyId: 'co',
      shopTaxId: '29AAAAA0000A1Z5',
      supplierTaxId: '27BBBBB0000B1Z5',
      items: [item('a', 10, 30, { hsnCode: null, gstRate: 18 })],
      lines: [{ grItemId: 'a', unitCost: 31.5, gstRate: 12, itcEligible: false }],
    });
    expect(built.supplyType).toBe('INTER_STATE');
    expect(built.rows[0]).toMatchObject({ unitCost: D(31.5), receiptRate: D(30), rateSource: 'LINE', taxableValue: D(315), igstAmount: D(37.8), lineValue: D(352.8), itcEligible: false });
    expect(built.varianceAmount.toFixed(2)).toBe('15.00');
  });

  it('charges no GST for a supplier without a GSTIN unless reverse charge, which owes the supplier the value before GST', async () => {
    const items = [item('a', 10, 30, { hsnCode: null, gstRate: 18 })];
    const unregistered = await buildReceiptBillLines(hsnDb(), { companyId: 'co', shopTaxId: '29AAAAA0000A1Z5', supplierTaxId: null, items });
    expect(unregistered.totals).toMatchObject({ taxableValue: D(300), totalCgst: D(0), totalValue: D(300) });
    expect(unregistered.rows[0].rateSource).toBe('NONE');

    const rcm = await buildReceiptBillLines(hsnDb(), { companyId: 'co', shopTaxId: '29AAAAA0000A1Z5', supplierTaxId: null, reverseCharge: true, items });
    expect(rcm.totals).toMatchObject({ taxableValue: D(300), totalCgst: D(27), totalSgst: D(27), totalValue: D(300) });

    // Without a GSTIN, the supplier's address says where it is: out of state is IGST.
    const away = await buildReceiptBillLines(hsnDb(), { companyId: 'co', shopTaxId: '29AAAAA0000A1Z5', supplierTaxId: null, supplierState: 'Maharashtra', reverseCharge: true, items });
    expect([away.supplyType, away.totals.totalIgst.toFixed(2), away.totals.totalCgst.toFixed(2)]).toEqual(['INTER_STATE', '54.00', '0.00']);
    // A shop without a GSTIN of its own takes its GST registration's state.
    const registered = await buildReceiptBillLines(hsnDb(), { companyId: 'co', shopTaxId: null, shopRegistrationState: '27', supplierTaxId: null, supplierState: 'Maharashtra', reverseCharge: true, items });
    expect(registered.supplyType).toBe('INTRA_STATE');
  });

  it('bills a receipt in a foreign currency: unpriced lines at the receipt price converted, the variance in the base currency, IGST', async () => {
    // Received 10 at ₹830 (₹8,300); the bill is in USD at 83.
    const items = [item('a', 10, 830, { hsnCode: null, gstRate: 18 })];
    const args = { companyId: 'co', shopTaxId: '29AAAAA0000A1Z5', supplierTaxId: null, items, rate: D(83) };
    const unpriced = await buildReceiptBillLines(hsnDb(), args);
    expect([unpriced.supplyType, unpriced.rows[0].unitCost.toFixed(4), unpriced.rows[0].taxableValue.toFixed(2)]).toEqual(['INTER_STATE', '10.0000', '100.00']);
    expect([unpriced.receiptValue.toFixed(2), unpriced.beforeTaxInBase.toFixed(2), unpriced.varianceAmount.toFixed(2)]).toEqual(['8300.00', '8300.00', '0.00']);
    // The supplier's price, 10.10 a unit: 101 USD = ₹8,383, ₹83 over the receipt.
    const priced = await buildReceiptBillLines(hsnDb(), { ...args, lines: [{ grItemId: 'a', unitCost: 10.1 }] });
    expect([priced.totals.taxableValue.toFixed(2), priced.beforeTaxInBase.toFixed(2), priced.varianceAmount.toFixed(2)]).toEqual(['101.00', '8383.00', '83.00']);
    // An odd rate: 8,300 / 83.42 = 99.50 USD (9.95 a unit as shown), back in rupees 8,300.29.
    const odd = await buildReceiptBillLines(hsnDb(), { ...args, rate: D(83.42) });
    expect([odd.rows[0].unitCost.toFixed(2), odd.totals.taxableValue.toFixed(2), odd.varianceAmount.toFixed(2)]).toEqual(['9.95', '99.50', '0.29']);
    // Imports under reverse charge: IGST, owed to the government, not the supplier.
    const rcm = await buildReceiptBillLines(hsnDb(), { ...args, reverseCharge: true });
    expect([rcm.totals.totalIgst.toFixed(2), rcm.totals.totalCgst.toFixed(2), rcm.totals.totalValue.toFixed(2), rcm.varianceAmount.toFixed(2)]).toEqual(['18.00', '0.00', '100.00', '0.00']);
  });

  it('refuses a line that is not on the receipt, a line given twice, and cess without a rate', async () => {
    const args = { companyId: 'co', shopTaxId: null, supplierTaxId: null, items: [item('a', 1, 10, null)] };
    await expect(buildReceiptBillLines(hsnDb(), { ...args, lines: [{ grItemId: 'zz', unitCost: 1 }] })).rejects.toThrow(/not on this goods receipt/);
    await expect(buildReceiptBillLines(hsnDb(), { ...args, lines: [{ grItemId: 'a', unitCost: 1 }, { grItemId: 'a', gstRate: 5 }] })).rejects.toThrow(/once/);
    await expect(buildReceiptBillLines(hsnDb(), { ...args, lines: [{ grItemId: 'a', cessRate: 12 }] })).rejects.toThrow(/^Line 1: give the GST rate with the cess/);
  });
});

describe('bill vouchers', () => {
  const base = { shopId: 's', supplierId: 'v', varianceAmount: D(0), totalCgst: D(0), totalSgst: D(0), totalIgst: D(0) };

  it('posts a goods-receipt bill at the receipt value with the variance, and a bill without one to its accounts and input GST', () => {
    const fromReceipt = billVoucherLines({ ...base, goodsReceiptId: 'gr', totalValue: D(315), varianceAmount: D(15), items: [] });
    expect(posted(fromReceipt)).toEqual([
      ['stock_received_not_billed', '300.00'],
      ['purchase_variance', '15.00'],
      ['creditors', '-315.00'],
    ]);
    const standalone = billVoucherLines({
      ...base,
      goodsReceiptId: null,
      totalValue: D(12300),
      totalCgst: D(900),
      totalSgst: D(900),
      totalCess: D(500),
      items: [{ accountId: 'rent', taxableValue: D(10000) }],
    });
    expect(posted(standalone)).toEqual([
      ['rent', '10000.00'],
      ['input_cgst', '900.00'],
      ['input_sgst', '900.00'],
      ['input_cess', '500.00'],
      ['creditors', '-12300.00'],
    ]);
    expect(balance(standalone)).toBe('0.00');

    // With a purchase tax template: its accounts take the input tax it maps; the rest goes to the defaults.
    const templated = billVoucherLines(
      { ...base, goodsReceiptId: null, totalValue: D(11800), totalCgst: D(900), totalSgst: D(900), items: [{ accountId: 'rent', taxableValue: D(10000) }] },
      { CGST: 'input-cgst-services', SGST: 'input-sgst-services' },
    );
    expect(posted(templated).map(([account]) => account)).toEqual(['rent', 'input-cgst-services', 'input-sgst-services', 'creditors']);
  });

  it('takes input GST on a goods-receipt bill, its blocked credit to the variance', () => {
    // Receipt 10,000 (two lines of 5,000); the supplier charged 18%, and one line cannot claim it.
    const lines = billVoucherLines({
      ...base,
      goodsReceiptId: 'gr',
      totalValue: D(11800),
      totalCgst: D(900),
      totalSgst: D(900),
      items: [
        { accountId: null, taxableValue: D(5000), cgstAmount: D(450), sgstAmount: D(450) },
        { accountId: null, taxableValue: D(5000), cgstAmount: D(450), sgstAmount: D(450), itcEligible: false },
      ],
    });
    expect(posted(lines)).toEqual([
      ['stock_received_not_billed', '10000.00'],
      ['purchase_variance', '900.00'],
      ['input_cgst', '450.00'],
      ['input_sgst', '450.00'],
      ['creditors', '-11800.00'],
    ]);
    expect(balance(lines)).toBe('0.00');
  });

  it('under reverse charge owes the supplier the value before GST, and the GST on the RCM accounts', () => {
    const fromReceipt = billVoucherLines(
      { ...base, goodsReceiptId: 'gr', totalValue: D(10000), totalIgst: D(1800), totalCess: D(100), reverseCharge: true, items: [{ accountId: null, taxableValue: D(10000), igstAmount: D(1800), cessAmount: D(100) }] },
      // A template never applies to reverse charge.
      { IGST: 'input-igst-services' },
    );
    expect(posted(fromReceipt)).toEqual([
      ['stock_received_not_billed', '10000.00'],
      ['input_igst_rcm', '1800.00'],
      ['input_cess', '100.00'],
      ['output_igst_rcm', '-1800.00'],
      ['output_cess', '-100.00'],
      ['creditors', '-10000.00'],
    ]);
    expect(balance(fromReceipt)).toBe('0.00');

    // A service bill under reverse charge with one line's credit blocked: that line carries its tax as cost.
    const standalone = billVoucherLines({
      ...base,
      goodsReceiptId: null,
      totalValue: D(12000),
      totalCgst: D(1080),
      totalSgst: D(1080),
      reverseCharge: true,
      items: [
        { accountId: 'legal', taxableValue: D(10000), cgstAmount: D(900), sgstAmount: D(900) },
        { accountId: 'staff-welfare', taxableValue: D(2000), cgstAmount: D(180), sgstAmount: D(180), itcEligible: false },
      ],
    });
    expect(posted(standalone)).toEqual([
      ['legal', '10000.00'],
      ['staff-welfare', '2360.00'],
      ['input_cgst_rcm', '900.00'],
      ['input_sgst_rcm', '900.00'],
      ['output_cgst_rcm', '-1080.00'],
      ['output_sgst_rcm', '-1080.00'],
      ['creditors', '-12000.00'],
    ]);
    expect(balance(standalone)).toBe('0.00');
  });

  it('owes the government the TDS a bill deducts, and the supplier the rest', () => {
    const bill = { ...base, goodsReceiptId: null, totalValue: D(11800), totalCgst: D(900), totalSgst: D(900), tdsAmount: D(200), items: [{ accountId: 'rent', taxableValue: D(10000) }] };
    expect(posted(billVoucherLines(bill))).toEqual([
      ['rent', '10000.00'],
      ['input_cgst', '900.00'],
      ['input_sgst', '900.00'],
      ['tds_payable', '-200.00'],
      ['creditors', '-11600.00'],
    ]);
    // On the section's own TDS Payable account when it has one.
    expect(posted(billVoucherLines(bill, undefined, 'tds-194c')).map(([account]) => account)).toContain('tds-194c');
    expect(balance(billVoucherLines(bill))).toBe('0.00');
  });

  it('charges a blocked line its tax on a bill without a goods receipt', () => {
    const lines = billVoucherLines({
      ...base,
      goodsReceiptId: null,
      totalValue: D(1050),
      totalCgst: D(25),
      totalSgst: D(25),
      items: [{ accountId: 'staff-welfare', taxableValue: D(1000), cgstAmount: D(25), sgstAmount: D(25), itcEligible: false }],
    });
    expect(posted(lines)).toEqual([
      ['staff-welfare', '1050.00'],
      ['creditors', '-1050.00'],
    ]);
  });

  it('posts a foreign-currency bill in the base currency, Creditors exactly its total at the rate', () => {
    // Three lines of 100.01 USD at 83.3333: each rounds on its own (8,334.17 together), Creditors is 8,334.16, and the
    // paisa comes off the first line.
    const standalone = foreignBillVoucherLines(
      {
        ...base,
        goodsReceiptId: null,
        totalValue: D(100.01),
        items: [
          { accountId: 'rent', taxableValue: D(33.33) },
          { accountId: 'rent', taxableValue: D(33.33) },
          { accountId: 'software', taxableValue: D(33.35) },
        ],
      },
      D(83.3333),
    );
    expect(posted(standalone)).toEqual([
      ['rent', '2777.49'],
      ['rent', '2777.50'],
      ['software', '2779.17'],
      ['creditors', '-8334.16'],
    ]);
    expect(balance(standalone)).toBe('0.00');
  });

  it('clears received-not-billed at the receipt value for a foreign-currency bill of a goods receipt', () => {
    // Received ₹8,300; billed 100 USD + 18 IGST at 83.42: ₹9,843.56 owed, IGST ₹1,501.56, ₹8,342 before GST, so ₹42 variance.
    const totals = { totalValue: D(118), totalCgst: D(0), totalSgst: D(0), totalIgst: D(18) };
    expect(billTotalsInBase(totals, D(83.42), false)).toMatchObject({ totalValue: D(9843.56), beforeTax: D(8342) });
    const lines = foreignBillVoucherLines({ ...base, ...totals, goodsReceiptId: 'gr', varianceAmount: D(42), items: [] }, D(83.42));
    expect(posted(lines)).toEqual([
      ['stock_received_not_billed', '8300.00'],
      ['purchase_variance', '42.00'],
      ['input_igst', '1501.56'],
      ['creditors', '-9843.56'],
    ]);
    expect(balance(lines)).toBe('0.00');
    // Under reverse charge the supplier is owed the value before GST; the IGST is on the RCM accounts both ways.
    const rcm = foreignBillVoucherLines({ ...base, totalValue: D(100), totalIgst: D(18), reverseCharge: true, goodsReceiptId: 'gr', varianceAmount: D(42), items: [] }, D(83.42));
    expect(posted(rcm)).toEqual([
      ['stock_received_not_billed', '8300.00'],
      ['purchase_variance', '42.00'],
      ['input_igst_rcm', '1501.56'],
      ['output_igst_rcm', '-1501.56'],
      ['creditors', '-8342.00'],
    ]);
  });
});

describe('imports (slice 9.4)', () => {
  it('tells a supplier outside India by its country, when it has no Indian GSTIN', () => {
    expect(supplierAbroad({ taxId: null, country: 'United States' })).toBe(true);
    expect(supplierAbroad({ taxId: 'US-EIN 12-3456789', country: 'USA' })).toBe(true);
    expect(supplierAbroad({ taxId: null, country: ' India ' })).toBe(false);
    expect(supplierAbroad({ taxId: null, country: 'IN' })).toBe(false);
    expect(supplierAbroad({ taxId: null, country: null })).toBe(false);
    expect(supplierAbroad({ taxId: '29AAAAA0000A1Z5', country: 'Singapore' })).toBe(false);
    // A foreign tax id that starts with digits is not a GSTIN.
    expect(supplierAbroad({ taxId: '201912345K', country: 'Singapore' })).toBe(true);
    expect(supplierIsRegistered('201912345K')).toBe(false);
    expect(supplierIsRegistered('12-3456789')).toBe(false);
    expect(supplierIsRegistered('29aaaaa0000a1z')).toBe(true);
  });

  it("charges imported goods no GST unless a rate is given, whatever the supplier's tax id says", async () => {
    const hsn = [{ code: '8448', itemTaxTemplate: { name: 'GST 18%', gstRate: D(18), cessRate: D(0), cessPerUnit: D(0) } }];
    // A supplier whose tax id reads as a GSTIN, so its HSN code's rate would apply to an Indian bill.
    const tx = () => fakeTx('29AAAAA0000A1Z5', '29BBBBB1111B1Z5', hsn);
    const line = { description: 'Spindles', accountId: 'rent', hsnCode: '8448', quantity: 10, unitCost: 100 };
    const goods = await buildBillLines(tx(), { shopId: 's', supplierId: 'v', items: [line], requireAccounts: true, imported: true });
    expect(goods.rows.map((r) => [r.gstRate.toString(), r.igstAmount.toFixed(2)])).toEqual([['0', '0.00']]);
    expect(() => assertNoGstOnImportedGoods(goods.rows, { isImport: true, reverseCharge: false })).not.toThrow();
    // Under reverse charge (an import of services) the rate applies, as it does to a bill that is not an import.
    const services = await buildBillLines(tx(), { shopId: 's', supplierId: 'v', items: [line], requireAccounts: true, imported: true, reverseCharge: true });
    expect(services.rows[0].igstAmount.toFixed(2)).toBe('180.00');
    const domestic = await buildBillLines(tx(), { shopId: 's', supplierId: 'v', items: [line], requireAccounts: true });
    expect(domestic.rows[0].gstRate.toString()).toBe('18');
  });

  it('makes a bill an import as asked, else when it is in a foreign currency or from a supplier abroad', () => {
    expect(billIsImport(undefined, true, { country: 'India' })).toBe(true);
    expect(billIsImport(undefined, false, { country: 'Germany' })).toBe(true);
    expect(billIsImport(undefined, false, { country: 'India' })).toBe(false);
    expect(billIsImport(false, true, { country: 'Germany' })).toBe(false);
    expect(billIsImport(true, false, { taxId: '29AAAAA0000A1Z5' })).toBe(true);
  });

  it('charges an import IGST, even from a supplier in the same state, and refuses GST on imported goods', async () => {
    const tx = fakeTx('29AAAAA0000A1Z5', null);
    const items = [{ description: 'Software licence', accountId: 'rent', quantity: 1, unitCost: 50000, gstRate: 18 }];
    const services = await buildBillLines(tx, { shopId: 's', supplierId: 'v', items, requireAccounts: true, reverseCharge: true, imported: true });
    expect(services.supplyType).toBe('INTER_STATE');
    expect(services.rows.map((r) => [r.igstAmount.toFixed(2), r.cgstAmount.toFixed(2), r.lineValue.toFixed(2)])).toEqual([['9000.00', '0.00', '50000.00']]);
    expect(() => assertNoGstOnImportedGoods(services.rows, { isImport: true, reverseCharge: true })).not.toThrow();

    const goods = await buildBillLines(tx, { shopId: 's', supplierId: 'v', items: [{ ...items[0], gstRate: undefined }, items[0]], requireAccounts: true, imported: true });
    expect(() => assertNoGstOnImportedGoods(goods.rows, { isImport: true, reverseCharge: false })).toThrow(
      'Line 2: a supplier outside India charges no GST. On goods the IGST is paid at customs: record it on the bill of entry.',
    );
    expect(() => assertNoGstOnImportedGoods(goods.rows, { isImport: false, reverseCharge: false })).not.toThrow();
  });
});
