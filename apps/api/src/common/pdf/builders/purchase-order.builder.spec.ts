import { buildPurchaseOrderPdfViewModel } from './purchase-order.builder';

describe('purchase order PDF lines (B3.1b-2)', () => {
  const prisma: any = {
    company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Buyer Co' }) },
    supplier: { findFirst: jest.fn().mockResolvedValue(null) },
    shop: { findUnique: jest.fn().mockResolvedValue({ shopName: 'MG Road' }) },
  };
  const po = {
    poNumber: 'PO-1',
    poDate: new Date('2026-11-24'),
    shopId: 's1',
    supplier: 'Box supplier',
    remarks: null,
    totalValue: 1320,
    items: [
      // Ordered as 1 BOX at 100 of a product kept in pieces, 12 to a box: stored as 12 at 8.33, worth 100.
      { productId: 'p1', orderQty: 12, rate: 8.33, lineValue: 100, entryUom: 'BOX', entryQuantity: 1, entryRate: 100, product: { productCode: 'SKU-1', description: 'Widget' } },
      { productId: 'p2', orderQty: 4, rate: 305, lineValue: 1220, entryUom: null, product: { productCode: 'SKU-2', description: 'Gadget' } },
    ],
  };

  it('prints a line ordered in another unit as ordered, worth its stored value', async () => {
    const model = await buildPurchaseOrderPdfViewModel(prisma, po as never, 'c1');
    const [boxes, plain] = model.lines as Array<{ qty: string; unitPrice: string; total: string }>;
    expect(boxes.qty).toBe('1 BOX');
    expect(boxes.unitPrice).toContain('100');
    // 100, not 12 × 8.33 = 99.96.
    expect(boxes.total).toContain('100.00');
    expect(boxes.total).not.toContain('99.96');
    expect(plain.qty).toBe('4');
    expect(plain.total).toContain('1,220.00');
  });

  it("prints a one-time supplier's own name and contact details, not the shared record", async () => {
    prisma.supplier.findFirst.mockClear();
    const model = await buildPurchaseOrderPdfViewModel(
      prisma,
      { ...po, supplier: 'One Time Supplier', oneTimeSupplierName: 'Ravi Traders', oneTimeSupplierPhone: '9876543210', oneTimeSupplierEmail: 'ravi@example.com' } as never,
      'c1',
    );
    expect(model.supplierTitle).toBe('Ravi Traders');
    expect(model.supplierLines).toEqual(['Mobile: 9876543210', 'Email: ravi@example.com']);
    expect(prisma.supplier.findFirst).not.toHaveBeenCalled();
  });
});

describe('purchase order PDF GST', () => {
  const remarksWith = (doc: object) => `Deliver soon\n<!--PO_DOCUMENT:${JSON.stringify(doc)}-->`;
  const prismaFor = (supplierTaxId: string | null): any => ({
    company: {
      findUnique: jest.fn().mockResolvedValue({
        companyName: 'Old Name',
        address: 'Old street',
        brandingProfile: { companyName: 'Jayam Battery', address: '12 Main Road\nCoimbatore', gstNumber: '33ABCDE1234F1Z5' },
      }),
    },
    supplier: { findFirst: jest.fn().mockResolvedValue({ supplierName: 'Amara', taxId: supplierTaxId }) },
    shop: { findUnique: jest.fn().mockResolvedValue({ shopName: 'HQ', address: null, taxId: null, brandingProfile: null }) },
  });
  // Two service lines share one placeholder product (SVC-1) and are saved by position and description.
  const po = {
    poNumber: 'PO-2',
    poDate: new Date('2026-12-01'),
    shopId: 's1',
    supplier: 'Amara',
    remarks: remarksWith({
      lineItemTaxes: [
        { lineIndex: 0, productId: 'p1', taxPercent: 28 },
        { lineIndex: 1, lineDescription: 'Fitting charges', taxPercent: 18 },
        { lineIndex: 2, lineDescription: 'Transport', taxPercent: 5 },
      ],
    }),
    totalValue: 0,
    items: [
      { productId: 'p1', orderQty: 1, rate: 1000, lineValue: 1000, product: { productCode: 'BAT-1', description: 'Battery', hsnCode: '8507' } },
      { productId: 'svc', lineDescription: 'Fitting charges', orderQty: 1, rate: 100, lineValue: 100, product: { productCode: 'SVC-1', description: 'Service line (PO)', hsnCode: null } },
      { productId: 'svc', lineDescription: 'Transport', orderQty: 2, rate: 50, lineValue: 100, product: { productCode: 'SVC-1', description: 'Service line (PO)', hsnCode: null } },
    ],
  };

  it('gives each service line its own GST rate and prints the HSN', async () => {
    const model = await buildPurchaseOrderPdfViewModel(prismaFor(null), po as never, 'c1');
    expect(model.lines.map((l) => l.taxPercent)).toEqual(['28.00%', '18.00%', '5.00%']);
    expect(model.lines.map((l) => l.description)).toEqual(['Battery', 'Fitting charges', 'Transport']);
    expect(model.lines[0].hsn).toBe('8507');
    expect(model.lines.map((l) => l.code)).toEqual(['BAT-1', 'Service', 'Service']);
    // 280 + 18 + 5
    expect(model.taxTotal).toContain('303.00');
    expect(model.grandTotal).toContain('1,503.00');
  });

  it('prints the branding name, address and GSTIN, and the supplier GSTIN', async () => {
    const model = await buildPurchaseOrderPdfViewModel(prismaFor('33AAAAA0000A1Z1'), po as never, 'c1');
    expect(model.buyerName).toBe('Jayam Battery');
    expect(model.buyerLines).toEqual(['12 Main Road', 'Coimbatore', 'GSTIN: 33ABCDE1234F1Z5']);
    expect(model.supplierLines).toContain('GSTIN: 33AAAAA0000A1Z1');
  });

  it('splits GST into CGST and SGST in the same state, IGST across states', async () => {
    const same = await buildPurchaseOrderPdfViewModel(prismaFor('33AAAAA0000A1Z1'), po as never, 'c1');
    expect(same.gstBreakup?.map((r) => r.label)).toEqual(['CGST', 'SGST']);
    expect(same.gstBreakup?.[0].value).toContain('151.50');
    const other = await buildPurchaseOrderPdfViewModel(prismaFor('29AAAAA0000A1Z1'), po as never, 'c1');
    expect(other.gstBreakup).toEqual([{ label: 'IGST', value: expect.stringContaining('303.00') }]);
  });
});
