import { describe, expect, it } from 'vitest';
import { restoredValues } from './kit/form-values';
import {
  billReturnProblems,
  canOfferHandBack,
  creditRows,
  emptyBillReturn,
  emptyEntry,
  handBackProblem,
  isCashMethod,
  isEmptyBillReturn,
  mayReturnWithoutBill,
  NOTHING_CHOSEN,
  returnableStatus,
  returnItems,
  toReturnableBill,
  type ReturnableLine,
  type ReturnPreview,
  type ReturnEntries,
} from './bill-return';

const line = (patch: Partial<ReturnableLine> = {}): ReturnableLine => ({
  billLineNo: 1,
  productId: 'p1',
  productCode: 'A1',
  description: 'Rice 1kg',
  uom: 'PCS',
  isService: false,
  sold: 5,
  returned: 1,
  remaining: 4,
  netUnitPrice: 100,
  ...patch,
});

const typed = (quantity: string, price = '') => ({ ...emptyEntry(), quantity, price });

describe('what can come back on a bill', () => {
  it('reads the server’s answer, numbers sent as text included', () => {
    const bill = toReturnableBill({
      invoiceId: 'i1',
      shopId: 's1',
      customerId: 'c1',
      refusal: null,
      lines: [{ billLineNo: 2, productId: 'p', description: 'Dal', remaining: '3', netUnitPrice: '84.75', productCode: null }],
    });
    expect(bill.refusal).toBeNull();
    expect(bill.lines[0]).toMatchObject({ billLineNo: 2, remaining: 3, netUnitPrice: 84.75, productCode: '' });
  });

  it('sends the line and quantity, and no price the person did not lower', () => {
    expect(returnItems([line()], { '1': typed('2') }, new Set())).toEqual([{ productId: 'p1', billLineNo: 1, quantity: 2, condition: 'SELLABLE' }]);
    expect(returnItems([line()], { '1': typed('2', '100') }, new Set())?.[0]).not.toHaveProperty('unitPrice');
    expect(returnItems([line()], { '1': typed('1', '90.50') }, new Set())?.[0]).toMatchObject({ unitPrice: 90.5 });
  });

  it('refuses more than was billed, in price or in quantity', () => {
    const wrong = (entry: ReturnType<typeof typed>) => billReturnProblems([line()], { '1': entry }, new Set());
    expect(wrong(typed('1', '101'))).toEqual({ 'entries.1.price': expect.stringMatching(/At most 100.00/) });
    expect(wrong(typed('5'))).toEqual({ 'entries.1.quantity': expect.stringMatching(/Only 4/) });
    expect(Object.keys(wrong(typed('abc', 'x')))).toEqual(['entries.1.quantity', 'entries.1.price']);
    expect(returnItems([line()], { '1': typed('5') }, new Set())).toBeNull();
  });

  it('keeps the two lines of one product apart, and leaves out the untouched', () => {
    const lines = [line(), line({ billLineNo: 2, netUnitPrice: 80 })];
    expect(returnItems(lines, { '2': typed('1') }, new Set())).toEqual([{ productId: 'p1', billLineNo: 2, quantity: 1, condition: 'SELLABLE' }]);
    const untouched: ReturnEntries[] = [{ '1': typed('0') }, {}];
    for (const entries of untouched) expect([billReturnProblems(lines, entries, new Set()), returnItems(lines, entries, new Set())]).toEqual([{ entries: NOTHING_CHOSEN }, null]);
  });

  it('leaves out what was typed on a line that has since had everything returned', () => {
    const lines = [line({ remaining: 0 }), line({ billLineNo: 2 })];
    expect(returnItems(lines, { '1': typed('2'), '2': typed('1') }, new Set())).toEqual([{ productId: 'p1', billLineNo: 2, quantity: 1, condition: 'SELLABLE' }]);
    expect(billReturnProblems(lines, { '1': typed('2') }, new Set())).toEqual({ entries: NOTHING_CHOSEN });
  });

  it('asks for a serial per unit of a serial-numbered product, and nothing of a service', () => {
    expect(billReturnProblems([line()], { '1': typed('2') }, new Set(['p1']))).toEqual({ 'entries.1.serials': expect.stringMatching(/serial/) });
    const withSerials = { ...typed('2'), serials: ['S1', 'S2'] };
    expect(returnItems([line()], { '1': withSerials }, new Set(['p1']))?.[0]?.serialNumbers).toEqual(['S1', 'S2']);
    const service = returnItems([line({ isService: true })], { '1': typed('1') }, new Set(['p1']))?.[0];
    expect(service).toEqual({ productId: 'p1', billLineNo: 1, quantity: 1 });
  });

  it('comes back from what an older version of the app kept, and is worth keeping once a quantity is typed', () => {
    const kept = { entries: { '1': typed('2') }, reason: 'Broken' };
    expect(restoredValues(emptyBillReturn(), kept)).toEqual(kept);
    expect([isEmptyBillReturn(emptyBillReturn()), isEmptyBillReturn({ entries: { '1': typed('', '90') }, reason: ' ' }), isEmptyBillReturn(kept)]).toEqual([true, true, false]);
  });
});

describe('the credit shown before saving', () => {
  const preview: ReturnPreview = {
    refusal: null,
    noGstReversed: false,
    lines: [],
    taxableValue: '100.00',
    cgstAmount: '9.00',
    sgstAmount: '9.00',
    igstAmount: '0',
    cessAmount: '0',
    totalValue: '118.00',
    settlesBill: '18.00',
    canBeHandedBack: '100.00',
  };

  it('shows the server’s figures and leaves out the empty ones', () => {
    expect(creditRows(preview).map((r) => r.label)).toEqual(['Before GST', 'CGST', 'SGST', 'Credit', 'Taken off what is owed on the bill', 'Can be handed back']);
    expect(creditRows({ ...preview, refusal: 'No', totalValue: null })).toEqual([]);
  });
});

describe('who and when', () => {
  it('needs the permission itself for a return without a bill', () => {
    expect(mayReturnWithoutBill({ permissions: ['returns:no_bill'] })).toBe(true);
    expect(mayReturnWithoutBill({ permissions: ['shop:write'] })).toBe(false);
    expect(mayReturnWithoutBill(null)).toBe(false);
  });

  it('starts a return only from a bill that was issued', () => {
    expect(returnableStatus('PAID')).toBe(true);
    expect(returnableStatus('DRAFT')).toBe(false);
    expect(returnableStatus('VOID')).toBe(false);
  });

  it('hands money back only from a posted return, up to what is left', () => {
    expect(canOfferHandBack('POSTED', 10)).toBe(true);
    expect(canOfferHandBack('DRAFT', 10)).toBe(false);
    expect(canOfferHandBack('POSTED', 0)).toBe(false);
    expect(handBackProblem('10', 10)).toBeNull();
    expect(handBackProblem('10.01', 10)).toMatch(/At most 10.00/);
    expect(handBackProblem('0', 10)).toMatch(/more than zero/);
    expect(handBackProblem('ten', 10)).toMatch(/Enter the amount/);
    expect(isCashMethod('Cash', [])).toBe(true);
    expect(isCashMethod('Counter drawer', [{ name: 'Counter drawer', type: 'CASH' }])).toBe(true);
    expect(isCashMethod('UPI', [{ name: 'UPI', type: 'BANK' }])).toBe(false);
  });
});
