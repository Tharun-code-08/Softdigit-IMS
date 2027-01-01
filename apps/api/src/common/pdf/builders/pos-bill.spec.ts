import { loadPosBill, posBillFilename, posBillHtml, type PosBill } from './pos-bill';

const bill: PosBill = {
  invoiceNumber: 'INV/26/0042',
  date: '8/12/2026, 10:15:00 am',
  orderNumber: 'SO-0042',
  seller: { name: 'Ram Stores Pvt Ltd', tradeName: 'Ram Stores', shopName: 'Main', address: '12 Anna Salai, Chennai', gstin: '33AAJCC9783E1ZE', pan: 'AAJCC9783E' },
  buyer: { name: 'Ravi <K>', phone: '9488300000', address: null, gstin: null },
  lines: [
    { description: 'Washing machine stand', hsn: '73269099', quantity: 1, rate: 702.54, discount: 0, amount: 702.54, taxRate: 18, taxAmount: 126.46, total: 829 },
    { description: 'Free bag', hsn: null, quantity: 1, rate: 0, discount: 0, amount: 0, taxRate: 0, taxAmount: 0, total: 0 },
  ],
  taxType: 'CGST+SGST',
  beforeTax: 702.54,
  tax: 126.46,
  total: 829,
  payments: [{ method: 'Cash', amount: 829 }],
  amountReceived: 1000,
  change: 171,
  footer: 'Thank you, visit again',
};

describe('POS bill', () => {
  it('lays the till bill out on an 80 mm roll with the sale’s details', () => {
    const html = posBillHtml(bill);
    expect(html).toContain('width: 80mm');
    expect(html).toContain('Tax Invoice/Bill of Supply/Cash Memo');
    expect(html).toContain('INV/26/0042');
    expect(html).toContain('Ravi &lt;K&gt;');
    expect(html).toContain('Phone: 9488300000');
    expect(html).toContain('1 × 702.54 = 702.54');
    expect(html).toContain('1 × free');
    expect(html).toContain('₹829.00');
    expect(html).toContain('Eight Hundred Twenty-nine only');
    expect(html).toContain('(Original for Recipient)');
    expect(html).toContain('Order Date:');
    expect(html).toMatch(/Paid by<\/td><td class="r">Cash/);
    expect(html).toContain('₹1,000.00');
    expect(html).toContain('₹171.00');
    expect(html).toContain('Authorized Signatory');
    expect(html).toContain('Thank you, visit again');
  });

  it('names a walk-in buyer with no name as a walk-in customer', () => {
    expect(posBillHtml({ ...bill, buyer: { name: null, phone: null, address: null, gstin: null } })).toContain('Walk-in customer');
  });

  it('says what is still owed in place of how it was paid', () => {
    const html = posBillHtml({ ...bill, payments: [], amountReceived: 829, change: 0, due: 829 });
    expect(html).toMatch(/Balance to pay<\/td><td class="r">₹829\.00/);
    expect(html).not.toContain('Paid by</td>');
  });

  it('names what was paid and what was credited when a credit settled the bill', () => {
    const part = posBillHtml({ ...bill, amountReceived: 829, change: 0, settled: { paid: 500, credited: 329 } });
    expect(part).toMatch(/<td>Paid<\/td><td class="r">₹500\.00/);
    expect(part).toMatch(/<td>Credited<\/td><td class="r">₹329\.00/);
    expect(part).not.toContain('Amount received');
    const whole = posBillHtml({ ...bill, payments: [], amountReceived: 829, change: 0, settled: { paid: 0, credited: 829 } });
    expect(whole).toMatch(/<td>Credited<\/td><td class="r">₹829\.00/);
    expect(whole).not.toContain('Paid by</td>');
  });

  it.each<[string, object, boolean, object | undefined]>([
    ['settled wholly by a credit note', { paidValue: 0, creditedValue: 1000 }, true, { paid: 0, credited: 1000 }],
    ['paid in part and credited for the rest', { paidValue: 600, creditedValue: 400 }, true, { paid: 600, credited: 400 }],
    ['paid in full', { paidValue: 1000, creditedValue: 0 }, true, undefined],
    // The copy WhatsApp sends of a till sale does not ask what is owed, and prints as before.
    ['printed without saying what is owed', { paidValue: 0, creditedValue: 1000 }, false, undefined],
  ])('reads a bill %s', async (_label, money, showDue, settled) => {
    const invoice = {
      invoiceNumber: 'INV-1', invoiceDate: new Date('2027-01-01'), createdAt: new Date('2027-01-01T05:00:00Z'), shopId: 's1', posShiftId: null, posAmountReceived: null,
      totalValue: 1000, taxAmount: 0, totalIgst: 0, walkInName: null, walkInPhone: null,
      customer: { customerName: 'Ravi', phone: null, street: null, city: null, state: null, postalCode: null, taxId: null, customerCode: 'C-1' },
      items: [], payments: [], salesOrder: null, ...money,
    };
    const prisma = {
      invoiceHeader: { findUnique: jest.fn().mockResolvedValue(invoice) },
      shop: { findUnique: jest.fn().mockResolvedValue({ shopName: 'Main', address: null, taxId: null, companyId: null, company: null, gstRegistration: null }) },
      posProfile: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    expect((await loadPosBill(prisma as never, 'inv-1', { showDue })).settled).toEqual(settled);
  });

  it('dates a bill by its own date, with the time only for one made on that day', async () => {
    const load = (invoiceDate: string, orderDate: string) => {
      const invoice = {
        invoiceNumber: 'INV-1', invoiceDate: new Date(invoiceDate), createdAt: new Date('2027-01-01T20:00:00Z'), shopId: 's1', posShiftId: null, posAmountReceived: null,
        paidValue: 0, totalValue: 0, taxAmount: 0, totalIgst: 0, walkInName: null, walkInPhone: null,
        customer: { customerName: 'Ravi', phone: null, street: null, city: null, state: null, postalCode: null, taxId: null, customerCode: 'C-1' },
        items: [], payments: [], salesOrder: { soNumber: 'SO-1', orderDate: new Date(orderDate), items: [] },
      };
      const prisma = {
        invoiceHeader: { findUnique: jest.fn().mockResolvedValue(invoice) },
        shop: { findUnique: jest.fn().mockResolvedValue({ shopName: 'Main', address: null, taxId: null, companyId: null, company: null, gstRegistration: null }) },
        posProfile: { findFirst: jest.fn().mockResolvedValue(null) },
      };
      return loadPosBill(prisma as never, 'inv-1');
    };
    // 20:00 UTC on the 1st is the 2nd in India: a bill of that day keeps its time.
    const sameDay = await load('2027-01-02', '2027-01-02');
    expect(sameDay.date).toContain('2/1/2027,');
    expect(sameDay.orderDate).toBeUndefined();
    const backDated = await load('2026-12-28', '2026-12-20');
    expect(backDated.date).toBe('28/12/2026');
    expect(backDated.orderDate).toBe('20/12/2026');
    expect(posBillHtml(backDated)).toContain('Order Date:</span> 20/12/2026');
  });

  it('prints the timing the till billed the sale for, kept in its remarks', async () => {
    const load = (remarks: string | null) => {
      const invoice = {
        invoiceNumber: 'INV-1', invoiceDate: new Date('2027-01-01'), createdAt: new Date('2027-01-01T07:30:00Z'), shopId: 's1', posShiftId: null, posAmountReceived: null, remarks,
        paidValue: 0, totalValue: 0, taxAmount: 0, totalIgst: 0, walkInName: 'Executive Sales', walkInPhone: null, customer: { customerCode: 'WALK-IN', customerName: 'Walk-in customer' },
        items: [], payments: [], salesOrder: { soNumber: 'SO-1', orderDate: new Date('2027-01-01'), items: [] },
      };
      const prisma = {
        invoiceHeader: { findUnique: jest.fn().mockResolvedValue(invoice) },
        shop: { findUnique: jest.fn().mockResolvedValue({ shopName: 'Main', address: null, taxId: null, companyId: null, company: null, gstRegistration: null }) },
        posProfile: { findFirst: jest.fn().mockResolvedValue(null) },
      };
      return loadPosBill(prisma as never, 'inv-1');
    };
    const timed = posBillHtml(await load('POS sale · Lunch (12:30 PM – 1:30 PM)'));
    expect(timed).toContain('<span class="strong">Timing:</span> Lunch (12:30 PM – 1:30 PM)');
    expect(timed).toContain('<div class="strong">Executive Sales</div>');
    for (const remarks of ['POS sale', 'Deliver by 5', null]) expect(posBillHtml(await load(remarks))).not.toContain('Timing:');
  });

  it('makes a safe file name', () => {
    expect(posBillFilename('INV/26/0042')).toBe('Bill-INV-26-0042.pdf');
  });
});
