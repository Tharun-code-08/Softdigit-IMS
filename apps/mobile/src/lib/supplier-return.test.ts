import { describe, expect, it } from 'vitest';
import { emptyReturn, isEmptyReturn, linesOfReceipt, REASONS, returnBody, returnProblems, type ReturnForm, type ReturnLine } from './supplier-return';

const line: ReturnLine = { grItemId: 'g1', label: 'SKU-1', received: 10, enabled: true, quantity: '2', reason: 'DAMAGED' };
const form = (over: Partial<ReturnForm> = {}): ReturnForm => ({ ...emptyReturn('gr1', '2026-12-18'), lines: [line], ...over });
const now = { today: '2026-12-18', serialsOn: true };
const wrong = (...lines: Partial<ReturnLine>[]) => returnProblems(form({ lines: lines.map((one) => ({ ...line, ...one })) }), now);

describe('supplier return lines', () => {
  it('sends only the picked lines, with their reason', () => {
    const lines = [{ ...line, enabled: false }, { ...line, grItemId: 'g2', reason: 'EXPIRED' as const }];
    expect(returnProblems(form({ lines }), now)).toEqual({});
    expect(returnBody(form({ lines }), now).items).toEqual([{ goodsReceiptItemId: 'g2', returnQty: 2, reasonCode: 'EXPIRED' }]);
  });

  it('ignores a line that is not picked, whatever was typed in it', () => {
    expect(wrong({ enabled: false, quantity: 'three' })).toEqual({ lines: 'Select at least one goods receipt line' });
  });

  it('marks each line with its own mistake', () => {
    expect(wrong({ quantity: '11' }, { quantity: '' }, { quantity: '1.2345' }, {})).toEqual({
      'lines.0.returnQty': 'Only 10 were received', 'lines.1.returnQty': 'Enter how many go back', 'lines.2.returnQty': expect.stringMatching(/as a number/),
    });
  });

  it('asks for the serial numbers of what goes back, where they are switched on', () => {
    const serialised = { serialised: true, serials: ['A'] };
    expect(wrong(serialised)).toEqual({ 'lines.0.serialNumbers': expect.stringMatching(/scan 2 serials/) });
    const lines = [{ ...line, ...serialised }];
    expect(returnProblems(form({ lines }), { ...now, serialsOn: false })).toEqual({});
    expect(returnBody(form({ lines }), { serialsOn: false }).items[0]).not.toHaveProperty('serialNumbers');
    expect(returnBody(form({ lines: [{ ...line, ...serialised, quantity: '1' }] }), now).items).toEqual([{ goodsReceiptItemId: 'g1', returnQty: 1, reasonCode: 'DAMAGED', serialNumbers: ['A'] }]);
  });

  it('start from the receipt with none of them picked', () => {
    const [first] = linesOfReceipt([{ id: 'g1', quantity: 4, uom: 'PCS', product: { productCode: 'SKU-1', description: 'Widget', isSerialised: true } }]);
    expect(first).toMatchObject({ grItemId: 'g1', label: 'SKU-1 — Widget', received: 4, enabled: false, quantity: '', serialised: true });
    expect([isEmptyReturn(form({ lines: [first] })), isEmptyReturn(form()), isEmptyReturn(form({ lines: [], remarks: 'broken' }))]).toEqual([true, false, false]);
  });

  it('uses the web’s reason names', () => {
    expect(REASONS.map((r) => r.label)).toEqual(['Damaged', 'Wrong Item', 'Expired', 'Excess']);
  });
});

describe('the rest of the return form', () => {
  it('needs a posted goods receipt, a date that is not in the future, and a valid CC email', () => {
    expect(returnProblems(emptyReturn('', '2026-12-19'), now)).toEqual({ grId: 'Select a posted goods receipt', returnDate: 'Return date cannot be in the future' });
    expect(returnProblems(form({ internalCcEmail: 'buyer@' }), now).internalCcEmail).toMatch(/CC email/);
    expect(returnProblems(form({ internalCcEmail: 'buyer@company.com' }), now)).toEqual({});
  });

  it('sends the date, the supplier reference, the CC email and remarks only when given', () => {
    const items = [{ goodsReceiptItemId: 'g1', returnQty: 2, reasonCode: 'DAMAGED' }];
    expect(returnBody(form(), now)).toEqual({ goodsReceiptId: 'gr1', returnDate: '2026-12-18', items });
    expect(returnBody(form({ supplierRef: ' R-9 ', remarks: ' broken ', internalCcEmail: ' a@b.co ' }), now)).toEqual({ goodsReceiptId: 'gr1', returnDate: '2026-12-18', supplierRef: 'R-9', remarks: 'broken', internalCcEmail: 'a@b.co', items });
  });
});
