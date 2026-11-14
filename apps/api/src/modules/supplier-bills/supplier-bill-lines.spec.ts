import { Prisma } from '@prisma/client';
import { billVoucherLines, buildBillLines, supplierInvoiceKey } from './supplier-bill-lines';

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

describe('supplier bill lines', () => {
  it('splits GST into CGST + SGST within the state and IGST across states', async () => {
    const within = await buildBillLines(fakeTx('29AAAAA0000A1Z5', '29BBBBB0000B1Z5'), {
      shopId: 's',
      supplierId: 'v',
      requireAccounts: true,
      items: [{ description: 'Rent', accountId: 'rent', quantity: 1, unitCost: 10000, gstRate: 18 }],
    });
    expect(within.rows[0]).toMatchObject({ lineNo: 1, accountId: 'rent' });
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

  it('posts a goods-receipt bill at the receipt value with the variance, and a bill without one to its accounts and input GST', () => {
    const fromReceipt = billVoucherLines({
      shopId: 's',
      supplierId: 'v',
      goodsReceiptId: 'gr',
      totalValue: D(315),
      varianceAmount: D(15),
      totalCgst: D(0),
      totalSgst: D(0),
      totalIgst: D(0),
      items: [],
    });
    expect(fromReceipt.map((l) => [l.key, l.amount.toFixed(2)])).toEqual([
      ['stock_received_not_billed', '300.00'],
      ['purchase_variance', '15.00'],
      ['creditors', '-315.00'],
    ]);
    const standalone = billVoucherLines({
      shopId: 's',
      supplierId: 'v',
      goodsReceiptId: null,
      totalValue: D(12300),
      varianceAmount: D(0),
      totalCgst: D(900),
      totalSgst: D(900),
      totalIgst: D(0),
      totalCess: D(500),
      items: [{ accountId: 'rent', taxableValue: D(10000) }],
    });
    expect(standalone.map((l) => [l.key ?? l.accountId, l.amount.toFixed(2)])).toEqual([
      ['rent', '10000.00'],
      ['input_cgst', '900.00'],
      ['input_sgst', '900.00'],
      ['input_igst', '0.00'],
      ['input_cess', '500.00'],
      ['creditors', '-12300.00'],
    ]);
    expect(standalone.reduce((s, l) => s.add(l.amount), D(0)).toFixed(2)).toBe('0.00');

    // With a purchase tax template: its accounts take the input tax it maps; the rest goes to the defaults.
    const templated = billVoucherLines(
      { shopId: 's', supplierId: 'v', goodsReceiptId: null, totalValue: D(11800), varianceAmount: D(0), totalCgst: D(900), totalSgst: D(900), totalIgst: D(0), items: [{ accountId: 'rent', taxableValue: D(10000) }] },
      { CGST: 'input-cgst-services', SGST: 'input-sgst-services' },
    );
    expect(templated.filter((l) => !l.amount.eq(0)).map((l) => l.key ?? l.accountId)).toEqual(['rent', 'input-cgst-services', 'input-sgst-services', 'creditors']);
  });
});
