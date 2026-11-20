import { describe, expect, it } from 'vitest';
import { draftPayload, draftProblems, emptyDraft, gstSplit, lineTotal, stateOfGstin, type EwayDraft } from './eway-draft';

// Go-live gate 2: the hand-made e-way bill says what is missing.

const ready = (): EwayDraft => ({
  ...emptyDraft(),
  documentNumber: 'HM-1',
  documentDate: '2026-11-20',
  fromName: 'Demo Traders',
  fromGstin: '29abcde1234f1z5',
  fromPincode: '560001',
  fromStateCode: '29',
  toName: 'Asha Stores',
  toPincode: '400001',
  toStateCode: '27',
  items: [{ productName: 'Rice', hsnCode: '1006', quantity: '2', unit: 'PCS', taxableAmount: '1000', gstRate: '5', total: '' }],
});

describe('e-way bill draft', () => {
  it('works out line totals and GSTIN states', () => {
    expect(lineTotal('1000', '5')).toBe('1050.00');
    expect(lineTotal('333.33', '18')).toBe('393.33');
    expect(lineTotal('', '5')).toBe('');
    expect(stateOfGstin('27XYZAB5678G2Z1')).toBe('27');
    expect(stateOfGstin('99XYZ')).toBeNull();
  });

  it('names every missing field on an empty draft', () => {
    const p = draftProblems(emptyDraft(), { needsShop: true });
    expect(Object.keys(p.fields).sort()).toEqual(['documentNumber', 'fromGstin', 'fromName', 'fromPincode', 'fromStateCode', 'shopId', 'toName', 'toPincode', 'toStateCode'].sort());
    expect(p.summary).toContain('Add at least one line: product, HSN code, quantity, taxable value and GST rate');
  });

  it('says what a partly filled line lacks, and ignores blank lines', () => {
    const d = ready();
    d.items = [
      { productName: 'Rice', hsnCode: '10', quantity: '0', unit: 'PCS', taxableAmount: '1000', gstRate: '', total: '' },
      { productName: '', hsnCode: '', quantity: '', unit: 'PCS', taxableAmount: '', gstRate: '', total: '' },
    ];
    const p = draftProblems(d);
    expect(p.lines).toEqual({ 0: ['an HSN code of 4 to 8 digits', 'a quantity above zero', 'the GST rate'] });
    expect(p.summary).toEqual(['Line 1 needs an HSN code of 4 to 8 digits, a quantity above zero, the GST rate']);
  });

  it('checks GSTIN and PIN shapes, and allows an unregistered receiver', () => {
    const d = { ...ready(), fromGstin: '29ABC', fromPincode: '056001', toGstin: 'URP' };
    const p = draftProblems(d);
    expect(p.fields.fromGstin).toMatch(/15 characters/);
    expect(p.fields.fromPincode).toMatch(/6 digits/);
    expect(p.fields.toGstin).toBeUndefined();
  });

  it('saves a complete draft, noting what the portal still needs', () => {
    const d = ready();
    const p = draftProblems(d);
    expect(p.summary).toEqual([]);
    expect(p.later).toEqual(['a vehicle number', 'the distance']);
    const payload = draftPayload({ ...d, vehicleNumber: 'ka 01 ab 1234', distanceKm: '12.6' });
    expect(payload).toMatchObject({ fromGstin: '29ABCDE1234F1Z5', fromPincode: '560001', fromStateCode: '29', toPincode: '400001', toStateCode: '27', vehicleNumber: 'KA01AB1234', distanceKm: 13 });
    // Karnataka to Maharashtra: IGST.
    expect(payload.items).toEqual([{ productName: 'Rice', hsnCode: '1006', quantity: 2, unit: 'PCS', taxableAmount: 1000, gstRate: 5, cgst: 0, sgst: 0, igst: 50, total: 1050 }]);
  });

  it('splits GST into CGST and SGST within a state, IGST between states', () => {
    expect(gstSplit(1000, 5, '29', '29')).toEqual({ cgst: 25, sgst: 25, igst: 0 });
    expect(gstSplit(333.33, 5, '29', '29')).toEqual({ cgst: 8.33, sgst: 8.34, igst: 0 });
    expect(gstSplit(1000, 18, '29', '27')).toEqual({ cgst: 0, sgst: 0, igst: 180 });
    expect(gstSplit(1000, 18, '29', '')).toBeNull();
  });
});
