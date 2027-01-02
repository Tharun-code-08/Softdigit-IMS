import { describe, expect, it } from 'vitest';
import type { CompanyField } from '@/lib/company-fields';
import {
  buildBatchRemark, buildGiRemarks, buildUsageReason, emptyIssue, giFormFromPayload, goodsIssueBody, goodsIssueProblems, hasOrderLines, isEmptyIssue, ISSUE_TYPES, issuedLines, issuedQuantity, issueLinesAsKnown, issueTypeText, linesFromSalesOrder, manualLine, placeOfIssued, restoredIssue,
  sameIssueLines, stockWarning, withIssued, withIssueType, withIssuingShop, withOrderLines, withSalesOrder, type GiFormValues, type GiLineDraft,
} from './goods-issue-form';

const line = (over: Partial<GiLineDraft> = {}): GiLineDraft => ({ productId: 'p1', label: 'RICE1 — Basmati', soQty: 0, batch: '', issueQty: '2', uom: 'KG', ...over });
const values = (over: Partial<GiFormValues> = {}): GiFormValues => ({
  issueType: 'Production',
  otherReason: '',
  salesOrder: null,
  shopId: 's1',
  storageLocation: null,
  giDate: '2026-12-18',
  notes: '',
  lines: [line()],
  own: {},
  ...over,
});
const TODAY = '2026-12-18';

it('a type is shown in plain words, and one that this app does not know as it is', () => {
  expect([...ISSUE_TYPES, 'Samples'].map(issueTypeText)).toEqual(['Usage', 'Sales order', 'Production', 'Maintenance', 'Transfer', 'Damage', 'Others', 'Samples']);
});
const problems = (over: Partial<GiFormValues> = {}) => goodsIssueProblems(values(over), TODAY);
const stock = new Map([['p1', 10]]);

describe('the sales order fills the lines', () => {
  const order = {
    items: [
      { productId: 'p1', quantity: 10, shippedQty: 4, uom: 'KG', product: { productCode: 'RICE1', description: 'Basmati', isSerialised: false } },
      { productId: 'p2', quantity: 3, shippedQty: 3, product: { productCode: 'DAL2', description: 'Toor dal', isSerialised: true } },
    ],
  };

  it('issues only what is still unshipped, and a fully shipped line starts at 0', () => {
    const lines = linesFromSalesOrder(order, true);
    expect(lines.map((l) => [l.productId, l.soQty, l.issueQty])).toEqual([['p1', 10, '6'], ['p2', 3, '0']]);
    expect(lines[0]!.label).toBe('RICE1 — Basmati');
    expect(lines[1]!.uom).toBe('pcs');
  });

  it('asks for serials only when the serials module is on and the product is serial-numbered', () => {
    expect(linesFromSalesOrder(order, true)[1]!.serialised).toBe(true);
    expect(linesFromSalesOrder(order, false)[1]!.serialised).toBe(false);
  });

  it('has one line for a product that the order has twice', () => {
    const twice = { items: [...order.items, { productId: 'p1', quantity: 2.5, shippedQty: 0, uom: 'KG' }] };
    expect(linesFromSalesOrder(twice, false).map((l) => [l.productId, l.soQty, l.issueQty])).toEqual([['p1', 12.5, '8.5'], ['p2', 3, '0']]);
  });

  it('takes the lines of the order before away at once, and keeps what was added by hand', () => {
    const byHand = line({ productId: 'p9' });
    const before = values({ issueType: 'Sales Order', salesOrder: { id: 'so1', soNumber: 'SO-1' }, lines: [line({ productId: 'p5', soQty: 4 }), byHand] });
    const chosen = withSalesOrder(before, { id: 'so2', soNumber: 'SO-2' });
    expect(chosen).toEqual({ salesOrder: { id: 'so2', soNumber: 'SO-2' }, lines: [byHand] });
    expect([hasOrderLines(before.lines), hasOrderLines(chosen.lines!)]).toEqual([true, false]);
    // Scanned while the order was on its way.
    const filled = withOrderLines({ ...before, ...chosen, lines: [byHand, line({ issueQty: '1' })] }, { ...order, shopId: 's2' }, false);
    expect(filled.shopId).toBe('s1');
    expect(filled.lines!.map((l) => [l.productId, l.issueQty])).toEqual([['p1', '6'], ['p2', '0'], ['p9', '2']]);
    expect(withOrderLines(values({ shopId: '', lines: [] }), { ...order, shopId: 's2' }, false).shopId).toBe('s2');
  });
});

describe('what must be fixed before saving', () => {
  it('needs a shop, a date that is not in the future, and a reason for Others', () => {
    expect(problems({ shopId: '', giDate: '2026-12-19' })).toEqual({ shopId: 'Choose the shop that the goods leave', giDate: 'Issue date cannot be in the future' });
    expect(problems({ giDate: '' })).toEqual({ giDate: 'Choose a date' });
    expect(problems({ issueType: 'Others', otherReason: '  ' })).toEqual({ otherReason: 'Say what the goods are for' });
    expect(problems({ issueType: 'Usage' })).toEqual({ otherReason: 'Say what the goods are used for' });
    expect(problems({ issueType: 'Others', otherReason: 'Sample' })).toEqual({});
  });

  it('needs a line with a quantity above 0', () => {
    expect(problems({ lines: [] })).toEqual({ lines: 'Add a product, and enter how many go out' });
    expect(problems({ lines: [line({ issueQty: '0' }), line({ productId: 'p2', issueQty: '' })] })).toEqual({ lines: 'Add a product, and enter how many go out' });
  });

  it('marks a quantity that is no number, and serial numbers that are missing', () => {
    expect(problems({ lines: [line({ issueQty: '0' }), line({ productId: 'p2', issueQty: '1.2.3' }), line({ productId: 'p3', serialised: true, serials: ['S1'] })] })).toEqual({
      'lines.1.quantity': 'Enter a quantity, or 0 to leave it out',
      'lines.2.serialNumbers': 'RICE1 — Basmati: scan 2 serials (1 so far).',
    });
    expect(problems({ lines: [line(), line({ productId: 'p3', issueQty: '0', serialised: true })] })).toEqual({});
  });

  it('warns, without refusing, when the phone shows less stock than is issued', () => {
    const over = values({ lines: [line({ issueQty: '11' })] });
    expect(goodsIssueProblems(over, TODAY)).toEqual({});
    expect(stockWarning(over, stock)).toBe('This phone shows 10 of RICE1 here: less than you are issuing.');
    expect(stockWarning(values({ lines: [line({ issueQty: '10' })] }), stock)).toBeNull();
    // A product whose stock is not known here is left to the server.
    expect(stockWarning(values({ lines: [line({ productId: 'p9' })] }), stock)).toBeNull();
  });

  it('finds the line the server means, which counts only those that were sent', () => {
    const lines = [line({ productId: 'p0', issueQty: '0' }), line(), line({ productId: 'p2', issueQty: '' }), line({ productId: 'p3' })];
    expect([placeOfIssued(lines, 0), placeOfIssued(lines, 1), placeOfIssued(lines, 5)]).toEqual([1, 3, 5]);
  });

  it('writes the usage reason and fills the form again from a queued request', () => {
    // By the clocks of the company, which is in India here.
    expect(buildUsageReason(new Date('2027-01-05T08:37:00Z'))).toBe('Usage of the stock on 05/01/2027 and 02:07 PM');
    expect(buildUsageReason(new Date('2027-01-04T19:00:00Z'))).toBe('Usage of the stock on 05/01/2027 and 12:30 AM');
    expect(goodsIssueBody(values({ issueType: 'Usage', otherReason: 'Used' }), [])).toMatchObject({ issueType: 'Usage', otherReason: 'Used' });
    expect(giFormFromPayload({ shopId: 's1', giDate: '2027-01-01', issueType: 'Damage', items: [{ productId: 'p1', quantity: 2, uom: 'KG' }] })).toMatchObject({ issueType: 'Damage', lines: [{ productId: 'p1', issueQty: '2' }] });
  });

  it('leaves out lines with no quantity, as the web does', () => {
    expect(issuedLines([line(), line({ productId: 'p2', issueQty: '0' }), line({ productId: '', issueQty: '3' })]).map((l) => l.productId)).toEqual(['p1']);
  });
});

describe('the form of an issue', () => {
  const start = emptyIssue('home', TODAY, 'Sales Order');

  it('comes back from the draft of an older version of the app, which had other names', () => {
    const older = { issueReason: 'Damage', remarks: 'Wet', shopId: 's1', giDate: '2026-12-17', lines: [{ productId: 'p1', label: 'RICE1 — Basmati', quantity: '3', uom: 'KG' }], idempotencyKey: 'm-1' };
    const back = restoredIssue(older, start);
    expect(back).toMatchObject({ issueType: 'Damage', notes: 'Wet', shopId: 's1', giDate: '2026-12-17', salesOrder: null, own: {} });
    expect(back.lines[0]).toMatchObject({ issueQty: '3', soQty: 0, batch: '', serials: [] });
    expect(back).not.toHaveProperty('idempotencyKey');
    expect(restoredIssue({ issueType: 'Something else' }, start)).toMatchObject({ issueType: 'Sales Order', shopId: 'home', giDate: TODAY });
  });

  it('is worth keeping once something is typed, and not for the reason that it has filled in', () => {
    expect([isEmptyIssue(start), isEmptyIssue(emptyIssue('home', TODAY, 'Usage'))]).toEqual([true, true]);
    for (const more of [{ notes: 'x' }, { lines: [line()] }, { issueType: 'Others' as const, otherReason: 'x' }, { own: { grade: 'a' } }]) expect(isEmptyIssue({ ...start, ...more })).toBe(false);
    expect(isEmptyIssue({ ...start, notes: 'x' }, { isCorrection: true })).toBe(true);
  });

  it('leaves the order with another kind of issue, and fills in the reason for Usage once', () => {
    const order = { id: 'so1', soNumber: 'SO-12' };
    expect(withIssueType(values({ issueType: 'Sales Order', salesOrder: order }), 'Sales Order').salesOrder).toBe(order);
    expect(withIssueType(values({ issueType: 'Sales Order', salesOrder: order }), 'Damage')).toEqual({ issueType: 'Damage', salesOrder: null, otherReason: '' });
    expect(withIssueType(values(), 'Usage').otherReason).toMatch(/^Usage of the stock on /);
    expect(withIssueType(values({ otherReason: 'For the kitchen' }), 'Usage').otherReason).toBe('For the kitchen');
  });

  it('keeps nothing in another shop that belongs to the one before', () => {
    const byHand = line({ productId: 'p2', serialised: true, serials: ['S1', 'S2'] });
    const filled = values({ issueType: 'Sales Order', salesOrder: { id: 'so1', soNumber: 'SO-12' }, storageLocation: { id: 'l1', name: 'Rack A' }, lines: [line({ soQty: 6 }), byHand] });
    expect(withIssuingShop(filled, 's2')).toEqual({ shopId: 's2', storageLocation: null, salesOrder: null, lines: [{ ...byHand, serials: [] }] });
    expect(withIssuingShop(values(), 's2').lines).toHaveLength(1);
  });

  it('names the lines of a document that had only numbers, and that is nothing typed', () => {
    const facts = new Map([['p1', { productCode: 'RICE1', description: 'Basmati', uom: 'KG', isSerialised: true }]]);
    const unnamed = [line({ label: 'Product', uom: '' })];
    const known = issueLinesAsKnown(unnamed, facts, true);
    expect(known[0]).toMatchObject({ label: 'RICE1 — Basmati', uom: 'KG', serialised: true });
    expect([sameIssueLines(unnamed, known), sameIssueLines(unnamed, [line({ issueQty: '5' })])]).toEqual([true, false]);
  });
});

describe('a line in grams of what is kept in kilograms', () => {
  const grams = (issueQty: string, over: Partial<GiLineDraft> = {}) => line({ issueQty, unit: 'G', ...over });

  it('leaves the stock in kilograms: 400 g of sugar are 0.4 KG', () => {
    expect(issuedQuantity(grams('400'))).toBe(0.4);
    expect(goodsIssueBody(values({ lines: [grams('400'), grams('1,5', { productId: 'p2', uom: 'KG', unit: 'KG' })] }), []).items).toEqual([{ productId: 'p1', quantity: 0.4, uom: 'KG' }, { productId: 'p2', quantity: 1.5, uom: 'KG' }]);
    expect(issuedQuantity(line({ issueQty: '400' }))).toBe(400);
  });

  it('is measured against the stock in kilograms', () => {
    expect(stockWarning(values({ lines: [grams('10000')] }), stock)).toBeNull();
    expect(stockWarning(values({ lines: [grams('10001')] }), stock)).toBe('This phone shows 10 of RICE1 here: less than you are issuing.');
  });

  it('gets a scan in grams too, as what is scanned counts in kilograms', () => {
    const rice = { id: 'p1', productCode: 'RICE1', description: 'Basmati', uom: 'KG' };
    expect(withIssued([grams('400')], rice, 1, false)[0]!.issueQty).toBe('1400');
    expect(withIssued([line({ issueQty: '0.4' })], rice, 1, false)[0]!.issueQty).toBe('1.4');
    expect(withIssued([], rice, 12, false)).toMatchObject([{ productId: 'p1', label: 'RICE1 — Basmati', issueQty: '12', uom: 'KG' }]);
  });

  it('is refused here where nothing would leave, or the unit does not measure the product', () => {
    expect(problems({ lines: [grams('0.04')] })).toEqual({ 'lines.0.quantity': 'That is too little: the stock is counted in KG, with four decimals' });
    expect(problems({ lines: [grams('400', { uom: 'PCS' })] })).toEqual({ 'lines.0.quantity': 'Enter the quantity in PCS' });
  });

  it('is another line than the same number of kilograms, and comes back from a draft', () => {
    expect([sameIssueLines([grams('2')], [line()]), sameIssueLines([grams('2')], [grams('2')])]).toEqual([false, true]);
    expect(restoredIssue({ lines: [grams('400')] }, emptyIssue('s1', TODAY, 'Usage')).lines[0]).toMatchObject({ issueQty: '400', unit: 'G', uom: 'KG' });
  });
});

describe('the issue sent to the server', () => {
  it('sends the type, date, shop and the lines with a quantity', () => {
    const body = goodsIssueBody(values({ lines: [line(), line({ productId: 'p2', issueQty: '0' })] }), []);
    expect(body).toEqual({ giDate: '2026-12-18', shopId: 's1', issueType: 'Production', items: [{ productId: 'p1', quantity: 2, uom: 'KG' }] });
  });

  it('writes the sales order reference, the notes, the storage location and batches into the remarks', () => {
    const body = goodsIssueBody(values({
      issueType: 'Sales Order',
      salesOrder: { id: 'so1', soNumber: 'SO-12' },
      notes: 'Urgent',
      storageLocation: { id: 'l1', name: 'Rack A' },
      lines: [line({ batch: 'B-17' })],
    }), []);
    expect(body.remarks).toBe('Reference: SO-12\nUrgent\nStorage: Rack A\nBatch: RICE1 B-17');
  });

  it('keeps the other reason only for Others, and a reference only for a Sales Order', () => {
    expect(goodsIssueBody(values({ issueType: 'Others', otherReason: ' Sample ' }), [])).toMatchObject({ issueType: 'Others', otherReason: 'Sample' });
    expect(goodsIssueBody(values({ issueType: 'Damage', otherReason: 'stale' }), [])).not.toHaveProperty('otherReason');
    expect(goodsIssueBody(values({ issueType: 'Damage', salesOrder: { id: 'so1', soNumber: 'SO-12' } }), []).remarks).toBeUndefined();
  });

  it('names the serials that leave on a serial-numbered line', () => {
    const body = goodsIssueBody(values({ lines: [line({ serialised: true, serials: ['S1', 'S2'] })] }), []);
    expect(body.items[0]).toEqual({ productId: 'p1', quantity: 2, uom: 'KG', serialNumbers: ['S1', 'S2'] });
  });

  it('is written as an earlier build wrote it, or the queue would not know a document that it holds', () => {
    expect(JSON.stringify(goodsIssueBody(values({ issueType: 'Usage', otherReason: 'Kitchen', notes: 'Urgent' }), []))).toBe(
      '{"giDate":"2026-12-18","shopId":"s1","issueType":"Usage","otherReason":"Kitchen","remarks":"Urgent","items":[{"productId":"p1","quantity":2,"uom":"KG"}]}',
    );
  });

  it('carries the company’s own fields, and gives them back from a queued request', () => {
    const own: CompanyField[] = [{ fieldKey: 'grade', label: 'Grade', fieldType: 'text', required: true, sortOrder: 0, writable: true }];
    const body = goodsIssueBody(values({ own: { grade: 'a' } }), own);
    expect([body.customFields, giFormFromPayload(body).own]).toEqual([{ grade: 'a' }, { grade: 'a' }]);
  });

  it('builds the remarks pieces on their own', () => {
    expect(buildGiRemarks(undefined, ' note ')).toBe('note');
    expect(buildGiRemarks(' SO-1 ', '')).toBe('Reference: SO-1');
    expect(buildBatchRemark([line({ batch: ' ' })])).toBe('');
    expect(manualLine({ id: 'p1', productCode: 'A', description: 'B', uom: 'pcs', isSerialised: true }, true)).toMatchObject({ issueQty: '1', soQty: 0, serialised: true });
  });
});
