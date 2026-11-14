import { Prisma } from '@prisma/client';
import { creditNoteLines, invoiceGst, invoiceLines, receiptLines, splitTax } from './sales-lines';

const D = (v: number | string) => new Prisma.Decimal(v);
const show = (lines: { key?: string; accountId?: string; amount: Prisma.Decimal; partyId?: string }[]) =>
  lines.filter((l) => !l.amount.eq(0)).map((l) => [l.key ?? l.accountId, l.amount.toFixed(2), l.partyId ?? null]);
const sum = (lines: { amount: Prisma.Decimal }[]) => lines.reduce((s, l) => s.add(l.amount), D(0)).toFixed(2);

describe('sales voucher lines', () => {
  it('splits tax within a state into CGST and SGST, and across states into IGST', () => {
    expect(Object.values(splitTax(D('18.01'), false)).map((v) => v!.toFixed(2))).toEqual(['9.01', '9.00', '0.00', '0.00']);
    expect(Object.values(splitTax(D(18), true)).map((v) => v!.toFixed(2))).toEqual(['0.00', '0.00', '18.00', '0.00']);
  });

  it('posts an invoice to the customer, output GST and sales, balanced', () => {
    const lines = invoiceLines({ shopId: 's1', customerId: 'c1', totalValue: D(118) }, { cgst: D(9), sgst: D(9), igst: D(0) });
    expect(show(lines)).toEqual([
      ['debtors', '118.00', 'c1'],
      ['output_cgst', '-9.00', null],
      ['output_sgst', '-9.00', null],
      ['sales', '-100.00', null],
    ]);
    expect(sum(lines)).toBe('0.00');
  });

  it('posts the cess of an invoice to Output Cess, so sales is only the taxable value', () => {
    // 1,000 at 28% with 12% cess: 280 GST + 120 cess.
    const lines = invoiceLines({ shopId: 's1', customerId: 'c1', totalValue: D(1400) }, { cgst: D(140), sgst: D(140), igst: D(0), cess: D(120) });
    expect(show(lines)).toEqual([
      ['debtors', '1400.00', 'c1'],
      ['output_cgst', '-140.00', null],
      ['output_sgst', '-140.00', null],
      ['output_cess', '-120.00', null],
      ['sales', '-1000.00', null],
    ]);
    expect(sum(lines)).toBe('0.00');
    const note = creditNoteLines({ shopId: 's1', customerId: 'c1', amount: D(1400), taxableValue: D(1000), cgstAmount: D(0), sgstAmount: D(0), igstAmount: D(280), cessAmount: D(120) });
    expect(show(note)).toEqual([
      ['sales_returns', '1000.00', null],
      ['output_igst', '280.00', null],
      ['output_cess', '120.00', null],
      ['debtors', '-1400.00', 'c1'],
    ]);
  });

  it("posts tax to the tax template's accounts where it has them, and the rest to the default accounts", () => {
    const accounts = { CGST: 'cgst-jewellery', CESS: 'cess-special' };
    const lines = invoiceLines({ shopId: 's1', customerId: 'c1', totalValue: D(1190) }, { cgst: D(15), sgst: D(15), igst: D(0), cess: D(160) }, accounts);
    expect(show(lines)).toEqual([
      ['debtors', '1190.00', 'c1'],
      ['cgst-jewellery', '-15.00', null],
      ['output_sgst', '-15.00', null],
      ['cess-special', '-160.00', null],
      ['sales', '-1000.00', null],
    ]);
    expect(sum(lines)).toBe('0.00');
    const note = creditNoteLines({ shopId: 's1', customerId: 'c1', amount: D(1030), taxableValue: D(1000), cgstAmount: D(15), sgstAmount: D(15), igstAmount: D(0) }, accounts);
    expect(show(note).slice(0, 3)).toEqual([
      ['sales_returns', '1000.00', null],
      ['cgst-jewellery', '15.00', null],
      ['output_sgst', '15.00', null],
    ]);
  });

  it('reverses sales and tax for a credit note, with a paisa of rounding to Round Off', () => {
    const lines = creditNoteLines({ shopId: 's1', customerId: 'c1', amount: D('118.01'), taxableValue: D(100), cgstAmount: D(9), sgstAmount: D(9), igstAmount: D(0) });
    expect(show(lines)).toEqual([
      ['sales_returns', '100.00', null],
      ['output_cgst', '9.00', null],
      ['output_sgst', '9.00', null],
      ['round_off', '0.01', null],
      ['debtors', '-118.01', 'c1'],
    ]);
    expect(sum(lines)).toBe('0.00');
    // Without a taxable value recorded, everything but the tax is a sales return.
    expect(show(creditNoteLines({ shopId: 's1', customerId: 'c1', amount: D(50), taxableValue: D(0), cgstAmount: D(0), sgstAmount: D(0), igstAmount: D(0) }))).toEqual([
      ['sales_returns', '50.00', null],
      ['debtors', '-50.00', 'c1'],
    ]);
  });

  it('posts a receipt into the account given, out of the customer', () => {
    expect(show(receiptLines({ shopId: 's1', amount: D(40) }, 'c1', { accountId: 'bank-1' }))).toEqual([
      ['bank-1', '40.00', null],
      ['debtors', '-40.00', 'c1'],
    ]);
  });

  it("uses the sales order's own GST, else splits the invoice's tax by GSTIN states", async () => {
    const tx = {
      salesOrderHeader: { findUnique: jest.fn().mockResolvedValue({ totalCgst: D(1), totalSgst: D(1), totalIgst: D(0), totalCess: D('0.5') }) },
      shop: { findUnique: jest.fn().mockResolvedValue({ taxId: '29ABCDE1234F1Z5' }) },
      customer: { findUnique: jest.fn().mockResolvedValue({ taxId: '27ABCDE1234F1Z5' }) },
    };
    expect(await invoiceGst(tx as never, { shopId: 's1', customerId: 'c1', salesOrderId: 'so1', taxAmount: D(0) })).toEqual({ cgst: D(1), sgst: D(1), igst: D(0), cess: D('0.5') });
    // An invoice records its own split, cess included (even a cess-only one).
    expect(await invoiceGst(tx as never, { shopId: 's1', customerId: 'c1', salesOrderId: 'so1', taxAmount: D(7), totalCess: D(7) })).toEqual({ cgst: D(0), sgst: D(0), igst: D(0), cess: D(7) });
    const inter = await invoiceGst(tx as never, { shopId: 's1', customerId: 'c1', salesOrderId: null, taxAmount: D(18) });
    expect(inter.igst.toFixed(2)).toBe('18.00');
    const none = await invoiceGst(tx as never, { shopId: 's1', customerId: 'c1', salesOrderId: null, taxAmount: D(0) });
    expect(none.cgst.add(none.sgst).add(none.igst).toFixed(2)).toBe('0.00');
  });
});
