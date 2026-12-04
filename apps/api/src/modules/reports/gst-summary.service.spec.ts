import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CreditNoteStatus, InvoiceStatus, Prisma, RoleName } from '@prisma/client';
import { GstSummaryService } from './gst-summary.service';

const d = (value: number | string) => new Prisma.Decimal(value);

function setup(invoices: unknown[] = [], credits: unknown[] = []) {
  const prisma = {
    invoiceHeader: { findMany: jest.fn().mockResolvedValue(invoices) },
    creditNote: { findMany: jest.fn().mockResolvedValue(credits) },
  };
  return { service: new GstSummaryService(prisma as never), prisma };
}

const owner = { id: 'u', companyId: 'co', role: RoleName.OWNER, shopId: null, tenantShopIds: ['s1', 's2'], permissions: ['report:view'] } as any;
const storeUser = { ...owner, role: RoleName.SHOP_USER, shopId: 's1' };

// An invoice line as stored when it was issued: 18% intra-state, split CGST/SGST.
const issuedInvoice = {
  invoiceNumber: 'INV-1',
  taxAmount: d('36.00'),
  customer: { taxId: null },
  items: [
    { hsnCode: '8471', quantity: d(2), gstRate: d(18), taxableValue: d('200.00'), cgstAmount: d('18.00'), sgstAmount: d('18.00'), igstAmount: d(0), cessAmount: d(0) },
  ],
  salesOrder: null,
};

describe('GST summary from stored document lines', () => {
  it('counts issued documents only, so drafts carry no liability or reversal', async () => {
    const { service, prisma } = setup();
    await service.summary(owner, '2026-11-01', '2026-11-30');
    expect(prisma.invoiceHeader.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: { notIn: [InvoiceStatus.VOID, InvoiceStatus.DRAFT] }, isOpening: false }),
    }));
    expect(prisma.creditNote.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: { notIn: [CreditNoteStatus.VOID, CreditNoteStatus.DRAFT] } }),
    }));
  });

  it('reconciles outward tax with the invoice lines and nets off credit notes', async () => {
    const credit = { amount: d('59.00'), taxableValue: d('50.00'), cgstAmount: d('4.50'), sgstAmount: d('4.50'), igstAmount: d(0), cessAmount: d(0) };
    const { service } = setup([issuedInvoice], [credit]);
    const result = await service.summary(owner, '2026-11-01', '2026-11-30');

    expect(result.outward).toEqual(expect.objectContaining({ invoices: 1, taxable: 200, cgst: 18, sgst: 18, igst: 0, tax: 36 }));
    expect(result.creditNotes).toEqual(expect.objectContaining({ count: 1, taxable: 50, cgst: 4.5, sgst: 4.5, tax: 9 }));
    expect(result.net).toEqual(expect.objectContaining({ taxable: 150, cgst: 13.5, sgst: 13.5, tax: 27 }));
    expect(result.byRate).toEqual([expect.objectContaining({ rate: 18, taxable: 200, tax: 36 })]);
    expect(result.hsn).toEqual([expect.objectContaining({ hsnCode: '8471', quantity: 2, tax: 36 })]);
    expect(result.reconciliation.unreconciledInvoices).toEqual([]);
  });

  it('uses the tax stored on the line, never a rate recomputed from today’s settings', async () => {
    // The line was taxed at 12% when issued; its stored amounts must be reported as-is.
    const historical = {
      ...issuedInvoice,
      invoiceNumber: 'INV-OLD',
      taxAmount: d('24.00'),
      items: [{ ...issuedInvoice.items[0], gstRate: d(12), cgstAmount: d('12.00'), sgstAmount: d('12.00') }],
    };
    const { service } = setup([historical]);
    const result = await service.summary(owner, '2026-01-01', '2026-01-31');
    expect(result.byRate).toEqual([expect.objectContaining({ rate: 12, tax: 24 })]);
    expect(result.outward.tax).toBe(24);
  });

  it('flags an invoice whose header tax does not match its lines', async () => {
    const { service } = setup([{ ...issuedInvoice, taxAmount: d('40.00') }]);
    const result = await service.summary(owner, '2026-11-01', '2026-11-30');
    expect(result.reconciliation.unreconciledInvoices).toEqual([{ invoiceNumber: 'INV-1', headerTax: 40, lineTax: 36 }]);
  });

  it.each([
    ['2026-02-30', '2026-03-01'],
    ['01/11/2026', '2026-11-30'],
    ['2026-11-30', '2026-11-01'],
    ['', '2026-11-30'],
  ])('rejects %s..%s before reading invoices', async (from, to) => {
    const { service, prisma } = setup();
    await expect(service.summary(owner, from, to)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.invoiceHeader.findMany).not.toHaveBeenCalled();
  });

  it('rejects another store for a store user and keeps them on their own store', async () => {
    const { service, prisma } = setup();
    await expect(service.summary(storeUser, '2026-11-01', '2026-11-30', 's2')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.invoiceHeader.findMany).not.toHaveBeenCalled();

    await service.summary(storeUser, '2026-11-01', '2026-11-30');
    expect(prisma.invoiceHeader.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ shop: { id: { in: ['s1'] }, companyId: 'co' } }),
    }));
  });

  it('rejects a store outside the organisation for an owner', async () => {
    const { service } = setup();
    await expect(service.summary(owner, '2026-11-01', '2026-11-30', 'foreign')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('GST summary default range', () => {
  it("covers the 30 days up to the company's today, already the next day in India after 18:30 UTC", async () => {
    jest.useFakeTimers({ now: new Date('2026-12-03T20:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const prisma = { tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) } };
      const service = new GstSummaryService(prisma as never);
      await expect(service.defaultRange({ companyId: 'c-1' } as never)).resolves.toEqual({ from: '2026-11-05', to: '2026-12-04' });
    } finally {
      jest.useRealTimers();
    }
  });
});
