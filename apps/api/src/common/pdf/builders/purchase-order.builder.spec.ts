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
