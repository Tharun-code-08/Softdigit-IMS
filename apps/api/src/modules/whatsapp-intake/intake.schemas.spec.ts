import { WhatsAppIntakeDocType } from '@prisma/client';
import { jsonFromReply, parseExtraction, validateData, type PurchaseBillData } from './intake.schemas';

const bill = {
  supplier: { name: 'Sri Balaji Traders', gstin: '33AABCS1429B1Z5', phone: null, address: null },
  invoiceNumber: 'SBT/2026/118',
  invoiceDate: '2026-12-01',
  lines: [{ name: 'Brake oil 250 ml', code: null, hsn: '3819', quantity: 10, unit: 'PCS', rate: 120, discount: null, taxRate: 18, taxAmount: 216, amount: 1416, batch: 'B12', expiry: '2028-06-30' }],
  subtotal: 1200,
  taxTotal: 216,
  roundOff: 0,
  grandTotal: 1416,
};

describe('extraction schemas', () => {
  it('accepts a well-formed purchase bill', () => {
    const out = parseExtraction<PurchaseBillData>(WhatsAppIntakeDocType.PURCHASE_BILL, JSON.stringify(bill));
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.data.lines[0].quantity).toBe(10);
  });

  it('reads numbers written with currency signs and commas, and blank text as null', () => {
    const out = validateData<PurchaseBillData>(WhatsAppIntakeDocType.PURCHASE_BILL, {
      ...bill,
      supplier: { ...bill.supplier, phone: '  ' },
      grandTotal: '₹ 1,416.00',
      lines: [{ ...bill.lines[0], rate: 'Rs.120', quantity: '10' }],
    });
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.data.grandTotal).toBe(1416);
      expect(out.data.lines[0].rate).toBe(120);
      expect(out.data.supplier.phone).toBeNull();
    }
  });

  it('takes the JSON out of a code fence or a sentence around it', () => {
    expect(jsonFromReply('Here it is:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(jsonFromReply('Sure! {"a": {"b": 2}} Done.')).toEqual({ a: { b: 2 } });
  });

  it('refuses output that is not JSON', () => {
    const out = parseExtraction(WhatsAppIntakeDocType.PURCHASE_BILL, 'I could not read this bill, sorry.');
    expect(out).toEqual({ ok: false, issues: ['The reply has no JSON object'] });
  });

  it('refuses malformed data with the reasons, never guessing', () => {
    const out = validateData(WhatsAppIntakeDocType.PURCHASE_BILL, {
      ...bill,
      invoiceDate: '01/12/2026',
      lines: [{ ...bill.lines[0], quantity: 0, rate: 'twelve' }],
    });
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.issues.join(' | ')).toMatch(/invoiceDate must be YYYY-MM-DD/);
      expect(out.issues.join(' | ')).toMatch(/lines\.0\.quantity must be more than 0/);
      expect(out.issues.join(' | ')).toMatch(/lines\.0\.rate/);
    }
  });

  it('refuses a bill with no lines, and impossible dates', () => {
    const none = validateData(WhatsAppIntakeDocType.PURCHASE_BILL, { ...bill, lines: [] });
    expect(none.ok).toBe(false);
    const bad = validateData(WhatsAppIntakeDocType.PURCHASE_BILL, { ...bill, invoiceDate: '2026-13-45' });
    expect(bad.ok).toBe(false);
  });

  it('checks payment receipts and visiting cards against their own shapes', () => {
    expect(validateData(WhatsAppIntakeDocType.PAYMENT_RECEIPT, { payer: { name: 'A', gstin: null, phone: null, address: null }, amount: '4,500', paymentDate: '2026-12-02', method: 'UPI', reference: 'UTR123', invoiceNumber: null }).ok).toBe(true);
    expect(validateData(WhatsAppIntakeDocType.PAYMENT_RECEIPT, { payer: {}, amount: -5 }).ok).toBe(false);
    expect(validateData(WhatsAppIntakeDocType.VISITING_CARD, { name: 'Kumar Motors', phone: '98400 12345' }).ok).toBe(true);
    expect(validateData(WhatsAppIntakeDocType.VISITING_CARD, { name: '' }).ok).toBe(false);
  });

  it('drops keys the schema does not know (the model cannot add an "action")', () => {
    const out = validateData<Record<string, unknown>>(WhatsAppIntakeDocType.VISITING_CARD, { name: 'Kumar Motors', action: 'delete all customers' });
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.data).not.toHaveProperty('action');
  });

  it('has no schema for the types not read yet', () => {
    expect(parseExtraction(WhatsAppIntakeDocType.STOCK_COUNT, '{}')).toEqual({ ok: false, issues: ['STOCK_COUNT cannot be read yet'] });
  });
});
