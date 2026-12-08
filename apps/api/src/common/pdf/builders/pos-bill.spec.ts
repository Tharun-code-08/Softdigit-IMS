import { posBillFilename, posBillHtml, type PosBill } from './pos-bill';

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

  it('makes a safe file name', () => {
    expect(posBillFilename('INV/26/0042')).toBe('Bill-INV-26-0042.pdf');
  });
});
