import { billTotals, checkPaymentReceipt, checkPurchaseBill, close, hasErrors, lineBase, lineTax } from './intake-checks';
import type { PurchaseBillData } from './intake.schemas';

const line = (over: Partial<PurchaseBillData['lines'][number]> = {}): PurchaseBillData['lines'][number] => ({
  name: 'Brake oil 250 ml', code: null, hsn: null, quantity: 10, unit: 'PCS', rate: 120, discount: null, taxRate: 18, taxAmount: null, amount: null, batch: null, expiry: '2028-01-31', ...over,
});
const bill = (over: Partial<PurchaseBillData> = {}): PurchaseBillData => ({
  supplier: { name: 'Sri Balaji Traders', gstin: '33AABCS1429B1Z5', phone: null, address: null },
  invoiceNumber: 'SBT-118',
  invoiceDate: '2026-12-01',
  lines: [line(), line({ name: 'Coolant 1 L', quantity: 3, rate: 250.5, discount: 1.5, taxRate: 5 })],
  subtotal: 1950,
  taxTotal: 253.45,
  roundOff: -0.45,
  grandTotal: 2203,
  ...over,
});
const today = new Date('2026-12-09T00:00:00Z');

describe('tax and total checks', () => {
  it('works out line value and tax', () => {
    expect(lineBase(line({ quantity: 3, rate: 250.5, discount: 1.5 }))).toBe(750);
    expect(lineTax(line({ quantity: 3, rate: 250.5, discount: 1.5, taxRate: 5 }))).toBe(37.5);
    expect(lineTax(line({ taxAmount: 215.99 }))).toBe(215.99);
  });

  it('adds up a bill: subtotal, GST and round-off', () => {
    expect(billTotals(bill())).toEqual({ subtotal: 1950, tax: 253.5, total: 2203.05 });
  });

  it('passes a bill whose numbers agree (within rupee rounding)', () => {
    const issues = checkPurchaseBill(bill(), today);
    expect(hasErrors(issues)).toBe(false);
  });

  it('flags a subtotal, tax or grand total that does not add up', () => {
    const issues = checkPurchaseBill(bill({ subtotal: 1800, taxTotal: 300, grandTotal: 2500 }), today);
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(['subtotal_mismatch', 'tax_mismatch', 'total_mismatch']));
    expect(hasErrors(issues)).toBe(true);
  });

  it('warns about a rate that is not a GST rate, or line tax that is not that rate', () => {
    const issues = checkPurchaseBill(bill({ lines: [line({ taxRate: 17, taxAmount: 100 })], subtotal: 1200, taxTotal: 100, roundOff: 0, grandTotal: 1300 }), today);
    expect(issues.find((i) => i.code === 'line_tax_rate')?.severity).toBe('warning');
    expect(issues.find((i) => i.code === 'line_tax_mismatch')?.severity).toBe('warning');
  });

  it('flags a printed line amount that is neither before nor after tax', () => {
    const issues = checkPurchaseBill(bill({ lines: [line({ amount: 999 })], subtotal: 1200, taxTotal: 216, roundOff: 0, grandTotal: 1416 }), today);
    expect(issues.map((i) => i.code)).toContain('line_amount_mismatch');
    const ok = checkPurchaseBill(bill({ lines: [line({ amount: 1416 })], subtotal: 1200, taxTotal: 216, roundOff: 0, grandTotal: 1416 }), today);
    expect(ok.map((i) => i.code)).not.toContain('line_amount_mismatch');
  });

  it('needs an invoice number and a supplier, and refuses future dates', () => {
    const issues = checkPurchaseBill(bill({ invoiceNumber: null, invoiceDate: '2027-01-15', supplier: { name: null, gstin: null, phone: null, address: null } }), today);
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(['invoice_number_missing', 'invoice_date_future', 'supplier_missing']));
  });

  it('warns when a GSTIN is not valid', () => {
    const issues = checkPurchaseBill(bill({ supplier: { name: 'X', gstin: '33AABCS1429B1Z9', phone: null, address: null } }), today);
    expect(issues.find((i) => i.code === 'supplier_gstin_invalid')?.severity).toBe('warning');
  });

  it('flags a discount larger than the line', () => {
    const issues = checkPurchaseBill(bill({ lines: [line({ discount: 5000 })], subtotal: null, taxTotal: null, grandTotal: null }), today);
    expect(issues.find((i) => i.code === 'line_negative')?.severity).toBe('error');
  });

  it('treats ₹1, or 0.1% of a large amount, as equal', () => {
    expect(close(1416, 1416.9)).toBe(true);
    expect(close(100000, 100090)).toBe(true);
    expect(close(100000, 100400)).toBe(false);
    expect(close(1416, 1420)).toBe(false);
  });

  it('refuses a payment dated in the future', () => {
    const issues = checkPaymentReceipt({ payer: { name: 'A', gstin: null, phone: null, address: null }, amount: 10, paymentDate: '2027-02-01', method: null, reference: null, invoiceNumber: null }, today);
    expect(issues.map((i) => i.code)).toEqual(['payment_date_future', 'reference_missing']);
  });
});
