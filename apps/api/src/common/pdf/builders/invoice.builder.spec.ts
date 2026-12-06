import { Prisma } from '@prisma/client';
import { buildInvoicePdfViewModel, renderInvoiceHtml, type loadInvoiceForPdf } from './invoice.builder';

type LoadedInvoice = Awaited<ReturnType<typeof loadInvoiceForPdf>>;
const D = (n: number) => new Prisma.Decimal(n);

const prisma = {
  shop: {
    findUnique: jest.fn().mockResolvedValue({
      shopName: 'Headquarters',
      address: '12, Anna Salai, Teynampet\nChennai, Tamil Nadu 600018',
      email: 'accounts@ravi.in',
      taxId: '33ABCDE1234F1Z5',
      companyId: 'co',
      company: { companyName: 'Ravi & Sons', address: null },
    }),
  },
  einvoiceDocument: { findUnique: jest.fn().mockResolvedValue(null) },
} as never;

function invoice(over: Partial<Record<string, unknown>>): LoadedInvoice {
  return {
    id: 'inv-1',
    shopId: 'shop-1',
    invoiceNumber: 'INV-45',
    invoiceDate: new Date('2026-11-26'),
    dueDate: new Date('2026-12-26'),
    kind: 'INVOICE',
    invoiceType: 'REGULAR',
    status: 'ISSUED',
    currency: 'INR',
    pricesIncludeTax: false,
    placeOfSupply: '33',
    discountAmount: D(0),
    taxAmount: D(0),
    totalValue: D(1200),
    paidValue: D(0),
    totalCgst: D(0),
    totalSgst: D(0),
    totalIgst: D(0),
    totalCess: D(0),
    remarks: null,
    exportCountry: null,
    exportPortCode: null,
    shippingBillNumber: null,
    shippingBillDate: null,
    lut: null,
    againstInvoice: null,
    salesOrder: null,
    customer: { customerName: 'Global Foods', street: '200 Market St', city: 'Dubai', country: 'United Arab Emirates' },
    items: [
      {
        description: 'Ceylon Tea 250g',
        hsnCode: '0902',
        quantity: D(500),
        uom: 'unit',
        entryUom: null,
        entryQuantity: null,
        entryRate: null,
        unitPrice: D(2.4),
        taxableValue: D(1200),
        lineValue: D(1200),
        gstRate: D(0),
        cgstAmount: D(0),
        sgstAmount: D(0),
        igstAmount: D(0),
        cessAmount: D(0),
        product: { productCode: 'TEA-1' },
      },
    ],
    ...over,
  } as unknown as LoadedInvoice;
}

describe('invoice PDF', () => {
  it('prints an export on the commercial invoice form', async () => {
    const vm = await buildInvoicePdfViewModel(
      prisma,
      invoice({
        invoiceType: 'EXPORT_UNDER_LUT',
        currency: 'USD',
        exportCountry: 'AE',
        exportPortCode: 'INMAA1',
        shippingBillNumber: '7781234',
        shippingBillDate: new Date('2026-11-25'),
        lut: { referenceNumber: 'AD33' },
      }),
    );
    expect(vm.variant).toBe('commercial');
    expect(vm.commercial).toMatchObject({
      invoiceNumber: 'INV-45',
      countryOfOrigin: 'India',
      finalDestination: 'United Arab Emirates',
      exportRoute: 'Port INMAA1',
      termsOfPayment: 'Payment is due within 30 days.',
      blAwbNumber: '',
    });
    expect(vm.commercial?.lines[0]).toMatchObject({ qty: '500 unit', description: 'Ceylon Tea 250g', hsn: '0902' });
    const html = renderInvoiceHtml(vm);
    expect(html).toContain('<h1>COMMERCIAL INVOICE</h1>');
    expect(html).toContain('Shipping Bill No. 7781234');
    expect(html).toContain('LUT AD33');
  });

  it('prints other invoices in the house format, with the payment line from the due date', async () => {
    const vm = await buildInvoicePdfViewModel(prisma, invoice({}));
    expect(vm.variant).toBe('standard');
    expect(vm.commercial).toBeUndefined();
    expect(vm.paymentTerms).toBe('Payment is due within 30 days.');
    const html = renderInvoiceHtml(vm);
    expect(html).toContain('<div class="title">TAX INVOICE</div>');
    expect(html).toContain('<div class="co-name">Ravi &amp; Sons</div>');
    expect(html).toContain('Payment is due within 30 days.');
  });

  it("bills a walk-in buyer by their own name, with the mobile number when given", async () => {
    const walkIn = { customer: { customerName: 'Walk-in customer', customerCode: 'WALK-IN', street: null, city: null, country: null } };
    const vm = await buildInvoicePdfViewModel(prisma, invoice({ ...walkIn, walkInName: 'Ravi Kumar', walkInPhone: '+919876543210' }));
    expect(vm.partyName).toBe('Ravi Kumar');
    expect(vm.partyLines).toEqual(['Mobile: +919876543210']);
    const noPhone = await buildInvoicePdfViewModel(prisma, invoice({ ...walkIn, walkInName: 'Ravi Kumar', walkInPhone: null }));
    expect(noPhone.partyName).toBe('Ravi Kumar');
    expect(noPhone.partyLines).toEqual([]);
    expect(renderInvoiceHtml(vm)).toContain('Ravi Kumar');
  });
});
