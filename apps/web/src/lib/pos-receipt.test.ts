import { describe, expect, it } from 'vitest';
import { receiptHtml, type Receipt } from './pos-receipt';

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
    expect(html).toContain('Paid (Cash)');
    expect(html).toContain('No returns after 7 days');
  });

  it('uses A4 paper and a plain font for the A4 format', () => {
    const html = receiptHtml({ ...receipt, format: 'A4', footer: null });
    expect(html).toContain('size: A4');
    expect(html).toContain('system-ui');
    expect(html).not.toContain('class="rule"></div><div class="c">');
  });
});
