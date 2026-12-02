import { describe, expect, it } from 'vitest';
import { amountInWords, receiptHtml, type Receipt } from './pos-receipt';

const receipt: Receipt = {
  shopName: 'MG Road <Store>',
  invoiceNumber: 'INV-7',
  date: '23/11/2026, 10:30',
  customerName: null,
  lines: [
    { description: 'Rice 5 kg', quantity: 2, rate: 100, amount: 200 },
    { description: 'Rice 5 kg', quantity: 1, rate: 0, amount: 0, free: true },
  ],
  beforeTax: 200,
  tax: 10,
  total: 210,
  method: 'Cash',
  footer: 'No returns after 7 days',
  format: 'THERMAL_80',
};

describe('receiptHtml', () => {
  it('prints the lines, totals, payment and footer, sized for the roll, with text escaped', () => {
    const html = receiptHtml(receipt);
    expect(html).toContain('width: 72mm');
    expect(html).toContain('MG Road &lt;Store&gt;');
    expect(html).toContain('2 × 100.00');
    expect(html).toContain('1 × free');
    expect(html).toContain('210.00');
    expect(html).toContain('Paid by');
    expect(html).toContain('Cash');
    expect(html).toContain('No returns after 7 days');
  });

  it('lays out a tax invoice: seller, buyer, numbers, a line table, amount in words, payment and change', () => {
    const html = receiptHtml({
      ...receipt,
      format: 'A4',
      seller: { name: 'Clicktech Retail Private Limited', address: 'Ponneri, Tamil Nadu 601206', gstin: '33AAJCC9783E1ZE', pan: 'AAJCC9783E' },
      buyer: { name: 'A Customer', address: 'Nellore, Andhra Pradesh 524222' },
      orderNumber: 'SO-12',
      taxType: 'IGST',
      lines: [{ description: 'Washing machine stand', hsn: '73269099', quantity: 1, rate: 702.54, amount: 702.54, taxRate: 18, taxAmount: 126.46, total: 829 }],
      beforeTax: 702.54,
      tax: 126.46,
      total: 829,
      amountReceived: 1000,
      change: 171,
    });
    expect(html).toContain('Tax Invoice/Bill of Supply/Cash Memo');
    expect(html).toContain('Sold By :');
    expect(html).toContain('PAN No:</span> AAJCC9783E');
    expect(html).toContain('GST Registration No:</span> 33AAJCC9783E1ZE');
    expect(html).toContain('Billing Address :');
    expect(html).toContain('Order Number:</span> SO-12');
    expect(html).toContain('Invoice Number :</span> INV-7');
    expect(html).toContain('<th>Unit Price</th><th>Discount</th><th>Qty</th><th>Net Amount</th><th>Tax Rate</th><th>Tax Type</th><th>Tax Amount</th><th>Total Amount</th>');
    expect(html).toContain('HSN: 73269099');
    expect(html).toContain('<td class="c">IGST</td>');
    expect(html).toContain('Eight Hundred Twenty-nine only');
    expect(html).toContain('Amount received</td><td class="r">₹1,000.00');
    expect(html).toContain('Change returned</td><td class="r">₹171.00');
    expect(html).toContain('For Clicktech Retail Private Limited:');
    expect(html).toContain('Authorized Signatory');
  });

  it('writes amounts in Indian words', () => {
    expect(amountInWords(829)).toBe('Eight Hundred Twenty-nine only');
    expect(amountInWords(125000.5)).toBe('One Lakh Twenty-five Thousand and Fifty Paise only');
    expect(amountInWords(23456789)).toBe('Two Crore Thirty-four Lakh Fifty-six Thousand Seven Hundred Eighty-nine only');
  });

  it('uses A4 paper and a plain font for the A4 format', () => {
    const html = receiptHtml({ ...receipt, format: 'A4', footer: null });
    expect(html).toContain('size: A4');
    expect(html).toContain('system-ui');
    expect(html).not.toContain('class="rule"></div><div class="c">');
  });
});
