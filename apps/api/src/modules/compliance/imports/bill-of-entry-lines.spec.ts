import { gstinCheckChar } from '../../../common/utils/gstin';
import { billOfEntryHeader, billOfEntryVoucherLines, buildBillOfEntryLines, importIgst, type BillOfEntryLineInput } from './bill-of-entry-lines';

// Slice 9.4: a bill of entry's lines, its header and its voucher.

const yarn = (over: Partial<BillOfEntryLineInput> = {}): BillOfEntryLineInput => ({
  description: 'Cotton yarn, 40s count',
  hsnCode: '52051210',
  quantity: 500,
  uom: 'KGS',
  // Basic customs duty 10% (25,000) and the social welfare surcharge, 10% of it (2,500).
  assessableValue: 250000,
  customsDuty: 27500,
  gstRate: 5,
  ...over,
});

describe('bill of entry lines', () => {
  it('works out IGST on the assessable value plus the duty, and the total paid to customs', () => {
    const { rows, totals } = buildBillOfEntryLines([yarn(), yarn({ description: 'Spindles', hsnCode: '84483310', quantity: null, assessableValue: 40000, customsDuty: 3000, gstRate: 18, cess: 120 })]);
    expect(rows.map((r) => [r.lineNo, r.igst.toFixed(2), r.cess.toFixed(2), r.uom, r.itcEligible])).toEqual([
      [1, '13875.00', '0.00', 'KGS', true],
      [2, '7740.00', '120.00', null, true],
    ]);
    expect(Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v.toFixed(2)]))).toEqual({
      assessableValue: '290000.00',
      customsDuty: '30500.00',
      igst: '21615.00',
      cess: '120.00',
      totalAmount: '52235.00',
    });
    expect(importIgst(1000, 0, 12).toFixed(2)).toBe('120.00');
  });

  it("takes the bill of entry's own IGST within a rupee of its rate's, and refuses one further off", () => {
    expect(buildBillOfEntryLines([yarn({ igst: 13875.6 })]).rows[0].igst.toFixed(2)).toBe('13875.60');
    expect(() => buildBillOfEntryLines([yarn({ igst: 13877 })])).toThrow('Line 1: IGST 13877.00 is not 5% of the assessable value plus duty (277500.00), which is 13875.00');
  });

  it('says what is wrong with a line', () => {
    expect(() => buildBillOfEntryLines([])).toThrow('at least one line');
    expect(() => buildBillOfEntryLines([yarn({ description: ' ' })])).toThrow('Line 1: give a description');
    expect(() => buildBillOfEntryLines([yarn(), yarn({ hsnCode: '52A1' })])).toThrow('Line 2: 52A1 is not an HSN code');
    expect(() => buildBillOfEntryLines([yarn({ assessableValue: 0 })])).toThrow('the assessable value must be more than zero');
    expect(() => buildBillOfEntryLines([yarn({ customsDuty: -1 })])).toThrow('the customs duty cannot be negative');
    expect(() => buildBillOfEntryLines([yarn({ gstRate: 41 })])).toThrow('41% is not a GST rate');
    expect(() => buildBillOfEntryLines([yarn({ cess: -5 })])).toThrow('the cess cannot be negative');
    expect(() => buildBillOfEntryLines([yarn({ quantity: 0 })])).toThrow('the quantity must be more than zero');
  });
});

describe('bill of entry header', () => {
  it('keeps the number as digits and the port upper-case, and checks an SEZ GSTIN', () => {
    const sez = `27AAPFU0939F6Z${gstinCheckChar('27AAPFU0939F6Z')}`;
    expect(billOfEntryHeader({ number: ' 4567890 ', portCode: 'inmaa1', sezGstin: sez.toLowerCase() })).toEqual({ number: '4567890', portCode: 'INMAA1', sezGstin: sez });
    expect(billOfEntryHeader({ number: '0045678', portCode: 'INNSA1' }).number).toBe('45678');
    expect(() => billOfEntryHeader({ number: 'BE/45', portCode: 'INMAA1' })).toThrow('BE/45 is not a bill of entry number');
    expect(() => billOfEntryHeader({ number: '4567890', portCode: 'MAA' })).toThrow('MAA is not a port code');
    expect(() => billOfEntryHeader({ number: '4567890', portCode: 'INMAA1', sezGstin: '27AAPFU0939F6ZX' })).toThrow('is not a valid GSTIN');
  });
});

describe('bill of entry voucher', () => {
  it('debits the credit that may be taken to Input IGST and Cess, the duty and blocked credit to the duty account, and credits all of it to the payable account', () => {
    const { rows } = buildBillOfEntryLines([yarn({ cess: 500 }), yarn({ description: 'Staff uniforms', hsnCode: '62052000', quantity: null, assessableValue: 1000, customsDuty: 200, gstRate: 12, itcEligible: false })]);
    const lines = billOfEntryVoucherLines({ shopId: 's', rows, dutyAccountId: 'duty', payableAccountId: 'payable' });
    expect(lines.map((l) => [l.key ?? l.accountId, l.amount.toFixed(2)])).toEqual([
      ['input_igst', '13875.00'],
      ['input_cess', '500.00'],
      // 27,700 duty plus the uniforms' blocked IGST (12% of 1,200 = 144).
      ['duty', '27844.00'],
      ['payable', '-42219.00'],
    ]);
    expect(lines.reduce((s, l) => s + Number(l.amount), 0)).toBe(0);
  });

  it('leaves out lines with nothing on them', () => {
    const { rows } = buildBillOfEntryLines([yarn({ customsDuty: 0, gstRate: 0 })]);
    expect(billOfEntryVoucherLines({ shopId: 's', rows, dutyAccountId: 'duty', payableAccountId: 'payable' })).toEqual([]);
  });
});
