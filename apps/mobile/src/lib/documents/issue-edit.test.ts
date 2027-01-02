import { describe, expect, it } from 'vitest';
import { ISSUE_SAME, ISSUE_STANDS, issueEdit, issueEditProblems, issuePatch, type IssueEdit, type SavedIssueLine } from '@/lib/documents/issue-edit';

const TODAY = '2027-01-02';
const sugar = (more: Partial<SavedIssueLine> = {}): SavedIssueLine => ({ productId: 'sugar', quantity: 2, uom: 'KG', serialNumbers: [], product: { productCode: 'SUGAR', description: 'Sugar', isSerialised: false }, ...more });
const phone = (more: Partial<SavedIssueLine> = {}): SavedIssueLine => ({ productId: 'phone', quantity: 2, uom: 'PCS', serialNumbers: ['S1', 'S2'], product: { productCode: 'PHONE', description: 'Phone', isSerialised: true }, ...more });
const REMARKS = 'Reference: SO-12\nUrgent\nStorage: Rack 2\nBatch: SUGAR B-17';
const edit = (items: SavedIssueLine[] = [sugar(), phone()], more: { issueReason?: string; otherReason?: string | null } = {}, hasSerials = true): IssueEdit =>
  issueEdit({ giDate: '2027-01-01T00:00:00.000Z', issueReason: 'Sales Order', otherReason: null, remarks: REMARKS, items, ...more }, {}, { hasSerials });

describe('a saved issue in the form', () => {
  it('has its remarks word for word, with the order, the storage area and the batches in them', () => {
    const { lines, ...head } = edit();
    expect(head).toEqual({ issueType: 'Sales Order', otherReason: '', giDate: '2027-01-01', remarks: REMARKS, own: {} });
    expect(lines.map(({ label, issueQty, uom, batch, soQty, serials }) => [label, issueQty, uom, batch, soQty, serials])).toEqual([['SUGAR — Sugar', '2', 'KG', '', 0, []], ['PHONE — Phone', '2', 'PCS', '', 0, ['S1', 'S2']]]);
    expect(issuePatch({ remarks: `${REMARKS}\nTwo bags` }, edit()).remarks).toBe(`${REMARKS}\nTwo bags`);
  });

  it('keeps a kind of issue that this app does not know', () => {
    const odd = edit(undefined, { issueReason: 'Kitchen' });
    expect(odd.issueType).toBe('Kitchen');
    expect(issuePatch({ remarks: 'x' }, odd)).toEqual({ remarks: 'x' });
  });

  it('is one line for a product that stands on it twice', () => {
    const { lines } = edit([phone({ quantity: 1, serialNumbers: ['S1'] }), sugar({ quantity: 0.1 }), phone({ quantity: 1, serialNumbers: ['S2'] }), sugar({ quantity: 0.2 })]);
    expect(lines.map(({ productId, issueQty, serials }) => [productId, issueQty, serials])).toEqual([['phone', '2', ['S1', 'S2']], ['sugar', '0.3', []]]);
  });
});

describe('what a change sends', () => {
  const now = edit();

  it('is only what was changed', () => {
    expect(issuePatch({}, now)).toEqual({});
    expect(issuePatch({ giDate: '2026-12-31', remarks: '  ' }, now)).toEqual({ giDate: '2026-12-31', remarks: '' });
  });

  it('takes the old reason away with a kind that has none', () => {
    const sample = edit(undefined, { issueReason: 'Others', otherReason: 'Sample' });
    expect(issuePatch({ issueType: 'Damage', otherReason: '' }, { ...sample, issueType: 'Damage', otherReason: '' })).toEqual({ issueType: 'Damage', otherReason: '' });
    expect(issuePatch({ otherReason: ' For the fair ' }, { ...sample, otherReason: ' For the fair ' })).toEqual({ otherReason: 'For the fair' });
  });

  it('has all lines with their serial numbers, or the server would forget those', () => {
    const [first, second] = now.lines;
    expect(issuePatch({ lines: [{ ...first, issueQty: '400', unit: 'G' }, second] }, now).items).toEqual([{ productId: 'sugar', quantity: 0.4, uom: 'KG' }, { productId: 'phone', quantity: 2, uom: 'PCS', serialNumbers: ['S1', 'S2'] }]);
    // Also once serial numbers are switched off.
    const off = edit(undefined, {}, false);
    expect(off.lines[1].serialised).toBe(false);
    expect(issuePatch({ lines: off.lines }, off).items?.[1].serialNumbers).toEqual(['S1', 'S2']);
  });
});

describe('what is wrong with a change', () => {
  it('is looked for only in what was touched', () => {
    // A usage that was made without a reason, and serial numbers that are missing: neither was asked for where it was made.
    const made = edit([phone({ serialNumbers: [] })], { issueReason: 'Usage' });
    expect(issueEditProblems('s1', made, { remarks: 'x' }, TODAY)).toEqual({});
    expect(issueEditProblems('s1', made, { lines: made.lines, otherReason: '' }, TODAY)).toEqual({ otherReason: 'Enter the usage reason for this issue', 'lines.0.serialNumbers': 'PHONE — Phone: scan 2 serials (0 so far).' });
    expect(issueEditProblems('s1', { ...made, lines: [] }, { lines: [] }, TODAY)).toEqual({ lines: 'Add at least one line with an issue quantity greater than zero' });
    expect(issueEditProblems('s1', { ...made, giDate: '2027-01-03' }, { giDate: '2027-01-03' }, TODAY)).toEqual({ giDate: 'Issue date cannot be in the future' });
  });
});

describe('after a lost answer', () => {
  const stands = ISSUE_STANDS.lines!;
  const [first, second] = edit().lines;

  it('is found again in another order, and when grams were typed', () => {
    const now = edit([phone({ serialNumbers: ['S2', 'S1'] }), sugar({ quantity: 0.4 })]).lines;
    expect(stands([{ ...first, issueQty: '400', unit: 'G' }, { ...second, issueQty: '2.0' }], now)).toBe(true);
    expect(ISSUE_SAME.lines!([{ ...first, issueQty: '2.' }, second], [first, second])).toBe(false);
  });

  it('is not found while anything of it is missing', () => {
    for (const lines of [[first], [{ ...first, issueQty: '3' }, second], [first, { ...second, serials: ['S1', 'S3'] }]]) expect(stands(lines, [first, second])).toBe(false);
  });
});
